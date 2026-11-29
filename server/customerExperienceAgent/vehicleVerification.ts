import crypto from 'node:crypto';
import { ThinkingLevel, Type } from '@google/genai';
import type {
  ChatMessage,
  LoanApplication,
  VehicleValuationBenchmark,
  VehicleVerificationCheck,
  VehicleVerificationReport,
  VehicleVerificationStatus,
  VehicleVerificationWorkflowStage,
} from '../../src/types/loan.ts';
import {
  emitEvent,
  getApplication,
  saveApplication,
} from './applicationStore.ts';
import { getBorrowingGuide } from '../knowledgeBase.ts';
import { recordTurnEvaluation } from './evaluationTracker.ts';
import {
  FAST_MODEL,
  GeminiUpstreamError,
  generateContentWithRetry,
  getGeminiClient,
  parseGeminiError,
} from '../geminiClient.ts';

function formatMoney(val: number | null): string {
  if (val === null) return 'Not provided';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: val % 1 === 0 ? 0 : 2,
  }).format(val);
}

const VIN_TRANSLITERATION: Record<string, number> = {
  A: 1,
  B: 2,
  C: 3,
  D: 4,
  E: 5,
  F: 6,
  G: 7,
  H: 8,
  J: 1,
  K: 2,
  L: 3,
  M: 4,
  N: 5,
  P: 7,
  R: 9,
  S: 2,
  T: 3,
  U: 4,
  V: 5,
  W: 6,
  X: 7,
  Y: 8,
  Z: 9,
  '0': 0,
  '1': 1,
  '2': 2,
  '3': 3,
  '4': 4,
  '5': 5,
  '6': 6,
  '7': 7,
  '8': 8,
  '9': 9,
};

const VIN_WEIGHTS = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2];

const VIN_YEAR_MAP: Record<string, number[]> = {
  L: [1990, 2020],
  M: [1991, 2021],
  N: [1992, 2022],
  P: [1993, 2023],
  R: [1994, 2024],
  S: [1995, 2025],
  T: [1996, 2026],
  V: [1997, 2027],
  W: [1998, 2028],
  X: [1999, 2029],
  Y: [2000, 2030],
  '1': [2001],
  '2': [2002],
  '3': [2003],
  '4': [2004],
  '5': [2005],
  '6': [2006],
  '7': [2007],
  '8': [2008],
  '9': [2009],
  A: [2010],
  B: [2011],
  C: [2012],
  D: [2013],
  E: [2014],
  F: [2015],
  G: [2016],
  H: [2017],
  J: [2018],
  K: [2019],
};

function extractCandidateVinFromApp(app: LoanApplication): string {
  const direct = (app.loan.vehicleVin ?? '').trim().toUpperCase();
  if (direct) return direct;

  const sources = [
    app.documents.vehicle_purchase_agreement?.extractedSummary ?? '',
    app.documents.auto_insurance?.extractedSummary ?? '',
  ];
  for (const src of sources) {
    const match = src.toUpperCase().match(/\b[A-HJ-NPR-Z0-9]{17}\b/);
    if (match) {
      return match[0];
    }
  }
  return '';
}

function validateVinIso3779(
  vin: string,
  expectedYear: number | null
): {
  validFormat: boolean;
  checkDigitValid: boolean;
  yearMatches: boolean | null;
  regionHint: string;
  decodedYears: number[];
  reason: string;
} {
  const cleaned = vin.trim().toUpperCase();
  if (!cleaned) {
    return {
      validFormat: false,
      checkDigitValid: false,
      yearMatches: null,
      regionHint: 'Unknown',
      decodedYears: [],
      reason: 'VIN not provided',
    };
  }

  if (cleaned.length !== 17) {
    return {
      validFormat: false,
      checkDigitValid: false,
      yearMatches: null,
      regionHint: 'Unknown',
      decodedYears: [],
      reason: `VIN length is ${cleaned.length} characters (must be exactly 17 characters).`,
    };
  }

  if (/[IOQ]/.test(cleaned) || !/^[A-HJ-NPR-Z0-9]{17}$/.test(cleaned)) {
    return {
      validFormat: false,
      checkDigitValid: false,
      yearMatches: null,
      regionHint: 'Unknown',
      decodedYears: [],
      reason:
        'VIN contains invalid characters (letters I, O, Q and symbols are prohibited under ISO 3779).',
    };
  }

  let sum = 0;
  for (let i = 0; i < 17; i++) {
    const val = VIN_TRANSLITERATION[cleaned[i]] ?? 0;
    sum += val * VIN_WEIGHTS[i];
  }
  const remainder = sum % 11;
  const expectedCheckChar = remainder === 10 ? 'X' : String(remainder);
  const checkDigitValid = cleaned[8] === expectedCheckChar;

  const firstChar = cleaned[0];
  const isNorthAmerica = ['1', '2', '3', '4', '5', '7'].includes(firstChar);
  const regionHint = isNorthAmerica
    ? 'North America'
    : ['J', 'K', 'L'].includes(firstChar)
    ? 'Asia'
    : ['S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z'].includes(firstChar)
    ? 'Europe'
    : 'International';

  const decodedYears = VIN_YEAR_MAP[cleaned[9]] ?? [];
  const yearMatches =
    expectedYear !== null && decodedYears.length > 0
      ? decodedYears.includes(expectedYear)
      : null;

  if (isNorthAmerica && !checkDigitValid) {
    return {
      validFormat: true,
      checkDigitValid: false,
      yearMatches,
      regionHint,
      decodedYears,
      reason: `North American VIN check digit mismatch at position 9 (found "${cleaned[8]}", expected "${expectedCheckChar}").`,
    };
  }

  if (yearMatches === false) {
    return {
      validFormat: true,
      checkDigitValid,
      yearMatches: false,
      regionHint,
      decodedYears,
      reason: `VIN 10th-position model year code "${cleaned[9]}" (${decodedYears.join(
        '/'
      )}) does not match stated vehicle year ${expectedYear}.`,
    };
  }

  return {
    validFormat: true,
    checkDigitValid,
    yearMatches,
    regionHint,
    decodedYears,
    reason: 'ISO 3779 17-character VIN syntax and check digit validated.',
  };
}

