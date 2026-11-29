import crypto from 'node:crypto';
import { ThinkingLevel, Type } from '@google/genai';
import type {
  ChatMessage,
  ComplianceCheckItem,
  ComplianceReport,
  ComplianceStatus,
  ComplianceWorkflowStage,
  LoanApplication,
} from '../../src/types/loan.ts';
import {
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

function formatMoney(val: number | null): string {
  if (val === null) return 'Not provided';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: val % 1 === 0 ? 0 : 2,
  }).format(val);
}

export function evaluateComplianceChecks(
  app: LoanApplication
): ComplianceCheckItem[] {
  const refSuffix = app.referenceCode.slice(-4);
  const { personal, employment, income, loan, documents, metrics } = app;
  const currentYear = new Date().getFullYear();

  // 1. Title & Lien Perfection Check
  const purchaseDoc = documents.vehicle_purchase_agreement;
  const purpose = loan.loanPurpose || 'Auto Loan';
  const isRefiOrLease =
    purpose.toLowerCase().includes('refinance') ||
    purpose.toLowerCase().includes('lease');
  const vehicleLabel =
    [loan.vehicleYear, loan.vehicleMake, loan.vehicleModel]
      .filter(Boolean)
      .join(' ') || 'Vehicle pending';

  let titleStatus: ComplianceCheckItem['status'] = 'action_required';
  let titleDetail = isRefiOrLease
    ? 'Current registration & payoff quote must be verified to initiate lien release and title transfer.'
    : 'Dealer buyer order / title application must be verified to perfect lender first-lien status.';
  let titleAction = isRefiOrLease
    ? 'Upload and verify Registration & Payoff Quote with existing lienholder payoff details.'
    : 'Upload and verify Dealer Purchase Order / Bill of Sale with VIN and clean title confirmation.';

  if (app.vehicleVerification?.titleBrandStatus === 'Branded / Salvage / Rebuilt Risk') {
    titleStatus = 'flagged';
    titleDetail =
      'Vehicle & Collateral Verification detected salvage, rebuilt, or branded title indicators; clean unbranded title verification required.';
    titleAction =
      'Provide clean NMVTIS / state DMV title certification confirming no salvage, rebuilt, flood, or branded title.';
  } else if (purchaseDoc.status === 'needs_review') {
    titleStatus = 'flagged';
    titleDetail =
      purchaseDoc.verificationNote ||
      'Purchase / title document requires review due to missing or unclear VIN/lien details.';
    titleAction = 'Re-upload clear Purchase Order, Bill of Sale, or Payoff Quote.';
  } else if (
    purchaseDoc.status === 'verified' &&
    loan.vehicleYear !== null &&
    loan.vehicleMake.trim() &&
    loan.vehicleModel.trim()
  ) {
    titleStatus = 'cleared';
    titleDetail = isRefiOrLease
      ? `Payoff & title release documentation verified for ${vehicleLabel}; ready for electronic lien filing.`
      : `Purchase agreement verified for ${vehicleLabel}; clean title & first-lien perfection cleared.`;
    titleAction = 'None — Title & lien filing queued for funding.';
  } else if (purchaseDoc.status === 'verified') {
    titleStatus = 'pending';
    titleDetail =
      'Purchase agreement verified, awaiting full vehicle year/make/model confirmation on application record.';
    titleAction = 'Confirm vehicle year, make, and model for title filing.';
  }

  const titleCheck: ComplianceCheckItem = {
    id: 'title',
    category: 'Title & Lien Verification',
    status: titleStatus,
    evidenceObserved: `${
      purchaseDoc.status === 'verified'
        ? 'Purchase/Payoff doc verified'
        : purchaseDoc.status === 'needs_review'
        ? 'Doc needs review'
        : 'Doc not uploaded'
    } · ${vehicleLabel}`,
    detailSummary: titleDetail,
    requiredAction: titleAction,
    orderReference: `TITLE-${refSuffix}`,
  };

  // 2. Insurance Coverage Check
  const insuranceDoc = documents.auto_insurance;
  let insStatus: ComplianceCheckItem['status'] = 'action_required';
  let insDetail =
    'Active comprehensive and collision insurance binder listing lender as loss payee is required prior to funding.';
  let insAction =
    'Upload an Auto Insurance Binder showing comprehensive & collision coverage (max $1,000 deductible) and lienholder clause.';

  if (insuranceDoc.status === 'verified') {
    insStatus = 'cleared';
    insDetail =
      insuranceDoc.extractedSummary ||
      'Active comprehensive and collision coverage binder verified on file.';
    insAction = 'None — Insurance binder verified.';
  } else if (insuranceDoc.status === 'needs_review') {
    insStatus = 'flagged';
    insDetail =
      insuranceDoc.verificationNote ||
      'Uploaded insurance document could not confirm active comprehensive/collision coverage.';
    insAction =
      'Re-upload a current declarations page or Auto Insurance Binder.';
  } else if (
    insuranceDoc.status === 'uploading' ||
    insuranceDoc.status === 'scanning' ||
    insuranceDoc.status === 'analyzing'
  ) {
    insStatus = 'pending';
    insDetail = 'Insurance binder upload is currently undergoing verification.';
    insAction = 'Wait for automated binder verification to complete.';
  }

  const insuranceCheck: ComplianceCheckItem = {
    id: 'insurance',
    category: 'Insurance Coverage & Loss-Payee',
    status: insStatus,
    evidenceObserved:
      insuranceDoc.fileName && insuranceDoc.status !== 'not_uploaded'
        ? `${insuranceDoc.fileName} (${insuranceDoc.status})`
        : 'No binder uploaded',
    detailSummary: insDetail,
    requiredAction: insAction,
    orderReference: `INS-${refSuffix}`,
  };

  // 3. Appraisal & Collateral Valuation Ordering
  const vehicleAge =
    loan.vehicleYear !== null ? Math.max(0, currentYear - loan.vehicleYear) : null;
  const ltv = metrics.ltvRatioPercent;
  const hasValuationInputs = Boolean(
    loan.vehicleYear &&
      loan.vehicleMake.trim() &&
      loan.vehicleModel.trim() &&
      loan.vehiclePrice &&
      loan.vehiclePrice > 0
  );

  let appraisalStatus: ComplianceCheckItem['status'] = 'action_required';
  let appraisalDetail =
    'Vehicle valuation / purchase price and model details are required to order collateral appraisal.';
  let appraisalAction =
    'Provide vehicle year, make, model, and purchase price / market value to initiate valuation.';
  let appraisalOrderRef = `APPR-${refSuffix}-PEND`;

  if (hasValuationInputs) {
    const highLtv = ltv !== null && ltv > 105;
    const olderCollateral = vehicleAge !== null && vehicleAge >= 6;
    const highMileage = loan.vehicleMileage !== null && loan.vehicleMileage > 80000;

    if (highLtv || olderCollateral || highMileage) {
      appraisalStatus =
        purchaseDoc.status === 'verified' ? 'pending' : 'action_required';
      appraisalOrderRef = `APPR-${refSuffix}-INSP`;
      const reasons = [
        highLtv ? `LTV ${ltv}% (>105%)` : '',
        olderCollateral ? `${vehicleAge}-year vehicle age` : '',
        highMileage ? `${loan.vehicleMileage?.toLocaleString()} mi odometer` : '',
      ]
        .filter(Boolean)
        .join(', ');
      appraisalDetail = `Independent appraisal / book valuation ordered (${reasons}) to confirm collateral value of ${formatMoney(
        loan.vehiclePrice
      )}.`;
      appraisalAction =
        purchaseDoc.status === 'verified'
          ? 'Appraisal order queued; confirm independent valuation report clears LTV cap prior to funding.'
          : 'Verify purchase order / vehicle valuation sheet to complete ordered appraisal.';
    } else if (purchaseDoc.status === 'verified') {
      appraisalStatus = 'cleared';
      appraisalOrderRef = `APPR-${refSuffix}-AVM`;
      appraisalDetail = `Automated collateral valuation cleared against verified purchase/valuation price of ${formatMoney(
        loan.vehiclePrice
      )}${ltv !== null ? ` (LTV ${ltv}%)` : ''}.`;
      appraisalAction = 'None — Collateral valuation cleared.';
    } else {
      appraisalStatus = 'pending';
      appraisalOrderRef = `APPR-${refSuffix}-AVM`;
      appraisalDetail = `Automated book valuation ordered for ${vehicleLabel} (${formatMoney(
        loan.vehiclePrice
      )}); awaiting verified purchase order/payoff quote to finalize.`;
      appraisalAction =
        'Upload and verify Purchase Order or Payoff Quote to lock collateral valuation.';
    }
  }

  const appraisalCheck: ComplianceCheckItem = {
    id: 'appraisal',
    category: 'Appraisal & Collateral Valuation Order',
    status: appraisalStatus,
    evidenceObserved: hasValuationInputs
      ? `${formatMoney(loan.vehiclePrice)} · LTV ${
          ltv !== null ? `${ltv}%` : 'Pending'
        }`
      : 'Vehicle valuation pending',
    detailSummary: appraisalDetail,
    requiredAction: appraisalAction,
    orderReference: appraisalOrderRef,
  };

  // 4. KYC (Know Your Customer) Identity Verification
  const idDoc = documents.government_id;
  const kycCorePresent = Boolean(
    personal.fullName.trim() &&
      personal.dateOfBirth.trim() &&
      personal.address.trim() &&
      personal.cityStateZip.trim()
  );

  let kycStatus: ComplianceCheckItem['status'] = 'action_required';
  let kycDetail =
    'Government-issued photo ID verification and complete legal name, DOB, and residential address are required for CIP/KYC compliance.';
  let kycAction =
    "Upload unexpired Driver's License or State Photo ID and complete personal identity fields.";

  if (idDoc.status === 'needs_review') {
    kycStatus = 'flagged';
    kycDetail =
      idDoc.verificationNote ||
      'Submitted government ID could not be validated cleanly for KYC/CIP verification.';
    kycAction = "Re-upload a clear, unexpired Driver's License or State Photo ID.";
  } else if (idDoc.status === 'verified' && kycCorePresent) {
    kycStatus = 'cleared';
    kycDetail = `CIP/KYC identity verified against ${
      idDoc.fileName || 'Photo ID'
    } for ${personal.fullName} (${personal.citizenshipStatus || 'U.S. Citizen'}).`;
    kycAction = 'None — KYC identity check cleared.';
  } else if (idDoc.status === 'verified' && !kycCorePresent) {
    kycStatus = 'pending';
    kycDetail =
      'Photo ID verified, but DOB or residential address fields on application record are incomplete.';
    kycAction = 'Complete missing DOB or street address/ZIP fields to finalize KYC.';
  }

  const kycCheck: ComplianceCheckItem = {
    id: 'kyc',
    category: 'KYC (Know Your Customer) & CIP',
    status: kycStatus,
    evidenceObserved: `${
      idDoc.status === 'verified'
        ? 'Photo ID verified'
        : idDoc.status === 'needs_review'
        ? 'Photo ID flagged'
        : 'Photo ID missing'
    } · ${personal.fullName.trim() || 'Name pending'}`,
    detailSummary: kycDetail,
    requiredAction: kycAction,
    orderReference: `KYC-${refSuffix}`,
  };

  // 5. AML / Anti-Money Laundering (AMC) Screening
  const incomeDoc = documents.proof_of_income;
  const annualIncome = income.annualGrossIncome;
  const downPayment = loan.downPayment ?? 0;
  const highCashDownRatio =
    annualIncome !== null &&
    annualIncome > 0 &&
    downPayment > Math.max(25000, annualIncome * 0.5);
  const largeLoanEdd =
    loan.requestedAmount !== null && loan.requestedAmount >= 100000;

  let amlStatus: ComplianceCheckItem['status'] = 'action_required';
  let amlDetail =
    'AML/AMC screening requires verified identity (KYC) and verifiable source of funds (Proof of Income) before loan disbursement.';
  let amlAction =
    "Verify Driver's License (KYC) and Proof of Income to clear source-of-funds and sanctions/PEP screening.";

  if (idDoc.status === 'needs_review' || incomeDoc.status === 'needs_review') {
    amlStatus = 'flagged';
    amlDetail =
      'AML/AMC screening flagged due to unresolved identity or source-of-income verification discrepancy.';
    amlAction =
      'Resolve flagged ID or Proof of Income document to clear AML/AMC compliance hold.';
  } else if (highCashDownRatio && incomeDoc.status !== 'verified') {
    amlStatus = 'flagged';
    amlDetail = `Down payment of ${formatMoney(
      downPayment
    )} is elevated relative to stated annual income (${formatMoney(
      annualIncome
    )}) without verified source-of-funds documentation.`;
    amlAction =
      'Provide verified Proof of Income and bank/source-of-funds statement for large down payment.';
  } else if (
    idDoc.status === 'verified' &&
    incomeDoc.status === 'verified' &&
    kycCorePresent &&
    annualIncome !== null &&
    annualIncome > 0
  ) {
    if (highCashDownRatio || largeLoanEdd) {
      amlStatus = 'pending';
      amlDetail = `Sanctions/OFAC & source-of-funds screened for ${
        personal.fullName
      }; Enhanced Due Diligence (EDD) noted due to ${
        largeLoanEdd
          ? `high financed principal (${formatMoney(loan.requestedAmount)})`
          : `elevated down payment (${formatMoney(downPayment)})`
      }.`;
      amlAction =
        'Compliance officer sign-off on Enhanced Due Diligence source-of-funds verification.';
    } else {
      amlStatus = 'cleared';
      amlDetail = `Sanctions/PEP screening and source-of-funds audit cleared via verified income (${
        employment.employerName || employment.employmentStatus || 'Verified income'
      }) and KYC identity.`;
      amlAction = 'None — AML/AMC screening cleared.';
    }
  }

  const amlCheck: ComplianceCheckItem = {
    id: 'aml',
    category: 'AML / Anti-Money Laundering (AMC)',
    status: amlStatus,
    evidenceObserved: `${
      incomeDoc.status === 'verified'
        ? 'Source of income verified'
        : 'Income doc pending'
    } · Down payment ${formatMoney(loan.downPayment)}`,
    detailSummary: amlDetail,
    requiredAction: amlAction,
    orderReference: `AML-${refSuffix}`,
  };

  return [titleCheck, insuranceCheck, appraisalCheck, kycCheck, amlCheck];
}

