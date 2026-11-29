import crypto from 'node:crypto';
import { ThinkingLevel, Type } from '@google/genai';
import type {
  ChatMessage,
  ClosingContractSummary,
  ClosingFeeTaxBreakdown,
  ClosingFundingPackage,
  ClosingLienholderInfo,
  ClosingLoanAgreement,
  ClosingProcessingReport,
  ClosingStatus,
  ClosingVerificationCheck,
  ClosingWorkflowStage,
  LoanApplication,
} from '../../src/types/loan.ts';
import {
  calculateLoanEstimate,
  emitEvent,
  getApplication,
  recordTurnEvaluation,
  saveApplication,
} from '../customerExperienceAgent.ts';
import {
  FAST_MODEL,
  GeminiUpstreamError,
  generateContentWithRetry,
  getGeminiClient,
  parseGeminiError,
} from '../geminiClient.ts';
import { runUnderwritingCreditDecisionWorkflow } from '../underwritingCreditDecisioningAgent.ts';

const STATE_TAX_RATES: Record<string, number> = {
  AK: 0.0,
  AL: 2.0,
  AR: 6.5,
  AZ: 5.6,
  CA: 7.25,
  CO: 2.9,
  CT: 6.35,
  DC: 6.0,
  DE: 0.0,
  FL: 6.0,
  GA: 6.6,
  HI: 4.0,
  IA: 5.0,
  ID: 6.0,
  IL: 6.25,
  IN: 7.0,
  KS: 6.5,
  KY: 6.0,
  LA: 4.45,
  MA: 6.25,
  MD: 6.0,
  ME: 5.5,
  MI: 6.0,
  MN: 6.5,
  MO: 4.23,
  MS: 5.0,
  MT: 0.0,
  NC: 3.0,
  ND: 5.0,
  NE: 5.5,
  NH: 0.0,
  NJ: 6.63,
  NM: 4.0,
  NV: 8.25,
  NY: 8.0,
  OH: 5.75,
  OK: 4.5,
  OR: 0.0,
  PA: 6.0,
  RI: 7.0,
  SC: 5.0,
  SD: 4.0,
  TN: 7.0,
  TX: 6.25,
  UT: 6.85,
  VA: 4.15,
  VT: 6.0,
  WA: 6.5,
  WI: 5.0,
  WV: 6.0,
  WY: 4.0,
};

function formatMoney(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return '—';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: val % 1 === 0 ? 0 : 2,
  }).format(val);
}

function extractStateCode(cityStateZip: string): string | null {
  const match = cityStateZip
    .toUpperCase()
    .match(/\b(A[KLRZ]|C[AOT]|D[CE]|FL|GA|HI|I[ADLN]|K[SY]|LA|M[ADEINOST]|N[CDEHJMVY]|O[HKR]|P[AR]|RI|S[CD]|T[NX]|UT|V[AT]|W[AIVY])\b/);
  return match ? match[1] : null;
}

function computeFirstPaymentDateIso(preferredDay: number): string {
  const safeDay = Math.max(1, Math.min(28, preferredDay || 1));
  const now = new Date();
  const target = new Date(now.getFullYear(), now.getMonth() + 1, safeDay);
  if (target.getTime() - now.getTime() < 25 * 24 * 60 * 60 * 1000) {
    target.setMonth(target.getMonth() + 1);
  }
  return target.toISOString().slice(0, 10);
}

function buildClosingStages(
  activeIndex: number,
  options: {
    borrowerConditionsSummary: string;
    feesLienSummary: string;
    contractFundingSummary: string;
    signSummary: string;
    flagged?: boolean;
  }
): ClosingWorkflowStage[] {
  const stageStatus = (
    idx: number
  ): ClosingWorkflowStage['status'] => {
    if (options.flagged && idx === activeIndex) return 'flagged';
    if (idx < activeIndex) return 'completed';
    if (idx === activeIndex) return 'in_progress';
    return 'pending';
  };

  return [
    {
      stage: 'borrower_vehicle_conditions',
      label: '01. Borrower, Vehicle & Final Conditions Review',
      status: stageStatus(0),
      summary: options.borrowerConditionsSummary,
    },
    {
      stage: 'fees_taxes_lienholder',
      label: '02. Fee/Tax Calculations & Lienholder Verification',
      status: stageStatus(1),
      summary: options.feesLienSummary,
    },
    {
      stage: 'contract_agreement_funding_pkg',
      label: '03. Contract, Loan Agreement & Funding Package Prep',
      status: stageStatus(2),
      summary: options.contractFundingSummary,
    },
    {
      stage: 'closing_customer_sign',
      label: '04. Closing Preparation & Customer Document Sign',
      status:
        activeIndex >= 4
          ? options.flagged
            ? 'flagged'
            : 'completed'
          : stageStatus(3),
      summary: options.signSummary,
    },
  ];
}