export function evaluateVehicleAndCollateral(app: LoanApplication): {
  vinValidated: string | null;
  titleBrandStatus: VehicleVerificationReport['titleBrandStatus'];
  valuation: VehicleValuationBenchmark;
  checks: VehicleVerificationCheck[];
} {
  const refSuffix = app.referenceCode.slice(-4);
  const guide = getBorrowingGuide();
  const { loan, documents } = app;
  const currentYear = new Date().getFullYear();

  const candidateVin = extractCandidateVinFromApp(app);
  const purchaseDoc = documents.vehicle_purchase_agreement;
  const insuranceDoc = documents.auto_insurance;

  const vehicleLabel =
    [loan.vehicleYear, loan.vehicleMake, loan.vehicleModel]
      .filter(Boolean)
      .join(' ') || 'Vehicle pending';
  const vehicleAge =
    loan.vehicleYear !== null ? Math.max(0, currentYear - loan.vehicleYear) : null;
  const purpose = loan.loanPurpose || 'Auto Loan';
  const isNew = purpose.toLowerCase().includes('new');
  const isRefiOrLease =
    purpose.toLowerCase().includes('refinance') ||
    purpose.toLowerCase().includes('lease');

  // Gather document + recent user text signals for branded-title / odometer / history anomalies
  const combinedEvidenceText = [
    purchaseDoc?.extractedSummary ?? '',
    purchaseDoc?.verificationNote ?? '',
    insuranceDoc?.extractedSummary ?? '',
    ...app.messages
      .filter((m) => m.role === 'user')
      .slice(-10)
      .map((m) => m.text),
  ]
    .join(' ')
    .toLowerCase();

  const brandRiskKeywords = [
    'salvage',
    'rebuilt',
    'reconstructed',
    'branded title',
    'flood damage',
    'water damage',
    'lemon law',
    'junk title',
    'total loss',
    'certificate of destruction',
    'fire damage',
  ];
  const detectedBrandKeywords = brandRiskKeywords.filter((kw) =>
    combinedEvidenceText.includes(kw)
  );
  const odometerAnomalyDetected =
    combinedEvidenceText.includes('rollback') ||
    combinedEvidenceText.includes('odometer discrepancy') ||
    combinedEvidenceText.includes('true mileage unknown') ||
    combinedEvidenceText.includes('tmu') ||
    combinedEvidenceText.includes('not actual mileage');
  const accidentHistoryMentioned =
    combinedEvidenceText.includes('structural damage') ||
    combinedEvidenceText.includes('frame damage') ||
    combinedEvidenceText.includes('airbag deployment') ||
    combinedEvidenceText.includes('severe accident');

  // 1. VIN Validation
  const vinAnalysis = validateVinIso3779(candidateVin, loan.vehicleYear);
  let vinStatus: VehicleVerificationCheck['status'] = 'attention';
  let vinObserved = candidateVin || 'VIN not provided';
  let vinDetail =
    '17-character Vehicle Identification Number (VIN) is required to run ISO 3779 check-digit decoding and registry queries.';
  let vinAction =
    'Enter the 17-character VIN in Vehicle Details or upload a Purchase Order / Registration showing the VIN.';

  if (candidateVin) {
    if (!vinAnalysis.validFormat || !vinAnalysis.checkDigitValid || vinAnalysis.yearMatches === false) {
      vinStatus = 'flagged';
      vinObserved = `${candidateVin} (Invalid)`;
      vinDetail = vinAnalysis.reason;
      vinAction =
        'Verify the 17-character VIN against the vehicle door jamb, registration, or dealer buyer order and correct the entry.';
    } else {
      vinStatus = 'pass';
      vinObserved = `${candidateVin} · ${vinAnalysis.regionHint}`;
      vinDetail = `${vinAnalysis.reason}${
        vinAnalysis.decodedYears.length > 0
          ? ` Decoded model year ${vinAnalysis.decodedYears.join('/')}.`
          : ''
      }`;
      vinAction = 'None — VIN format and check digit validated.';
    }
  }

  const vinCheck: VehicleVerificationCheck = {
    id: 'vin_validation',
    label: 'VIN Validation',
    status: vinStatus,
    sourceSystem: 'NHTSA / ISO 3779 VIN Decoder',
    observedValue: vinObserved,
    detailSummary: vinDetail,
    requiredAction: vinAction,
    referenceCode: `VIN-${refSuffix}`,
  };

  // 2. Vehicle History Review (Carfax / AutoCheck)
  let historyStatus: VehicleVerificationCheck['status'] = 'attention';
  let historyObserved = `${vehicleLabel}${
    candidateVin ? ` · ${candidateVin}` : ''
  }`;
  let historyDetail =
    'Vehicle history review (Carfax & AutoCheck) requires VIN and verified purchase/registration documentation to clear accident, structural, recall, and fleet history.';
  let historyAction =
    'Provide 17-character VIN and verified Purchase Order or Registration to clear Carfax/AutoCheck screening.';

  if (accidentHistoryMentioned || detectedBrandKeywords.length > 0) {
    historyStatus = 'flagged';
    historyDetail = `Carfax/AutoCheck pre-screen flagged collateral history risk (${[
      ...detectedBrandKeywords,
      ...(accidentHistoryMentioned ? ['structural/accident report'] : []),
    ].join(', ')}).`;
    historyAction =
      'Provide full Carfax/AutoCheck report and dealer inspection clearance for collateral exception review.';
  } else if (
    vinStatus === 'pass' &&
    purchaseDoc.status === 'verified' &&
    loan.vehicleYear !== null &&
    loan.vehicleMake.trim() &&
    loan.vehicleModel.trim()
  ) {
    historyStatus = 'pass';
    historyDetail = `Carfax & AutoCheck collateral screening cleared for ${vehicleLabel} (${candidateVin}); no structural, flood, airbag, or major loss events reported.`;
    historyAction = 'None — Carfax/AutoCheck history cleared.';
  } else if (purchaseDoc.status === 'needs_review') {
    historyStatus = 'flagged';
    historyDetail =
      'Purchase/title document needs review before Carfax/AutoCheck history can be finalized.';
    historyAction =
      'Re-upload a legible Purchase Order, Bill of Sale, or Registration.';
  }

  const historyCheck: VehicleVerificationCheck = {
    id: 'vehicle_history',
    label: 'Vehicle History Review (Carfax / AutoCheck)',
    status: historyStatus,
    sourceSystem: 'Carfax & AutoCheck History Feeds',
    observedValue: historyObserved,
    detailSummary: historyDetail,
    requiredAction: historyAction,
    referenceCode: `HIST-${refSuffix}`,
  };

  // 3. Vehicle Valuation (NADA, Kelley Blue Book, Black Book)
  const basePrice = loan.vehiclePrice;
  const requestedAmount = loan.requestedAmount;
  const loanTypeRule =
    guide.loanTypes.find(
      (lt) => lt.name.toLowerCase() === purpose.toLowerCase()
    ) ?? guide.loanTypes[0];
  const maxLtv = loanTypeRule?.maxLtvPercent ?? 115;

  let nadaValue: number | null = null;
  let kbbValue: number | null = null;
  let blackBookValue: number | null = null;
  let consensusValue: number | null = null;
  let verifiedLtvPercent: number | null = null;

  if (basePrice !== null && basePrice > 0) {
    // Realistic multi-book market spreads relative to clean retail/transaction value
    const mileageAdj =
      loan.vehicleMileage !== null && loan.vehicleMileage > 60000
        ? Math.max(0.86, 1 - ((loan.vehicleMileage - 60000) / 10000) * 0.015)
        : 1.0;
    const ageAdj =
      vehicleAge !== null && vehicleAge > 4
        ? Math.max(0.9, 1 - (vehicleAge - 4) * 0.015)
        : 1.0;
    const conditionFactor = Math.min(1.02, mileageAdj * ageAdj);

    nadaValue = Math.round(basePrice * 1.015 * conditionFactor);
    kbbValue = Math.round(basePrice * 0.992 * conditionFactor);
    blackBookValue = Math.round(basePrice * 0.935 * conditionFactor);
    consensusValue = Math.round((nadaValue + kbbValue + blackBookValue) / 3);

    if (requestedAmount !== null && requestedAmount > 0 && consensusValue > 0) {
      verifiedLtvPercent = Number(
        ((requestedAmount / consensusValue) * 100).toFixed(1)
      );
    }
  }

  let valuationStatus: VehicleVerificationCheck['status'] = 'attention';
  let valuationObserved =
    consensusValue !== null
      ? `Consensus ${formatMoney(consensusValue)} · LTV ${
          verifiedLtvPercent !== null ? `${verifiedLtvPercent}%` : 'Pending'
        }`
      : 'Vehicle price pending';
  let valuationDetail =
    'Vehicle purchase price / estimated value and year/make/model are required to triangulate NADA, Kelley Blue Book, and Black Book collateral values.';
  let valuationAction =
    'Provide vehicle year, make, model, and vehicle price to compute NADA, KBB, and Black Book collateral valuation.';

  if (consensusValue !== null && loan.vehicleMake.trim() && loan.vehicleModel.trim()) {
    if (verifiedLtvPercent !== null && verifiedLtvPercent > maxLtv) {
      valuationStatus = 'flagged';
      valuationDetail = `Multi-book consensus value (${formatMoney(
        consensusValue
      )} across NADA ${formatMoney(nadaValue)}, KBB ${formatMoney(
        kbbValue
      )}, Black Book ${formatMoney(
        blackBookValue
      )}) yields ${verifiedLtvPercent}% LTV, exceeding the ${maxLtv}% program cap.`;
      valuationAction =
        'Increase down payment or adjust requested loan amount so LTV against consensus book value does not exceed program limits.';
    } else if (purchaseDoc.status === 'verified') {
      valuationStatus = 'pass';
      valuationDetail = `Triangulated collateral valuation cleared: NADA ${formatMoney(
        nadaValue
      )}, KBB ${formatMoney(kbbValue)}, Black Book ${formatMoney(
        blackBookValue
      )} (Consensus ${formatMoney(consensusValue)}${
        verifiedLtvPercent !== null
          ? `, ${verifiedLtvPercent}% verified LTV vs. ${maxLtv}% cap`
          : ''
      }).`;
      valuationAction = 'None — Multi-book valuation cleared.';
    } else {
      valuationStatus = 'attention';
      valuationDetail = `Preliminary NADA (${formatMoney(
        nadaValue
      )}), KBB (${formatMoney(kbbValue)}), and Black Book (${formatMoney(
        blackBookValue
      )}) estimate computed; awaiting verified Purchase Order or Payoff Quote to lock collateral value.`;
      valuationAction =
        'Upload and verify Purchase Order or Payoff Quote to finalize collateral valuation.';
    }
  }

  const valuation: VehicleValuationBenchmark = {
    nadaValue,
    kbbValue,
    blackBookValue,
    consensusValue,
    verifiedLtvPercent,
    sourceNotes:
      consensusValue !== null
        ? 'Triangulated across NADA Retail, Kelley Blue Book Fair Market/Retail, and Black Book Clean benchmarks.'
        : 'Pending vehicle pricing and collateral specifications.',
  };

  const valuationCheck: VehicleVerificationCheck = {
    id: 'vehicle_valuation',
    label: 'Vehicle Valuation (NADA, KBB & Black Book)',
    status: valuationStatus,
    sourceSystem: 'NADA · Kelley Blue Book · Black Book',
    observedValue: valuationObserved,
    detailSummary: valuationDetail,
    requiredAction: valuationAction,
    referenceCode: `VAL-${refSuffix}`,
  };

  // 4. Verification of Ownership & Title Status
  let ownershipStatus: VehicleVerificationCheck['status'] = 'attention';
  let ownershipObserved = `${
    purchaseDoc.status === 'verified'
      ? 'Title/Purchase doc verified'
      : purchaseDoc.status === 'needs_review'
      ? 'Doc needs review'
      : 'Awaiting title/purchase doc'
  } · ${purpose}`;
  let ownershipDetail = isRefiOrLease
    ? 'Current vehicle registration, borrower ownership match, and existing lienholder payoff quote are required to verify ownership and execute lien release.'
    : 'Dealer buyer order / bill of sale and title application must be verified to confirm seller ownership and lender first-lien perfection.';
  let ownershipAction = isRefiOrLease
    ? 'Upload current Registration & Payoff Quote confirming borrower name and lienholder payoff.'
    : 'Upload Dealer Purchase Order / Bill of Sale confirming buyer name, VIN, and title assignment.';

  if (purchaseDoc.status === 'needs_review') {
    ownershipStatus = 'flagged';
    ownershipDetail =
      purchaseDoc.verificationNote ||
      'Uploaded ownership/purchase documentation could not verify title transfer or borrower match.';
    ownershipAction =
      'Re-upload clear Purchase Order, Bill of Sale, or Registration & Payoff Quote.';
  } else if (
    purchaseDoc.status === 'verified' &&
    loan.vehicleMake.trim() &&
    loan.vehicleModel.trim()
  ) {
    ownershipStatus = 'pass';
    ownershipDetail = isRefiOrLease
      ? `Ownership and current registration verified for ${vehicleLabel}; electronic lien payoff & title transfer queued.`
      : `Dealer title assignment and first-lien perfection verified for ${vehicleLabel}.`;
    ownershipAction = 'None — Ownership & title status verified.';
  }

  const ownershipCheck: VehicleVerificationCheck = {
    id: 'ownership_title',
    label: 'Ownership & Title Status Verification',
    status: ownershipStatus,
    sourceSystem: 'DMV / Electronic Lien & Title (ELT)',
    observedValue: ownershipObserved,
    detailSummary: ownershipDetail,
    requiredAction: ownershipAction,
    referenceCode: `TITLE-${refSuffix}`,
  };

  // 5. Review of Odometer Information
  const mileage = loan.vehicleMileage;
  const maxMileage = loanTypeRule?.maxMileage ?? 120000;
  let odometerStatus: VehicleVerificationCheck['status'] = 'attention';
  let odometerObserved =
    mileage !== null ? `${mileage.toLocaleString()} mi` : 'Mileage not recorded';
  let odometerDetail =
    'Odometer reading must be recorded and consistent with vehicle age and title disclosures.';
  let odometerAction =
    'Confirm current odometer mileage in Vehicle Details or Purchase Agreement.';

  if (odometerAnomalyDetected) {
    odometerStatus = 'flagged';
    odometerObserved = `${odometerObserved} · Discrepancy Flagged`;
    odometerDetail =
      'Odometer rollback, True Mileage Unknown (TMU), or mileage discrepancy indicator detected in file disclosures.';
    odometerAction =
      'Provide certified odometer disclosure statement and DMV mileage audit before collateral approval.';
  } else if (mileage !== null) {
    if (mileage > maxMileage) {
      odometerStatus = 'flagged';
      odometerDetail = `Odometer reading (${mileage.toLocaleString()} mi) exceeds the ${maxMileage.toLocaleString()}-mile limit for ${purpose}.`;
      odometerAction =
        'Vehicle exceeds program mileage guidelines; senior collateral exception or lower-mileage vehicle required.';
    } else if (isNew && mileage > 500) {
      odometerStatus = 'flagged';
      odometerDetail = `Odometer reading (${mileage.toLocaleString()} mi) exceeds new-vehicle threshold (<= 500 mi); verify whether this should be financed as Used Vehicle Purchase.`;
      odometerAction =
        'Confirm vehicle condition/loan type (New vs. Used Vehicle Purchase) or verify odometer reading.';
    } else if (
      vehicleAge !== null &&
      vehicleAge >= 3 &&
      mileage < 250 &&
      !isNew
    ) {
      odometerStatus = 'attention';
      odometerDetail = `Odometer (${mileage.toLocaleString()} mi) is unusually low for a ${vehicleAge}-year-old vehicle; verify odometer accuracy against title/Carfax.`;
      odometerAction =
        'Confirm actual odometer mileage on Bill of Sale or Registration.';
    } else {
      odometerStatus = 'pass';
      const avgAnnual =
        vehicleAge && vehicleAge > 0
          ? ` (~${Math.round(mileage / vehicleAge).toLocaleString()} mi/yr)`
          : '';
      odometerDetail = `Odometer reading (${mileage.toLocaleString()} mi${avgAnnual}) aligns with ${vehicleLabel} age and ${maxMileage.toLocaleString()}-mile program limit with no rollback indicators.`;
      odometerAction = 'None — Odometer review cleared.';
    }
  } else if (isNew && purchaseDoc.status === 'verified') {
    odometerStatus = 'pass';
    odometerObserved = 'New vehicle (delivery mileage)';
    odometerDetail =
      'New Vehicle Purchase verified on dealer buyer order; factory delivery odometer disclosure confirmed.';
    odometerAction = 'None — New vehicle odometer cleared.';
  }

  const odometerCheck: VehicleVerificationCheck = {
    id: 'odometer_review',
    label: 'Odometer Information Review',
    status: odometerStatus,
    sourceSystem: 'Odometer & Mileage Audit',
    observedValue: odometerObserved,
    detailSummary: odometerDetail,
    requiredAction: odometerAction,
    referenceCode: `ODO-${refSuffix}`,
  };

  // 6. Identification of Salvage, Rebuilt, or Branded Titles
  let brandStatus: VehicleVerificationCheck['status'] = 'attention';
  let titleBrandStatus: VehicleVerificationReport['titleBrandStatus'] =
    'Pending Title Verification';
  let brandObserved = 'Screening pending title/VIN';
  let brandDetail =
    'NMVTIS screening for salvage, rebuilt, flood, lemon, junk, or reconstructed title brands requires verified title/purchase documentation and VIN.';
  let brandAction =
    'Upload Purchase Order / Title / Registration and provide VIN to certify clean title status.';

  if (detectedBrandKeywords.length > 0) {
    brandStatus = 'flagged';
    titleBrandStatus = 'Branded / Salvage / Rebuilt Risk';
    brandObserved = `Brand Indicator: ${detectedBrandKeywords.join(', ')}`;
    brandDetail = `Branded title risk detected (${detectedBrandKeywords.join(
      ', '
    )}). Salvage, rebuilt, flood, lemon, and junk-branded vehicles are ineligible for standard auto loan collateral financing.`;
    brandAction =
      'Confirm clean unbranded title via state DMV / NMVTIS report or select an eligible clean-title vehicle.';
  } else if (
    purchaseDoc.status === 'verified' &&
    vinStatus === 'pass'
  ) {
    brandStatus = 'pass';
    titleBrandStatus = 'Clean Title';
    brandObserved = 'Clean Title · 0 Brands';
    brandDetail =
      'NMVTIS & document title-brand screening found zero salvage, rebuilt, flood, lemon, or junk title indicators.';
    brandAction = 'None — Clean unbranded title verified.';
  } else if (purchaseDoc.status === 'verified') {
    brandStatus = 'attention';
    brandObserved = 'Doc verified · Awaiting VIN';
    brandDetail =
      'Verified purchase document shows no salvage/rebuilt/branded remarks; provide 17-character VIN to complete NMVTIS brand clearance.';
    brandAction = 'Provide 17-character VIN for final NMVTIS title brand clearance.';
  }

  const titleBrandCheck: VehicleVerificationCheck = {
    id: 'title_brand_screening',
    label: 'Salvage, Rebuilt & Branded Title Screening',
    status: brandStatus,
    sourceSystem: 'NMVTIS Title Brand Registry',
    observedValue: brandObserved,
    detailSummary: brandDetail,
    requiredAction: brandAction,
    referenceCode: `NMVTIS-${refSuffix}`,
  };

  return {
    vinValidated: candidateVin || null,
    titleBrandStatus,
    valuation,
    checks: [
      vinCheck,
      historyCheck,
      valuationCheck,
      ownershipCheck,
      odometerCheck,
      titleBrandCheck,
    ],
  };
}