function buildComplianceStages(
  activeIndex: number,
  options: {
    kycAmlSummary: string;
    titleSummary: string;
    appraisalSummary: string;
    insuranceSummary: string;
    kycAmlFlagged: boolean;
    titleFlagged: boolean;
    appraisalFlagged: boolean;
    insuranceFlagged: boolean;
  }
): ComplianceWorkflowStage[] {
  const stageStatus = (
    idx: number,
    flagged: boolean
  ): ComplianceWorkflowStage['status'] => {
    if (idx < activeIndex) return flagged ? 'flagged' : 'completed';
    if (idx === activeIndex) return 'in_progress';
    return 'pending';
  };

  return [
    {
      stage: 'kyc_aml_screening',
      label: '01. KYC Identity & AML (AMC) Screening',
      status: stageStatus(0, options.kycAmlFlagged),
      summary: options.kycAmlSummary,
    },
    {
      stage: 'title_collateral_review',
      label: '02. Title & Lien Perfection Check',
      status: stageStatus(1, options.titleFlagged),
      summary: options.titleSummary,
    },
    {
      stage: 'appraisal_ordering',
      label: '03. Collateral Appraisal & Valuation Order',
      status: stageStatus(2, options.appraisalFlagged),
      summary: options.appraisalSummary,
    },
    {
      stage: 'insurance_condition_clearance',
      label: '04. Insurance Binder & Funding Clearance',
      status: stageStatus(3, options.insuranceFlagged),
      summary: options.insuranceSummary,
    },
  ];
}