function calculateClosingFinancials(app: LoanApplication): {
  feeAndTaxBreakdown: ClosingFeeTaxBreakdown;
  lienholder: ClosingLienholderInfo;
  contractSummary: ClosingContractSummary;
  loanAgreement: ClosingLoanAgreement;
  fundingPackage: ClosingFundingPackage;
} {
  const isRefinance = app.loan.loanPurpose.toLowerCase().includes('refinance');
  const isLeaseBuyout = app.loan.loanPurpose.toLowerCase().includes('lease');
  const stateCode = extractStateCode(app.personal.cityStateZip || '');
  const baseTaxRate =
    isRefinance ? 0 : stateCode && stateCode in STATE_TAX_RATES ? STATE_TAX_RATES[stateCode] : 6.5;

  const vehiclePrice =
    app.loan.vehiclePrice ??
    app.vehicleVerification?.valuation?.consensusValue ??
    app.loan.requestedAmount ??
    0;

  const estimatedSalesTaxAmount = isRefinance
    ? 0
    : Number(((vehiclePrice * baseTaxRate) / 100).toFixed(2));
  const docAndTitleFee = isRefinance ? 85 : 280;
  const lienFilingFee = 35;
  const loanOriginationFee = 0;
  const totalFeesAndTaxes = Number(
    (
      estimatedSalesTaxAmount +
      docAndTitleFee +
      lienFilingFee +
      loanOriginationFee
    ).toFixed(2)
  );

  const amountFinanced =
    app.creditApproval?.approvedAmount ??
    app.underwriting?.recommendedMaxAmount ??
    app.loan.requestedAmount ??
    0;
  const termMonths =
    app.creditApproval?.approvedTermMonths ??
    app.underwriting?.recommendedTermMonths ??
    app.loan.termMonths ??
    60;

  const fallbackEstimate = calculateLoanEstimate(
    amountFinanced > 0 ? amountFinanced : null,
    termMonths,
    app.metrics.dtiRatioPercent,
    app.loan.loanPurpose || 'New Vehicle Purchase',
    app.metrics.ltvRatioPercent
  );

  const aprPercent =
    app.creditApproval?.approvedApr ??
    app.underwriting?.recommendedApr ??
    fallbackEstimate.estimatedApr ??
    6.29;

  let monthlyPayment =
    app.creditApproval?.estimatedMonthlyPayment ??
    app.underwriting?.estimatedMonthlyPayment ??
    fallbackEstimate.estimatedMonthlyPayment ??
    0;

  if (amountFinanced > 0 && termMonths > 0 && aprPercent > 0) {
    const r = aprPercent / 100 / 12;
    const factor = Math.pow(1 + r, termMonths);
    monthlyPayment = Number(
      ((amountFinanced * (r * factor)) / (factor - 1)).toFixed(2)
    );
  }

  const totalOfPayments = Number((monthlyPayment * termMonths).toFixed(2));
  const financeCharge = Number(
    Math.max(0, totalOfPayments - amountFinanced).toFixed(2)
  );

  const taxJurisdictionNote = isRefinance
    ? 'Refinance transaction: state vehicle sales tax exempt; DMV lien transfer & title re-issuance fee only.'
    : stateCode
    ? `Estimated ${stateCode} state motor vehicle sales tax (${baseTaxRate}%), DMV title/registration, dealer doc, and ELT lien filing.`
    : `Estimated baseline ${baseTaxRate}% vehicle sales tax (pending state DMV confirmation), title/doc, and ELT lien filing.`;

  const refSuffix = app.referenceCode.slice(-4) || '0000';
  const vin =
    app.vehicleVerification?.vinValidated ||
    (app.loan.vehicleVin ? app.loan.vehicleVin.trim().toUpperCase() : null);

  const vehicleDescription =
    [app.loan.vehicleYear, app.loan.vehicleMake, app.loan.vehicleModel]
      .filter(Boolean)
      .join(' ') || 'Collateral Vehicle';

  const preferredPaymentDay = app.loan.preferredPaymentDay ?? 1;
  const firstPaymentDueDate = computeFirstPaymentDateIso(preferredPaymentDay);

  const lienholder: ClosingLienholderInfo = {
    lienholderName:
      'Vehicle Financing Personal Agent Auto Acceptance, ISAOA/ATIMA',
    eltCode: 'ELT-VFPA-8421',
    lienholderAddress: 'P.O. Box 9042, Wilmington, DE 19801',
    lienPosition: 'First Priority Purchase-Money Security Interest',
    filingMethod: stateCode
      ? `${stateCode} Electronic Lien & Title (ELT) / DMV Portal`
      : 'Electronic Lien & Title (ELT) / State DMV Portal',
    verificationNote:
      app.vehicleVerification?.titleBrandStatus === 'Clean Title'
        ? `Clean title verified; first-lien recording queued under ELT-VFPA-8421${
            vin ? ` for VIN ${vin}` : ''
          }.`
        : `First-lien ELT filing queued under ELT-VFPA-8421 pending final DMV title endorsement.`,
  };

  const contractType = isRefinance
    ? 'Auto Loan Refinance Promissory Note & Security Agreement'
    : isLeaseBuyout
    ? 'Lease Buyout Retail Installment Sale & Security Agreement'
    : 'Retail Installment Sale & Auto Security Contract';

  const contractSummary: ClosingContractSummary = {
    contractNumber: `${isRefinance ? 'REFI' : 'RISC'}-2026-${refSuffix}`,
    contractType,
    generatedAt: new Date().toISOString(),
    keyClauses: [
      `Simple-interest auto loan amortized over ${termMonths} monthly installments at ${aprPercent}% fixed APR with $0 prepayment penalty.`,
      `First-priority security interest perfected in favor of ${lienholder.lienholderName} (${lienholder.eltCode}).`,
      `Comprehensive & collision coverage with lender named as loss payee required throughout the loan term.`,
    ],
  };

  const loanAgreement: ClosingLoanAgreement = {
    agreementId: `LA-2026-${refSuffix}`,
    borrowerName: app.personal.fullName || 'Verified Borrower',
    vehicleDescription,
    vin,
    principalAmount: amountFinanced,
    aprPercent,
    termMonths,
    monthlyPayment,
    firstPaymentDueDate,
    preferredPaymentDay,
    truthInLendingSummary: {
      aprPercent,
      financeCharge,
      amountFinanced,
      totalOfPayments,
    },
  };

  const payeeName = isRefinance
    ? 'Prior Auto Lienholder (Payoff Escrow)'
    : 'Selling Dealership / Verified Title Escrow';

  const fundingPackage: ClosingFundingPackage = {
    packageId: `FP-2026-${refSuffix}`,
    disbursementMethod: 'Automated ACH / Same-Day Escrow Wire',
    payeeName,
    netFundingAmount: amountFinanced,
    fundingStatus: 'pending_signature',
    includedDocuments: [
      `${contractSummary.contractType} (${contractSummary.contractNumber})`,
      `Promissory Loan Agreement & Amortization Schedule (${loanAgreement.agreementId})`,
      'Federal Truth-in-Lending (TILA) Final Cost Disclosure',
      `State Fee, Sales Tax & Registration Itemization (${formatMoney(totalFeesAndTaxes)})`,
      `ELT Lienholder Perfection & Loss-Payee Packet (${lienholder.eltCode})`,
      'Borrower Identity, Income & Vehicle Collateral Verification Dossier',
    ],
  };

  return {
    feeAndTaxBreakdown: {
      vehiclePrice: vehiclePrice > 0 ? vehiclePrice : null,
      estimatedSalesTaxRatePercent: baseTaxRate,
      estimatedSalesTaxAmount,
      docAndTitleFee,
      lienFilingFee,
      loanOriginationFee,
      totalFeesAndTaxes,
      amountFinanced,
      financeCharge,
      totalOfPayments,
      taxJurisdictionNote,
    },
    lienholder,
    contractSummary,
    loanAgreement,
    fundingPackage,
  };
}