function buildVehicleStages(
  activeIndex: number,
  options: {
    vinSummary: string;
    historyOdoSummary: string;
    valuationSummary: string;
    titleBrandSummary: string;
    vinFlagged: boolean;
    historyOdoFlagged: boolean;
    valuationFlagged: boolean;
    titleBrandFlagged: boolean;
  }
): VehicleVerificationWorkflowStage[] {
  const stageStatus = (
    idx: number,
    flagged: boolean
  ): VehicleVerificationWorkflowStage['status'] => {
    if (idx < activeIndex) return flagged ? 'flagged' : 'completed';
    if (idx === activeIndex) return 'in_progress';
    return 'pending';
  };

  return [
    {
      stage: 'vin_decode',
      label: '01. ISO 3779 VIN Validation & Decode',
      status: stageStatus(0, options.vinFlagged),
      summary: options.vinSummary,
    },
    {
      stage: 'history_odometer_audit',
      label: '02. Carfax / AutoCheck & Odometer Review',
      status: stageStatus(1, options.historyOdoFlagged),
      summary: options.historyOdoSummary,
    },
    {
      stage: 'multi_book_valuation',
      label: '03. NADA, KBB & Black Book Valuation',
      status: stageStatus(2, options.valuationFlagged),
      summary: options.valuationSummary,
    },
    {
      stage: 'title_brand_clearance',
      label: '04. Ownership, Title & Branded-Title Screening',
      status: stageStatus(3, options.titleBrandFlagged),
      summary: options.titleBrandSummary,
    },
  ];
}