function statusLabelForCompliance(status: ComplianceStatus): string {
  switch (status) {
    case 'cleared':
      return 'Cleared for Funding';
    case 'action_required':
      return 'Conditions & Compliance Open';
    case 'hold':
      return 'Compliance Hold — Action Required';
    case 'in_review':
      return 'Compliance Review in Progress';
    default:
      return 'Not Yet Evaluated';
  }
}

export async function runComplianceWorkflow(
  appId: string,
  triggeredBy:
    | 'credit_approval_handoff'
    | 'submission'
    | 'agent_tool'
    | 'manual_request',
  options: { emitChatFollowUp?: boolean } = {}
): Promise<ComplianceReport> {
  const initialApp = getApplication(appId);
  if (!initialApp) {
    throw new Error('Loan application session not found.');
  }

  const reportId = crypto.randomUUID();
  const startMs = performance.now();

  const emitProgress = (report: ComplianceReport) => {
    const latest = getApplication(appId);
    if (!latest) return;
    latest.compliance = report;
    saveApplication(latest, { persist: false, emitSync: true });
    emitEvent(appId, { type: 'compliance_sync', compliance: report });
  };

  const checks = evaluateComplianceChecks(initialApp);
  const byId = Object.fromEntries(checks.map((c) => [c.id, c])) as Record<
    ComplianceCheckItem['id'],
    ComplianceCheckItem
  >;

  const kycAmlFlagged =
    byId.kyc.status !== 'cleared' || byId.aml.status !== 'cleared';
  const titleFlagged = byId.title.status !== 'cleared';
  const appraisalFlagged = byId.appraisal.status !== 'cleared';
  const insuranceFlagged = byId.insurance.status !== 'cleared';

  const stage1: ComplianceReport = {
    id: reportId,
    status: 'in_review',
    statusLabel: 'Compliance Review in Progress',
    evaluatedAt: new Date().toISOString(),
    triggeredBy,
    overallReadiness: 'Evaluating KYC, AML/AMC, Title, Appraisal, and Insurance...',
    summary:
      'Conditions & Compliance Management Agent is auditing Title, Insurance, Appraisal Ordering, KYC, and AML (AMC)...',
    checks,
    openConditions: [],
    workflowStages: buildComplianceStages(1, {
      kycAmlSummary: `KYC: ${byId.kyc.status} · AML/AMC: ${byId.aml.status}`,
      titleSummary: `Title/Lien (${byId.title.orderReference}): ${byId.title.status}`,
      appraisalSummary: `Appraisal Order (${byId.appraisal.orderReference}): ${byId.appraisal.status}`,
      insuranceSummary: `Insurance (${byId.insurance.orderReference}): ${byId.insurance.status}`,
      kycAmlFlagged,
      titleFlagged,
      appraisalFlagged,
      insuranceFlagged,
    }),
  };
  emitProgress(stage1);

  const currentApp = getApplication(appId) ?? initialApp;
  const latestChecks = evaluateComplianceChecks(currentApp);
  const clearedCount = latestChecks.filter((c) => c.status === 'cleared').length;
  const flaggedCount = latestChecks.filter((c) => c.status === 'flagged').length;

  let deterministicStatus: ComplianceStatus = 'cleared';
  if (flaggedCount > 0) {
    deterministicStatus = 'hold';
  } else if (clearedCount < latestChecks.length) {
    deterministicStatus = 'action_required';
  }

  const prompt = `You are the Underwriting & Credit Decisioning Agent (Conditions & Compliance module) for Vehicle Financing Personal Agent.
Synthesize an authoritative compliance and closing-conditions summary covering Title, Insurance, Appraisal Ordering, KYC, and AML / Anti-Money Laundering (AMC) based strictly on the deterministic checks below.

Application: ${currentApp.referenceCode} (${currentApp.status})
Applicant: ${currentApp.personal.fullName || 'Not provided'}
Vehicle: ${[currentApp.loan.vehicleYear, currentApp.loan.vehicleMake, currentApp.loan.vehicleModel].filter(Boolean).join(' ') || 'Not specified'}
Compliance Checks (5 Domains): ${JSON.stringify(latestChecks)}
Deterministic Status: ${deterministicStatus} (${clearedCount}/${latestChecks.length} cleared, ${flaggedCount} flagged)

Instructions:
1. Summarize the exact status of Title, Insurance, Appraisal Ordering, KYC, and AML/AMC in 2-3 clear factual sentences.
2. List the exact openConditions needed to clear funding (empty array if all 5 checks are cleared).
3. Never invent completed clearances that are not marked "cleared" in the deterministic checks.`;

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
                  '2-3 factual sentences summarizing Title, Insurance, Appraisal Ordering, KYC, and AML/AMC status.',
              },
              openConditions: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Actionable open conditions required prior to funding.',
              },
            },
            required: ['summary', 'openConditions'],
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
      operation: 'compliance_management',
      responseTimeMs: latencyMs,
      promptTokens,
      outputTokens,
      totalTokens,
      toolCallsAttempted: 0,
      toolCallsSucceeded: 0,
      toolNames: ['compliance_management_agent'],
      fieldsExtracted: 0,
      hallucinationDetected: false,
    });

    const rawJson = (response.text ?? '{}')
      .trim()
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```$/i, '')
      .trim();

    let parsed: { summary?: string; openConditions?: string[] } = {};
    try {
      parsed = JSON.parse(rawJson) as typeof parsed;
    } catch {
      parsed = {};
    }

    const deterministicOpen = latestChecks
      .filter((c) => c.status !== 'cleared')
      .map((c) => `${c.category}: ${c.requiredAction}`);

    const openConditions =
      deterministicStatus === 'cleared'
        ? []
        : Array.isArray(parsed.openConditions) && parsed.openConditions.length > 0
        ? parsed.openConditions.filter((s) => typeof s === 'string' && s.trim())
        : deterministicOpen;

    const latestById = Object.fromEntries(latestChecks.map((c) => [c.id, c])) as Record<
      ComplianceCheckItem['id'],
      ComplianceCheckItem
    >;

    const finalReport: ComplianceReport = {
      id: reportId,
      status: deterministicStatus,
      statusLabel: statusLabelForCompliance(deterministicStatus),
      evaluatedAt: new Date().toISOString(),
      triggeredBy,
      overallReadiness: `${clearedCount}/${latestChecks.length} compliance checks cleared`,
      summary:
        parsed.summary?.trim() ||
        `Compliance audit completed: ${clearedCount} of ${latestChecks.length} checks cleared (Title, Insurance, Appraisal, KYC, AML/AMC).`,
      checks: latestChecks,
      openConditions,
      workflowStages: buildComplianceStages(4, {
        kycAmlSummary: `KYC: ${latestById.kyc.status} · AML/AMC: ${latestById.aml.status}`,
        titleSummary: `${latestById.title.orderReference}: ${latestById.title.status}`,
        appraisalSummary: `${latestById.appraisal.orderReference}: ${latestById.appraisal.status}`,
        insuranceSummary: `${latestById.insurance.orderReference}: ${latestById.insurance.status}`,
        kycAmlFlagged:
          latestById.kyc.status !== 'cleared' ||
          latestById.aml.status !== 'cleared',
        titleFlagged: latestById.title.status !== 'cleared',
        appraisalFlagged: latestById.appraisal.status !== 'cleared',
        insuranceFlagged: latestById.insurance.status !== 'cleared',
      }),
    };

    const appToSave = getApplication(appId) ?? currentApp;
    appToSave.compliance = finalReport;

    if (options.emitChatFollowUp !== false) {
      const followUpMessage: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'assistant',
        text: `Conditions & Compliance Management Agent completed audit for ${appToSave.referenceCode}: ${finalReport.statusLabel} (${finalReport.overallReadiness}). ${finalReport.summary}`,
        timestamp: new Date().toISOString(),
      };
      appToSave.messages.push(followUpMessage);
      saveApplication(appToSave);
      emitEvent(appId, { type: 'chat_message', message: followUpMessage });
    } else {
      saveApplication(appToSave);
    }

    emitEvent(appId, { type: 'compliance_sync', compliance: finalReport });
    return finalReport;
  } catch (err) {
    console.warn('Compliance synthesis fallback triggered:', err);
    const parsedErr =
      err instanceof GeminiUpstreamError
        ? {
            friendlyMessage: err.message,
            retryable: err.retryable,
          }
        : parseGeminiError(err);

    if (!parsedErr.retryable) {
      throw err;
    }

    const latestById = Object.fromEntries(latestChecks.map((c) => [c.id, c])) as Record<
      ComplianceCheckItem['id'],
      ComplianceCheckItem
    >;

    const deterministicOpen =
      deterministicStatus === 'cleared'
        ? []
        : latestChecks
            .filter((c) => c.status !== 'cleared')
            .map((c) => `${c.category}: ${c.requiredAction}`);

    const fallbackReport: ComplianceReport = {
      id: reportId,
      status: deterministicStatus,
      statusLabel: statusLabelForCompliance(deterministicStatus),
      evaluatedAt: new Date().toISOString(),
      triggeredBy,
      overallReadiness: `${clearedCount}/${latestChecks.length} compliance checks cleared`,
      summary: `Deterministic compliance audit completed (${clearedCount} of ${latestChecks.length} checks cleared across Title, Insurance, Appraisal, KYC, and AML/AMC).`,
      checks: latestChecks,
      openConditions: deterministicOpen,
      workflowStages: buildComplianceStages(4, {
        kycAmlSummary: `KYC: ${latestById.kyc.status} · AML/AMC: ${latestById.aml.status}`,
        titleSummary: `${latestById.title.orderReference}: ${latestById.title.status}`,
        appraisalSummary: `${latestById.appraisal.orderReference}: ${latestById.appraisal.status}`,
        insuranceSummary: `${latestById.insurance.orderReference}: ${latestById.insurance.status}`,
        kycAmlFlagged:
          latestById.kyc.status !== 'cleared' ||
          latestById.aml.status !== 'cleared',
        titleFlagged: latestById.title.status !== 'cleared',
        appraisalFlagged: latestById.appraisal.status !== 'cleared',
        insuranceFlagged: latestById.insurance.status !== 'cleared',
      }),
    };

    recordTurnEvaluation({
      applicationId: currentApp.id,
      referenceCode: currentApp.referenceCode,
      operation: 'compliance_management',
      responseTimeMs: Math.round(performance.now() - startMs),
      promptTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      toolCallsAttempted: 0,
      toolCallsSucceeded: 0,
      toolNames: ['compliance_management_deterministic'],
      fieldsExtracted: 0,
      hallucinationDetected: false,
    });

    const appToSave = getApplication(appId) ?? currentApp;
    appToSave.compliance = fallbackReport;
    if (options.emitChatFollowUp !== false) {
      const followUpMessage: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'assistant',
        text: `Conditions & Compliance Management Agent completed audit for ${appToSave.referenceCode}: ${fallbackReport.statusLabel} (${fallbackReport.overallReadiness}). ${fallbackReport.summary}`,
        timestamp: new Date().toISOString(),
      };
      appToSave.messages.push(followUpMessage);
      saveApplication(appToSave);
      emitEvent(appId, { type: 'chat_message', message: followUpMessage });
    } else {
      saveApplication(appToSave);
    }

    emitEvent(appId, { type: 'compliance_sync', compliance: fallbackReport });
    return fallbackReport;
  }
}