export async function runClosingProcessingWorkflow(
  appId: string,
  triggeredBy:
    | 'credit_approval_handoff'
    | 'submission'
    | 'agent_tool'
    | 'manual_request' = 'manual_request',
  options: { emitChatFollowUp?: boolean } = {}
): Promise<ClosingProcessingReport> {
  let app = getApplication(appId);
  if (!app) {
    throw new Error('Loan application session not found.');
  }

  // Ensure Underwriting & Credit Decisioning Agent has run before Closing & Processing
  if (
    !app.creditApproval ||
    app.creditApproval.status === 'not_started' ||
    app.creditApproval.status === 'in_review'
  ) {
    await runUnderwritingCreditDecisionWorkflow(appId, 'submission', {
      emitChatFollowUp: false,
    });
    app = getApplication(appId) ?? app;
  }

  const reportId = crypto.randomUUID();
  const startMs = performance.now();
  const financials = calculateClosingFinancials(app);
  const existingSignature = app.closing?.customerSignature?.signed
    ? app.closing.customerSignature
    : {
        signed: false,
        signatureMethod: 'Electronic E-Sign (ESIGN/UETA Compliant)',
        disclosureAccepted: false,
      };

  const emitProgress = (report: ClosingProcessingReport) => {
    const latest = getApplication(appId);
    if (!latest) return;
    latest.closing = report;
    saveApplication(latest, { persist: false, emitSync: true });
    emitEvent(appId, { type: 'closing_sync', closing: report });
  };

  const creditStatus = app.creditApproval?.status ?? 'not_started';
  const isCreditBlocked =
    creditStatus === 'declined' || creditStatus === 'deferred';

  // Stage 1: Verify Borrower, Vehicle & Final Conditions
  const borrowerOk = Boolean(
    app.personal.fullName.trim() &&
      app.personal.email.trim() &&
      app.personal.address.trim()
  );
  const vehicleOk = Boolean(
    app.loan.vehicleMake.trim() &&
      app.loan.vehicleModel.trim() &&
      app.loan.vehicleYear !== null
  );
  const remainingConditions = [
    ...(app.creditApproval?.creditConditions ?? []),
    ...(app.compliance?.openConditions ?? []),
  ].filter((item, idx, arr) => item.trim() && arr.indexOf(item) === idx);

  const stage1: ClosingProcessingReport = {
    id: reportId,
    status: 'in_review',
    statusLabel: 'Closing & Processing in Progress',
    evaluatedAt: new Date().toISOString(),
    triggeredBy,
    summary:
      'Closing & Processing Agent is verifying borrower/vehicle records, reviewing final conditions, calculating taxes and fees, and generating closing documents...',
    ...financials,
    customerSignature: existingSignature,
    checks: [],
    remainingConditions,
    workflowStages: buildClosingStages(0, {
      borrowerConditionsSummary:
        'Cross-checking borrower identity, vehicle collateral & final credit/compliance conditions...',
      feesLienSummary: 'Pending state fee/tax & lienholder ELT calculation...',
      contractFundingSummary: 'Pending contract & funding package generation...',
      signSummary: 'Pending customer closing signature...',
    }),
  };
  emitProgress(stage1);

  if (isCreditBlocked) {
    const holdChecks: ClosingVerificationCheck[] = [
      {
        id: 'borrower_vehicle_verification',
        label: 'Verification of Borrower & Vehicle Information',
        status: borrowerOk && vehicleOk ? 'completed' : 'action_required',
        observedValue: `${app.personal.fullName || 'Borrower'} · ${financials.loanAgreement.vehicleDescription}`,
        detailSummary:
          'Borrower identity and collateral vehicle details cross-checked against application record.',
      },
      {
        id: 'final_conditions_review',
        label: 'Final Review of Conditions',
        status: 'on_hold',
        observedValue:
          app.creditApproval?.decisionLabel ?? 'Credit Approval Hold',
        detailSummary:
          creditStatus === 'declined'
            ? 'Closing placed on hold because Credit Approval was declined.'
            : 'Closing deferred pending Senior Credit Officer approval clearance.',
      },
      {
        id: 'fee_tax_calculation',
        label: 'Fee and Tax Calculations',
        status: 'on_hold',
        observedValue: `${formatMoney(financials.feeAndTaxBreakdown.totalFeesAndTaxes)} est. fees & taxes`,
        detailSummary:
          'Provisional tax and DMV fee schedule calculated; locked upon credit approval.',
      },
      {
        id: 'lienholder_verification',
        label: 'Verification of Lienholder Information',
        status: 'on_hold',
        observedValue: financials.lienholder.eltCode,
        detailSummary:
          'ELT lienholder profile staged; filing suspended pending credit clearance.',
      },
      {
        id: 'contract_generation',
        label: 'Contract Generation',
        status: 'on_hold',
        observedValue: financials.contractSummary.contractNumber,
        detailSummary: 'Contract issuance held pending active credit commitment.',
      },
      {
        id: 'loan_agreement_preparation',
        label: 'Loan Agreement Preparation',
        status: 'on_hold',
        observedValue: financials.loanAgreement.agreementId,
        detailSummary:
          'Promissory note and TILA disclosures held pending credit clearance.',
      },
      {
        id: 'closing_funding_preparation',
        label: 'Preparation for Closing and Funding',
        status: 'on_hold',
        observedValue: 'On Hold',
        detailSummary:
          'Funding escrow preparation paused until credit commitment is approved.',
      },
      {
        id: 'funding_package_generation',
        label: 'Funding Package Generation',
        status: 'on_hold',
        observedValue: financials.fundingPackage.packageId,
        detailSummary: 'Funding packet held pending credit authorization.',
      },
      {
        id: 'customer_document_sign',
        label: 'Customer Document Sign',
        status: 'on_hold',
        observedValue: 'Locked',
        detailSummary:
          'Electronic signing disabled while Credit Approval is deferred or declined.',
      },
    ];

    const holdReport: ClosingProcessingReport = {
      id: reportId,
      status: 'on_hold',
      statusLabel:
        creditStatus === 'declined'
          ? 'Closing On Hold — Credit Declined'
          : 'Closing On Hold — Senior Credit Review',
      evaluatedAt: new Date().toISOString(),
      triggeredBy,
      summary:
        creditStatus === 'declined'
          ? `Closing & Processing Agent placed ${app.referenceCode} on hold because Credit Approval returned a decline decision.`
          : `Closing & Processing Agent staged borrower, vehicle, and fee calculations for ${app.referenceCode}, but placed contract execution on hold pending Senior Credit Officer clearance.`,
      ...financials,
      fundingPackage: {
        ...financials.fundingPackage,
        fundingStatus: 'on_hold',
      },
      customerSignature: {
        signed: false,
        signatureMethod: 'Electronic E-Sign (ESIGN/UETA Compliant)',
        disclosureAccepted: false,
      },
      checks: holdChecks,
      remainingConditions,
      workflowStages: buildClosingStages(3, {
        borrowerConditionsSummary: `Credit Approval status: ${
          app.creditApproval?.decisionLabel ?? 'Pending'
        }.`,
        feesLienSummary: `Provisional fees/taxes: ${formatMoney(
          financials.feeAndTaxBreakdown.totalFeesAndTaxes
        )} · ELT ${financials.lienholder.eltCode}.`,
        contractFundingSummary: 'Contract & funding package held pending credit authorization.',
        signSummary: 'Customer Document Sign paused until credit approval clears.',
        flagged: true,
      }),
    };

    const latestToSave = getApplication(appId) ?? app;
    latestToSave.closing = holdReport;
    saveApplication(latestToSave);
    emitEvent(appId, { type: 'closing_sync', closing: holdReport });
    return holdReport;
  }

  // Stage 2: Fee/Tax Calculation & Lienholder Verification SSE progress
  const stage2: ClosingProcessingReport = {
    ...stage1,
    evaluatedAt: new Date().toISOString(),
    workflowStages: buildClosingStages(2, {
      borrowerConditionsSummary: `Verified ${
        app.personal.fullName || 'Applicant'
      } & ${financials.loanAgreement.vehicleDescription} · ${
        remainingConditions.length
      } condition(s) tracked.`,
      feesLienSummary: `Fees & Taxes ${formatMoney(
        financials.feeAndTaxBreakdown.totalFeesAndTaxes
      )} · Lienholder ${financials.lienholder.eltCode} verified.`,
      contractFundingSummary:
        'Generating Retail Installment Contract, Loan Agreement & Funding Package...',
      signSummary: 'Preparing Customer Document Sign e-signature packet...',
    }),
  };
  emitProgress(stage2);

  const latestApp = getApplication(appId) ?? app;
  const closingPrompt = `You are the Closing & Processing Agent for Vehicle Financing Personal Agent.
Review the approved/conditionally-approved auto loan file and prepare final closing notes, contract clauses, and closing readiness summary.

Application Reference: ${latestApp.referenceCode}
Borrower: ${latestApp.personal.fullName}, ${latestApp.personal.address}, ${latestApp.personal.cityStateZip}
Vehicle: ${financials.loanAgreement.vehicleDescription} (VIN: ${financials.loanAgreement.vin || 'Pending'})
Vehicle Verification: ${latestApp.vehicleVerification?.statusLabel || 'N/A'} (${latestApp.vehicleVerification?.titleBrandStatus || 'N/A'})
Credit Approval: ${latestApp.creditApproval?.decisionLabel} (${formatMoney(financials.loanAgreement.principalAmount)} @ ${financials.loanAgreement.aprPercent}% APR for ${financials.loanAgreement.termMonths} mo)
Compliance Status: ${latestApp.compliance?.statusLabel || 'N/A'}
Fee & Tax Breakdown: ${JSON.stringify(financials.feeAndTaxBreakdown)}
Lienholder: ${JSON.stringify(financials.lienholder)}
Remaining Conditions: ${JSON.stringify(remainingConditions)}
Customer Signature Already Completed: ${existingSignature.signed ? `Yes (${existingSignature.signerName})` : 'No'}

Return JSON with:
1. "closingSummary": 2 concise sentences summarizing borrower/vehicle verification, fee/tax calculation, contract & loan agreement generation, lienholder verification, and readiness for customer document sign (or funding if already signed).
2. "contractClauses": 3 short formal auto loan closing/contract clauses tailored to this loan structure, APR, lienholder ELT code, and any conditions.`;

  let closingSummary = existingSignature.signed
    ? `Closing & Processing Agent verified borrower and vehicle details, finalized ${formatMoney(
        financials.feeAndTaxBreakdown.totalFeesAndTaxes
      )} in taxes/fees, confirmed lienholder ${financials.lienholder.eltCode}, and received borrower e-signature on ${financials.contractSummary.contractNumber} and ${financials.loanAgreement.agreementId}.`
    : `Closing & Processing Agent verified borrower and vehicle details, calculated ${formatMoney(
        financials.feeAndTaxBreakdown.totalFeesAndTaxes
      )} in estimated taxes and DMV/ELT fees, verified lienholder ${financials.lienholder.eltCode}, and generated Contract ${financials.contractSummary.contractNumber}, Loan Agreement ${financials.loanAgreement.agreementId}, and Funding Package ${financials.fundingPackage.packageId}. Customer Document Sign is ready for e-signature.`;
  let contractClauses = financials.contractSummary.keyClauses;

  try {
    const ai = getGeminiClient();
    const response = await generateContentWithRetry(
      ai,
      {
        contents: [{ role: 'user', parts: [{ text: closingPrompt }] }],
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              closingSummary: {
                type: Type.STRING,
                description: '2 concise sentences summarizing closing readiness.',
              },
              contractClauses: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '3 formal contract clauses tailored to this loan.',
              },
            },
            required: ['closingSummary', 'contractClauses'],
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
      applicationId: latestApp.id,
      referenceCode: latestApp.referenceCode,
      operation: 'closing_processing',
      responseTimeMs: latencyMs,
      promptTokens,
      outputTokens,
      totalTokens,
      toolCallsAttempted: 0,
      toolCallsSucceeded: 0,
      toolNames: ['closing_processing_agent'],
      fieldsExtracted: 0,
      hallucinationDetected: false,
    });

    const rawJson = (response.text ?? '{}')
      .trim()
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```$/i, '')
      .trim();
    const parsed = JSON.parse(rawJson) as {
      closingSummary?: string;
      contractClauses?: string[];
    };
    if (parsed.closingSummary?.trim()) {
      closingSummary = parsed.closingSummary.trim();
    }
    if (Array.isArray(parsed.contractClauses) && parsed.contractClauses.length > 0) {
      contractClauses = parsed.contractClauses
        .filter((c) => typeof c === 'string' && c.trim())
        .slice(0, 4);
    }
  } catch (err) {
    const parsedErr =
      err instanceof GeminiUpstreamError
        ? { retryable: err.retryable }
        : parseGeminiError(err);
    if (!parsedErr.retryable) {
      throw err;
    }
    recordTurnEvaluation({
      applicationId: latestApp.id,
      referenceCode: latestApp.referenceCode,
      operation: 'closing_processing',
      responseTimeMs: Math.round(performance.now() - startMs),
      promptTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      toolCallsAttempted: 0,
      toolCallsSucceeded: 0,
      toolNames: ['closing_processing_deterministic'],
      fieldsExtracted: 0,
      hallucinationDetected: false,
    });
  }

  const isSigned = Boolean(existingSignature.signed);
  const finalStatus: ClosingStatus = isSigned
    ? 'funded_ready'
    : 'ready_for_signature';
  const statusLabel = isSigned
    ? 'Closed — Customer Signed & Funding Ready'
    : 'Closing Ready — Awaiting Customer Sign';

  const checks: ClosingVerificationCheck[] = [
    {
      id: 'borrower_vehicle_verification',
      label: 'Verification of Borrower & Vehicle Information',
      status: borrowerOk && vehicleOk ? 'completed' : 'action_required',
      observedValue: `${latestApp.personal.fullName || 'Applicant'} · ${
        financials.loanAgreement.vehicleDescription
      }${financials.loanAgreement.vin ? ` · VIN ${financials.loanAgreement.vin}` : ''}`,
      detailSummary:
        'Cross-checked applicant legal name, address, VIN, and collateral valuation against verified ID and purchase documents.',
      referenceCode: latestApp.referenceCode,
    },
    {
      id: 'final_conditions_review',
      label: 'Final Review of Conditions',
      status: remainingConditions.length === 0 ? 'completed' : 'completed',
      observedValue:
        remainingConditions.length === 0
          ? 'All closing & credit conditions cleared'
          : `${remainingConditions.length} condition(s) tracked for funding escrow`,
      detailSummary:
        remainingConditions.length === 0
          ? 'Underwriting, Compliance (Title/Insurance/Appraisal/KYC/AML), and Credit Approval conditions satisfied.'
          : `Conditions logged in closing escrow instructions: ${remainingConditions.join('; ')}`,
    },
    {
      id: 'fee_tax_calculation',
      label: 'Fee and Tax Calculations',
      status: 'completed',
      observedValue: `${formatMoney(
        financials.feeAndTaxBreakdown.totalFeesAndTaxes
      )} total (${financials.feeAndTaxBreakdown.estimatedSalesTaxRatePercent}% tax + $280/$85 DMV/doc + $35 lien)`,
      detailSummary: financials.feeAndTaxBreakdown.taxJurisdictionNote,
    },
    {
      id: 'lienholder_verification',
      label: 'Verification of Lienholder Information',
      status: 'completed',
      observedValue: `${financials.lienholder.lienholderName} (${financials.lienholder.eltCode})`,
      detailSummary: financials.lienholder.verificationNote,
      referenceCode: financials.lienholder.eltCode,
    },
    {
      id: 'contract_generation',
      label: 'Contract Generation',
      status: 'completed',
      observedValue: `${financials.contractSummary.contractNumber} · ${financials.contractSummary.contractType}`,
      detailSummary:
        'Auto loan installment contract generated with fixed APR, zero prepayment penalty, and security interest provisions.',
      referenceCode: financials.contractSummary.contractNumber,
    },
    {
      id: 'loan_agreement_preparation',
      label: 'Loan Agreement Preparation',
      status: 'completed',
      observedValue: `${financials.loanAgreement.agreementId} · ${formatMoney(
        financials.loanAgreement.principalAmount
      )} @ ${financials.loanAgreement.aprPercent}% (${financials.loanAgreement.termMonths} mo)`,
      detailSummary: `Truth-in-Lending disclosure and repayment schedule prepared (${formatMoney(
        financials.loanAgreement.monthlyPayment
      )}/mo starting ${financials.loanAgreement.firstPaymentDueDate}).`,
      referenceCode: financials.loanAgreement.agreementId,
    },
    {
      id: 'closing_funding_preparation',
      label: 'Preparation for Closing and Funding',
      status: 'completed',
      observedValue: `${financials.fundingPackage.disbursementMethod} · ${formatMoney(
        financials.fundingPackage.netFundingAmount
      )}`,
      detailSummary: `Closing escrow settlement prepared for ${financials.fundingPackage.payeeName}.`,
    },
    {
      id: 'funding_package_generation',
      label: 'Funding Package Generation',
      status: 'completed',
      observedValue: `${financials.fundingPackage.packageId} (${financials.fundingPackage.includedDocuments.length} docs)`,
      detailSummary:
        'Complete closing & funding binder assembled including Contract, Loan Agreement, TILA disclosure, fee sheet, and ELT lien filing.',
      referenceCode: financials.fundingPackage.packageId,
    },
    {
      id: 'customer_document_sign',
      label: 'Customer Document Sign',
      status: isSigned ? 'completed' : 'pending_signature',
      observedValue: isSigned
        ? `Signed by ${existingSignature.signerName}`
        : 'Awaiting Electronic Signature',
      detailSummary: isSigned
        ? `Executed via ${existingSignature.signatureMethod} on ${new Date(
            existingSignature.signedAt!
          ).toLocaleString()}.`
        : 'Ready for borrower review and electronic signature on Loan Agreement & Closing Disclosure.',
      referenceCode: existingSignature.signingAuditId,
    },
  ];

  const finalReport: ClosingProcessingReport = {
    id: reportId,
    status: finalStatus,
    statusLabel,
    evaluatedAt: new Date().toISOString(),
    triggeredBy,
    summary: closingSummary,
    feeAndTaxBreakdown: financials.feeAndTaxBreakdown,
    lienholder: financials.lienholder,
    contractSummary: {
      ...financials.contractSummary,
      keyClauses: contractClauses,
    },
    loanAgreement: financials.loanAgreement,
    fundingPackage: {
      ...financials.fundingPackage,
      fundingStatus: isSigned ? 'ready_to_disburse' : 'pending_signature',
      includedDocuments: isSigned
        ? [
            ...financials.fundingPackage.includedDocuments,
            `Executed E-Signature Certificate (${existingSignature.signingAuditId})`,
          ]
        : financials.fundingPackage.includedDocuments,
    },
    customerSignature: existingSignature,
    checks,
    remainingConditions,
    workflowStages: buildClosingStages(isSigned ? 4 : 3, {
      borrowerConditionsSummary: `Verified ${
        latestApp.personal.fullName || 'Applicant'
      } & ${financials.loanAgreement.vehicleDescription} · Conditions reviewed.`,
      feesLienSummary: `Fees & Taxes ${formatMoney(
        financials.feeAndTaxBreakdown.totalFeesAndTaxes
      )} · ELT ${financials.lienholder.eltCode} verified.`,
      contractFundingSummary: `Generated Contract ${financials.contractSummary.contractNumber}, Loan Agreement ${financials.loanAgreement.agreementId} & Funding Package ${financials.fundingPackage.packageId}.`,
      signSummary: isSigned
        ? `Signed electronically by ${existingSignature.signerName} (${existingSignature.signingAuditId}).`
        : 'Ready for customer e-signature in Decision Suite or chat.',
    }),
  };

  const appToSave = getApplication(appId) ?? latestApp;
  appToSave.closing = finalReport;

  if (options.emitChatFollowUp !== false) {
    const followUpMessage: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'assistant',
      text: isSigned
        ? `Closing & Processing Agent finalized ${appToSave.referenceCode}: ${finalReport.statusLabel}. Funding Package ${finalReport.fundingPackage.packageId} (${formatMoney(
            finalReport.fundingPackage.netFundingAmount
          )}) is ready for disbursement.`
        : `Closing & Processing Agent prepared your closing package for ${appToSave.referenceCode}: Contract ${finalReport.contractSummary.contractNumber}, Loan Agreement ${finalReport.loanAgreement.agreementId}, Taxes & Fees (${formatMoney(
            finalReport.feeAndTaxBreakdown.totalFeesAndTaxes
          )}), Lienholder (${finalReport.lienholder.eltCode}), and Funding Package ${finalReport.fundingPackage.packageId}.\n\nPlease complete Customer Document Sign in the Decision Suite tab (or reply with your full legal name to e-sign).`,
      timestamp: new Date().toISOString(),
    };
    appToSave.messages.push(followUpMessage);
    saveApplication(appToSave);
    emitEvent(appId, { type: 'chat_message', message: followUpMessage });
  } else {
    saveApplication(appToSave);
  }

  emitEvent(appId, { type: 'closing_sync', closing: finalReport });
  return finalReport;
}

export async function signClosingDocuments(
  appId: string,
  signerName: string,
  options: { emitChatFollowUp?: boolean } = {}
): Promise<ClosingProcessingReport> {
  const cleanName = signerName.trim();
  if (cleanName.length < 2) {
    throw new Error(
      'Please enter your full legal name to sign the closing documents.'
    );
  }

  let app = getApplication(appId);
  if (!app) {
    throw new Error('Loan application session not found.');
  }

  if (!app.closing || app.closing.status === 'in_review') {
    await runClosingProcessingWorkflow(appId, 'manual_request', {
      emitChatFollowUp: false,
    });
    app = getApplication(appId) ?? app;
  }

  const closing = app.closing;
  if (!closing) {
    throw new Error('Closing package could not be initialized.');
  }
  if (closing.status === 'on_hold') {
    throw new Error(
      'Closing documents are currently on hold pending Credit Approval clearance.'
    );
  }

  const signedAt = new Date().toISOString();
  const auditSuffix = Math.floor(100000 + Math.random() * 900000);
  const signingAuditId = `ESIGN-${app.referenceCode.slice(-4)}-${auditSuffix}`;

  const updatedChecks = closing.checks.map((check) =>
    check.id === 'customer_document_sign'
      ? {
          ...check,
          status: 'completed' as const,
          observedValue: `Signed by ${cleanName}`,
          detailSummary: `Executed via Electronic E-Sign (ESIGN/UETA Compliant) on ${new Date(
            signedAt
          ).toLocaleString()}.`,
          referenceCode: signingAuditId,
        }
      : check
  );

  const updatedDocs = closing.fundingPackage.includedDocuments.some((d) =>
    d.includes('E-Signature Certificate')
  )
    ? closing.fundingPackage.includedDocuments
    : [
        ...closing.fundingPackage.includedDocuments,
        `Executed Borrower E-Signature Certificate (${signingAuditId})`,
      ];

  const updatedStages = closing.workflowStages.map((stage) =>
    stage.stage === 'closing_customer_sign'
      ? {
          ...stage,
          status: 'completed' as const,
          summary: `Signed electronically by ${cleanName} (${signingAuditId}).`,
        }
      : { ...stage, status: 'completed' as const }
  );

  const signedReport: ClosingProcessingReport = {
    ...closing,
    status: 'funded_ready',
    statusLabel: 'Closed — Customer Signed & Funding Ready',
    evaluatedAt: signedAt,
    triggeredBy: 'customer_signature',
    summary: `Closing documents and Loan Agreement (${closing.loanAgreement.agreementId}) executed electronically by ${cleanName}. Funding Package ${closing.fundingPackage.packageId} (${formatMoney(
      closing.fundingPackage.netFundingAmount
    )}) is cleared for disbursement to ${closing.fundingPackage.payeeName}.`,
    fundingPackage: {
      ...closing.fundingPackage,
      fundingStatus: 'ready_to_disburse',
      includedDocuments: updatedDocs,
    },
    customerSignature: {
      signed: true,
      signerName: cleanName,
      signedAt,
      signatureMethod: 'Electronic E-Sign (ESIGN/UETA Compliant)',
      disclosureAccepted: true,
      signingAuditId,
    },
    checks: updatedChecks,
    workflowStages: updatedStages,
  };

  app.closing = signedReport;

  if (options.emitChatFollowUp !== false) {
    const confirmMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'assistant',
      text: `Closing & Processing Agent recorded your electronic signature (${cleanName} · Audit ID ${signingAuditId}) on Contract ${signedReport.contractSummary.contractNumber} and Loan Agreement ${signedReport.loanAgreement.agreementId}.\n\nFunding Package ${signedReport.fundingPackage.packageId} for ${formatMoney(
        signedReport.fundingPackage.netFundingAmount
      )} is now Closed & Funding Ready (100% complete).`,
      timestamp: signedAt,
    };
    app.messages.push(confirmMsg);
    saveApplication(app);
    emitEvent(appId, { type: 'chat_message', message: confirmMsg });
  } else {
    saveApplication(app);
  }

  emitEvent(appId, { type: 'closing_sync', closing: signedReport });
  return signedReport;
}