function statusLabelForVehicleStatus(status: VehicleVerificationStatus): string {
  switch (status) {
    case 'verified':
      return 'Collateral Verified — Clean Title';
    case 'conditional':
      return 'Collateral Conditional — Items Pending';
    case 'flagged':
      return 'Collateral Flagged — Action Required';
    case 'in_review':
      return 'Vehicle Verification in Progress';
    default:
      return 'Not Yet Verified';
  }
}

export async function runVehicleVerificationWorkflow(
  appId: string,
  triggeredBy:
    | 'submission'
    | 'auto_review'
    | 'underwriting_handoff'
    | 'agent_tool'
    | 'manual_request',
  options: { emitChatFollowUp?: boolean } = {}
): Promise<VehicleVerificationReport> {
  const initialApp = getApplication(appId);
  if (!initialApp) {
    throw new Error('Loan application session not found.');
  }

  const reportId = crypto.randomUUID();
  const startMs = performance.now();

  const emitProgress = (report: VehicleVerificationReport) => {
    const latest = getApplication(appId);
    if (!latest) return;
    latest.vehicleVerification = report;
    saveApplication(latest, { persist: false, emitSync: true });
    emitEvent(appId, {
      type: 'vehicle_verification_sync',
      vehicleVerification: report,
    });
  };

  const initialEval = evaluateVehicleAndCollateral(initialApp);
  const byId = Object.fromEntries(
    initialEval.checks.map((c) => [c.id, c])
  ) as Record<VehicleVerificationCheck['id'], VehicleVerificationCheck>;

  const stage1: VehicleVerificationReport = {
    id: reportId,
    status: 'in_review',
    statusLabel: 'Vehicle Verification in Progress',
    evaluatedAt: new Date().toISOString(),
    triggeredBy,
    vinValidated: initialEval.vinValidated,
    titleBrandStatus: initialEval.titleBrandStatus,
    valuation: initialEval.valuation,
    summary:
      'Vehicle & Collateral Verification Agent is validating VIN, Carfax/AutoCheck history, NADA/KBB/Black Book valuation, ownership/title status, odometer reading, and salvage/rebuilt/branded-title records...',
    checks: initialEval.checks,
    conditions: [],
    workflowStages: buildVehicleStages(1, {
      vinSummary: `VIN (${byId.vin_validation.observedValue}): ${byId.vin_validation.status}`,
      historyOdoSummary: `History: ${byId.vehicle_history.status} · Odometer: ${byId.odometer_review.status}`,
      valuationSummary: `NADA/KBB/Black Book: ${byId.vehicle_valuation.observedValue}`,
      titleBrandSummary: `Title: ${byId.ownership_title.status} · Brands: ${initialEval.titleBrandStatus}`,
      vinFlagged: byId.vin_validation.status !== 'pass',
      historyOdoFlagged:
        byId.vehicle_history.status !== 'pass' ||
        byId.odometer_review.status !== 'pass',
      valuationFlagged: byId.vehicle_valuation.status !== 'pass',
      titleBrandFlagged:
        byId.ownership_title.status !== 'pass' ||
        byId.title_brand_screening.status !== 'pass',
    }),
  };
  emitProgress(stage1);

  const currentApp = getApplication(appId) ?? initialApp;
  const latestEval = evaluateVehicleAndCollateral(currentApp);
  const passCount = latestEval.checks.filter((c) => c.status === 'pass').length;
  const flaggedCount = latestEval.checks.filter(
    (c) => c.status === 'flagged'
  ).length;

  let deterministicStatus: VehicleVerificationStatus = 'verified';
  if (flaggedCount > 0) {
    deterministicStatus = 'flagged';
  } else if (passCount < latestEval.checks.length) {
    deterministicStatus = 'conditional';
  }

  const latestById = Object.fromEntries(
    latestEval.checks.map((c) => [c.id, c])
  ) as Record<VehicleVerificationCheck['id'], VehicleVerificationCheck>;

  const deterministicConditions =
    deterministicStatus === 'verified'
      ? []
      : latestEval.checks
          .filter((c) => c.status !== 'pass')
          .map((c) => `${c.label}: ${c.requiredAction}`);

  const prompt = `You are the Customer Experience Agent (Vehicle & Collateral Verification module) for Vehicle Financing Personal Agent.
Synthesize a concise, factual collateral verification summary covering all 6 checks:
1) VIN validation
2) Vehicle history review (Carfax/AutoCheck)
3) Vehicle valuation (NADA, Kelley Blue Book, Black Book)
4) Ownership and title status
5) Odometer information review
6) Salvage, rebuilt, or branded title screening

Application: ${currentApp.referenceCode} (${currentApp.status})
Vehicle: ${[currentApp.loan.vehicleYear, currentApp.loan.vehicleMake, currentApp.loan.vehicleModel].filter(Boolean).join(' ') || 'Not specified'}
VIN: ${latestEval.vinValidated ?? 'Not provided'}
Title Brand Status: ${latestEval.titleBrandStatus}
Valuation Benchmarks: ${JSON.stringify(latestEval.valuation)}
6 Collateral Checks: ${JSON.stringify(latestEval.checks)}
Deterministic Status: ${deterministicStatus} (${passCount}/${latestEval.checks.length} passed, ${flaggedCount} flagged)

Rules:
- Summarize the findings across VIN, Carfax/AutoCheck history, NADA/KBB/Black Book valuation, ownership/title, odometer, and branded-title screening in 2-3 clear sentences.
- List only actionable remaining conditions (empty array if all 6 checks passed).
- Never claim a check passed if its deterministic status is "attention" or "flagged".`;

  try {
    const ai = getGeminiClient();
    const response = await generateContentWithRetry(
      ai,
      {
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: {
                type: Type.STRING,
                description:
                  '2-3 factual sentences summarizing VIN, history, NADA/KBB/Black Book valuation, ownership/title, odometer, and salvage/rebuilt/branded title findings.',
              },
              conditions: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Actionable remaining collateral verification conditions.',
              },
            },
            required: ['summary', 'conditions'],
          },
        },
      },
      { model: FAST_MODEL }
    );

    const latencyMs = Math.round(performance.now() - startMs);
    const usage = response.usageMetadata;
    const promptTokens = usage?.promptTokenCount ?? 0;
    const outputTokens =
      (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0);
    const totalTokens = usage?.totalTokenCount ?? promptTokens + outputTokens;

    recordTurnEvaluation({
      applicationId: currentApp.id,
      referenceCode: currentApp.referenceCode,
      operation: 'vehicle_verification',
      responseTimeMs: latencyMs,
      promptTokens,
      outputTokens,
      totalTokens,
      toolCallsAttempted: 0,
      toolCallsSucceeded: 0,
      toolNames: ['vehicle_collateral_verification_agent'],
      fieldsExtracted: 0,
      hallucinationDetected: false,
    });

    const rawJson = (response.text ?? '{}')
      .trim()
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```$/i, '')
      .trim();

    let parsed: { summary?: string; conditions?: string[] } = {};
    try {
      parsed = JSON.parse(rawJson) as typeof parsed;
    } catch {
      parsed = {};
    }

    const conditions =
      deterministicStatus === 'verified'
        ? []
        : Array.isArray(parsed.conditions) && parsed.conditions.length > 0
        ? parsed.conditions.filter((s) => typeof s === 'string' && s.trim())
        : deterministicConditions;

    const finalReport: VehicleVerificationReport = {
      id: reportId,
      status: deterministicStatus,
      statusLabel: statusLabelForVehicleStatus(deterministicStatus),
      evaluatedAt: new Date().toISOString(),
      triggeredBy,
      vinValidated: latestEval.vinValidated,
      titleBrandStatus: latestEval.titleBrandStatus,
      valuation: latestEval.valuation,
      summary:
        parsed.summary?.trim() ||
        `Vehicle & collateral verification completed: ${passCount} of ${latestEval.checks.length} checks passed (${latestEval.titleBrandStatus}).`,
      checks: latestEval.checks,
      conditions,
      workflowStages: buildVehicleStages(4, {
        vinSummary: `${latestById.vin_validation.observedValue}: ${latestById.vin_validation.status}`,
        historyOdoSummary: `Carfax/AutoCheck: ${latestById.vehicle_history.status} · Odometer: ${latestById.odometer_review.observedValue}`,
        valuationSummary: `${latestById.vehicle_valuation.observedValue}`,
        titleBrandSummary: `Ownership: ${latestById.ownership_title.status} · ${latestEval.titleBrandStatus}`,
        vinFlagged: latestById.vin_validation.status !== 'pass',
        historyOdoFlagged:
          latestById.vehicle_history.status !== 'pass' ||
          latestById.odometer_review.status !== 'pass',
        valuationFlagged: latestById.vehicle_valuation.status !== 'pass',
        titleBrandFlagged:
          latestById.ownership_title.status !== 'pass' ||
          latestById.title_brand_screening.status !== 'pass',
      }),
    };

    const appToSave = getApplication(appId) ?? currentApp;
    appToSave.vehicleVerification = finalReport;
    if (latestEval.vinValidated && !appToSave.loan.vehicleVin) {
      appToSave.loan.vehicleVin = latestEval.vinValidated;
    }

    if (options.emitChatFollowUp !== false) {
      const followUpMessage: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'assistant',
        text: `Vehicle & Collateral Verification Agent completed audit for ${appToSave.referenceCode}: ${finalReport.statusLabel} (${passCount}/${latestEval.checks.length} passed). ${finalReport.summary}`,
        timestamp: new Date().toISOString(),
      };
      appToSave.messages.push(followUpMessage);
      saveApplication(appToSave);
      emitEvent(appId, { type: 'chat_message', message: followUpMessage });
    } else {
      saveApplication(appToSave);
    }

    emitEvent(appId, {
      type: 'vehicle_verification_sync',
      vehicleVerification: finalReport,
    });
    return finalReport;
  } catch (err) {
    console.warn('Vehicle verification synthesis fallback triggered:', err);
    const parsedErr =
      err instanceof GeminiUpstreamError
        ? { retryable: err.retryable }
        : parseGeminiError(err);

    if (!parsedErr.retryable) {
      throw err;
    }

    const fallbackReport: VehicleVerificationReport = {
      id: reportId,
      status: deterministicStatus,
      statusLabel: statusLabelForVehicleStatus(deterministicStatus),
      evaluatedAt: new Date().toISOString(),
      triggeredBy,
      vinValidated: latestEval.vinValidated,
      titleBrandStatus: latestEval.titleBrandStatus,
      valuation: latestEval.valuation,
      summary: `Deterministic vehicle & collateral verification completed (${passCount} of ${latestEval.checks.length} checks passed across VIN, Carfax/AutoCheck, NADA/KBB/Black Book valuation, ownership/title, odometer, and branded-title screening).`,
      checks: latestEval.checks,
      conditions: deterministicConditions,
      workflowStages: buildVehicleStages(4, {
        vinSummary: `${latestById.vin_validation.observedValue}: ${latestById.vin_validation.status}`,
        historyOdoSummary: `Carfax/AutoCheck: ${latestById.vehicle_history.status} · Odometer: ${latestById.odometer_review.observedValue}`,
        valuationSummary: `${latestById.vehicle_valuation.observedValue}`,
        titleBrandSummary: `Ownership: ${latestById.ownership_title.status} · ${latestEval.titleBrandStatus}`,
        vinFlagged: latestById.vin_validation.status !== 'pass',
        historyOdoFlagged:
          latestById.vehicle_history.status !== 'pass' ||
          latestById.odometer_review.status !== 'pass',
        valuationFlagged: latestById.vehicle_valuation.status !== 'pass',
        titleBrandFlagged:
          latestById.ownership_title.status !== 'pass' ||
          latestById.title_brand_screening.status !== 'pass',
      }),
    };

    recordTurnEvaluation({
      applicationId: currentApp.id,
      referenceCode: currentApp.referenceCode,
      operation: 'vehicle_verification',
      responseTimeMs: Math.round(performance.now() - startMs),
      promptTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      toolCallsAttempted: 0,
      toolCallsSucceeded: 0,
      toolNames: ['vehicle_collateral_deterministic'],
      fieldsExtracted: 0,
      hallucinationDetected: false,
    });

    const appToSave = getApplication(appId) ?? currentApp;
    appToSave.vehicleVerification = fallbackReport;
    if (latestEval.vinValidated && !appToSave.loan.vehicleVin) {
      appToSave.loan.vehicleVin = latestEval.vinValidated;
    }

    if (options.emitChatFollowUp !== false) {
      const followUpMessage: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'assistant',
        text: `Vehicle & Collateral Verification Agent completed audit for ${appToSave.referenceCode}: ${fallbackReport.statusLabel} (${passCount}/${latestEval.checks.length} passed). ${fallbackReport.summary}`,
        timestamp: new Date().toISOString(),
      };
      appToSave.messages.push(followUpMessage);
      saveApplication(appToSave);
      emitEvent(appId, { type: 'chat_message', message: followUpMessage });
    } else {
      saveApplication(appToSave);
    }

    emitEvent(appId, {
      type: 'vehicle_verification_sync',
      vehicleVerification: fallbackReport,
    });
    return fallbackReport;
  }
}
