import crypto from 'node:crypto';
import { ThinkingLevel, Type } from '@google/genai';
import type {
  ChatMessage,
  LoanApplication,
  UnderwritingPolicyCheck,
  UnderwritingReport,
  UnderwritingStatus,
  UnderwritingWorkflowStage,
} from '../../src/types/loan.ts';
import {
  calculateLoanEstimate,
  emitEvent,
  getApplication,
  recordTurnEvaluation,
  saveApplication,
} from '../customerExperienceAgent.ts';
import { getBorrowingGuide } from '../knowledgeBase.ts';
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

export function evaluateUnderwritingPolicyChecks(
  app: LoanApplication
): UnderwritingPolicyCheck[] {
  const guide = getBorrowingGuide();
  const { employment, income, loan, documents, metrics } = app;
  const currentYear = new Date().getFullYear();

  const loanTypeRule =
    guide.loanTypes.find(
      (lt) => lt.name.toLowerCase() === loan.loanPurpose.trim().toLowerCase()
    ) ?? guide.loanTypes[0];

  const checks: UnderwritingPolicyCheck[] = [];

  // 1. Loan Limits & Term Eligibility
  const amount = loan.requestedAmount;
  const term = loan.termMonths;
  const amountValid =
    amount !== null &&
    amount >= guide.loanLimits.minAmount &&
    amount <= guide.loanLimits.maxAmount;
  const termSupported =
    term !== null && guide.loanLimits.supportedTermsMonths.includes(term);
  const termTypical =
    term !== null &&
    loanTypeRule &&
    loanTypeRule.typicalTermsMonths.includes(term);

  let limitsStatus: UnderwritingPolicyCheck['status'] = 'pass';
  let limitsNote = 'Requested loan amount and term align with program limits.';
  if (amount === null || term === null) {
    limitsStatus = 'warning';
    limitsNote =
      'Requested financed amount and repayment term are needed for full limit verification.';
  } else if (!amountValid || !termSupported) {
    limitsStatus = 'fail';
    limitsNote = `Program limits require $${guide.loanLimits.minAmount.toLocaleString()}–$${guide.loanLimits.maxAmount.toLocaleString()} over ${guide.loanLimits.supportedTermsMonths.join(
      '/'
    )} months.`;
  } else if (!termTypical) {
    limitsStatus = 'warning';
    limitsNote = `${term} months exceeds typical ${loanTypeRule.typicalTermsMonths.join(
      '/'
    )}-month terms for ${loanTypeRule.name}.`;
  }

  checks.push({
    id: 'loan_limits',
    label: 'Loan Amount & Term Limits',
    status: limitsStatus,
    observedValue: `${formatMoney(amount)} · ${term ? `${term} mo` : 'No term'}`,
    guideline: `$${guide.loanLimits.minAmount.toLocaleString()}–$${guide.loanLimits.maxAmount.toLocaleString()} · ${
      loanTypeRule?.typicalTermsMonths.join('/') ?? '36–84'
    } mo`,
    note: limitsNote,
  });

  // 2. Debt-to-Income (DTI) Capacity
  const dti = metrics.dtiRatioPercent;
  let dtiStatus: UnderwritingPolicyCheck['status'] = 'warning';
  let dtiNote = 'Annual income and monthly obligations are required to compute DTI.';
  if (dti !== null) {
    if (dti <= 30) {
      dtiStatus = 'pass';
      dtiNote = 'Favorable debt capacity; qualifies for preferred rate tier.';
    } else if (dti <= 43) {
      dtiStatus = 'pass';
      dtiNote = 'Within standard auto loan underwriting DTI threshold (<= 43%).';
    } else if (dti <= 50) {
      dtiStatus = 'warning';
      dtiNote =
        'DTI is elevated above 43%. Larger down payment or longer term may strengthen approval.';
    } else {
      dtiStatus = 'fail';
      dtiNote =
        'DTI exceeds the 50% underwriting ceiling; senior underwriter review or debt reduction required.';
    }
  }

  checks.push({
    id: 'dti_capacity',
    label: 'Debt-to-Income (DTI) Ratio',
    status: dtiStatus,
    observedValue:
      dti !== null ? `${dti}% (${metrics.dtiAssessment})` : 'Pending',
    guideline: '<= 30% Preferred · <= 43% Standard · > 50% Exception',
    note: dtiNote,
  });

  // 3. Loan-to-Value (LTV) & Collateral Margin
  const ltv = metrics.ltvRatioPercent;
  const maxLtv = loanTypeRule?.maxLtvPercent ?? 115;
  let ltvStatus: UnderwritingPolicyCheck['status'] = 'warning';
  let ltvNote =
    'Vehicle price/valuation is needed to calculate Loan-to-Value ratio.';
  if (ltv !== null) {
    if (ltv <= guide.ltvGuidelines.preferredMaxPercent) {
      ltvStatus = 'pass';
      ltvNote = 'Preferred LTV (<= 80%) with strong equity cushion and rate discount.';
    } else if (ltv <= guide.ltvGuidelines.highLtvThresholdPercent) {
      ltvStatus = 'pass';
      ltvNote = `Within standard LTV range (program cap ${maxLtv}% for ${
        loanTypeRule?.name ?? 'auto loan'
      }).`;
    } else if (ltv <= maxLtv) {
      ltvStatus = 'warning';
      ltvNote = `High LTV (> 105%), though within the ${maxLtv}% program ceiling; GAP coverage recommended.`;
    } else {
      ltvStatus = 'fail';
      ltvNote = `LTV of ${ltv}% exceeds the ${maxLtv}% maximum for ${
        loanTypeRule?.name ?? 'this loan type'
      }; additional down payment required.`;
    }
  }

  checks.push({
    id: 'ltv_collateral',
    label: 'Loan-to-Value (LTV) & Equity',
    status: ltvStatus,
    observedValue: ltv !== null ? `${ltv}%` : 'Pending vehicle price',
    guideline: `<= ${guide.ltvGuidelines.preferredMaxPercent}% Preferred · Max ${maxLtv}%`,
    note: ltvNote,
  });

  // 4. Vehicle Collateral Eligibility
  const vehicleYear = loan.vehicleYear;
  const vehicleMileage = loan.vehicleMileage;
  const vehicleAge =
    vehicleYear !== null ? Math.max(0, currentYear - vehicleYear) : null;
  const maxAge = loanTypeRule?.maxVehicleAgeYears ?? 10;
  const maxMileage = loanTypeRule?.maxMileage ?? 120000;

  let vehicleStatus: UnderwritingPolicyCheck['status'] = 'pass';
  let vehicleNote = 'Vehicle year, make/model, and mileage meet collateral guidelines.';
  if (!loan.vehicleMake || !loan.vehicleModel || vehicleYear === null) {
    vehicleStatus = 'warning';
    vehicleNote = 'Vehicle year, make, and model are required to complete collateral check.';
  } else if (
    (vehicleAge !== null && vehicleAge > maxAge + 1) ||
    (vehicleMileage !== null && vehicleMileage > maxMileage)
  ) {
    vehicleStatus = 'fail';
    vehicleNote = `Vehicle exceeds ${
      loanTypeRule?.name ?? 'program'
    } collateral limits (max ${maxAge} yrs old, ${maxMileage.toLocaleString()} mi).`;
  } else if (app.vehicleVerification?.titleBrandStatus === 'Branded / Salvage / Rebuilt Risk') {
    vehicleStatus = 'fail';
    vehicleNote =
      'Vehicle & Collateral Verification identified a salvage, rebuilt, or branded title risk; collateral is ineligible without clean unbranded title documentation.';
  } else if (vehicleMileage === null && loan.loanPurpose !== 'New Vehicle Purchase') {
    vehicleStatus = 'warning';
    vehicleNote =
      'Odometer mileage is unrecorded; confirm mileage stays under program limit.';
  }

  const vehicleDesc =
    [vehicleYear, loan.vehicleMake, loan.vehicleModel].filter(Boolean).join(' ') ||
    'Not specified';
  checks.push({
    id: 'vehicle_eligibility',
    label: 'Vehicle Collateral Eligibility',
    status: vehicleStatus,
    observedValue:
      vehicleMileage !== null
        ? `${vehicleDesc} · ${vehicleMileage.toLocaleString()} mi`
        : vehicleDesc,
    guideline: `Max ${maxAge} yrs · Max ${maxMileage.toLocaleString()} mi`,
    note: vehicleNote,
  });

  // 5. Employment & Income Stability
  const empStatus = employment.employmentStatus.trim();
  const isRetired = empStatus.toLowerCase().includes('retired');
  const isUnemployed = empStatus.toLowerCase().includes('unemployed');
  const years = employment.yearsAtEmployer;
  const annualIncome = income.annualGrossIncome;

  let empCheckStatus: UnderwritingPolicyCheck['status'] = 'pass';
  let empNote = 'Verified employment tenure and gross annual income support repayment.';
  if (!empStatus || !annualIncome || annualIncome <= 0) {
    empCheckStatus = 'warning';
    empNote = 'Employment status and annual gross income are required for capacity review.';
  } else if (isUnemployed) {
    empCheckStatus = 'fail';
    empNote = 'Applicant status is Unemployed; verifiable recurring income or co-borrower needed.';
  } else if (!isRetired && (years === null || years < 1)) {
    empCheckStatus = 'warning';
    empNote =
      years === null
        ? 'Tenure at current employer not yet confirmed.'
        : `Short employment tenure (${years} yr); underwriter may request prior employer history.`;
  } else if (
    amount !== null &&
    annualIncome > 0 &&
    amount / annualIncome > 1.0
  ) {
    empCheckStatus = 'warning';
    empNote = 'Requested loan exceeds 100% of annual gross income; verify affordability.';
  }

  checks.push({
    id: 'employment_stability',
    label: 'Employment & Income Stability',
    status: empCheckStatus,
    observedValue: empStatus
      ? `${empStatus}${years !== null ? ` (${years} yr)` : ''} · ${formatMoney(
          annualIncome
        )}/yr`
      : 'Pending',
    guideline: 'Active income >= $24k/yr · >= 1 yr tenure preferred',
    note: empNote,
  });

  // 6. Document Verification Completeness
  const reqDocs = Object.values(documents).filter((d) => d.required);
  const verifiedReq = reqDocs.filter((d) => d.status === 'verified').length;
  const needsReviewDocs = reqDocs.filter((d) => d.status === 'needs_review');
  const insuranceVerified = documents.auto_insurance.status === 'verified';

  let docCheckStatus: UnderwritingPolicyCheck['status'] = 'pass';
  let docNote = insuranceVerified
    ? 'All required ID, income, purchase, and insurance binder documents are verified.'
    : 'All 3 required documents verified. Auto Insurance Binder required prior to final funding.';
  if (needsReviewDocs.length > 0) {
    docCheckStatus = 'fail';
    docNote = `Document exception on: ${needsReviewDocs
      .map((d) => d.label)
      .join(', ')}. Re-upload required.`;
  } else if (verifiedReq < reqDocs.length) {
    docCheckStatus = 'warning';
    docNote = `${verifiedReq}/${reqDocs.length} required documents verified; remaining required documents must verify before unconditional approval.`;
  }

  checks.push({
    id: 'document_verification',
    label: 'Document Verification Package',
    status: docCheckStatus,
    observedValue: `${verifiedReq}/${reqDocs.length} Required${
      insuranceVerified ? ' + Insurance' : ''
    }`,
    guideline: '3/3 Required verified · Insurance prior to funding',
    note: docNote,
  });

  return checks;
}

function buildWorkflowStages(
  activeIndex: number,
  options: {
    intakeSummary: string;
    policySummary: string;
    auditSummary: string;
    decisionSummary: string;
    hasPolicyFlags: boolean;
    decisionFlagged?: boolean;
  }
): UnderwritingWorkflowStage[] {
  const stageStatus = (
    idx: number,
    flagged: boolean
  ): UnderwritingWorkflowStage['status'] => {
    if (idx < activeIndex) return flagged ? 'flagged' : 'completed';
    if (idx === activeIndex) return 'in_progress';
    return 'pending';
  };

  return [
    {
      stage: 'intake_validation',
      label: '01. File Completeness & Doc Audit',
      status: stageStatus(0, false),
      summary: options.intakeSummary,
    },
    {
      stage: 'policy_risk_check',
      label: '02. Guideline & Ratio Evaluation',
      status: stageStatus(1, options.hasPolicyFlags),
      summary: options.policySummary,
    },
    {
      stage: 'collateral_income_audit',
      label: '03. Collateral & Income Synthesis',
      status: stageStatus(2, false),
      summary: options.auditSummary,
    },
    {
      stage: 'credit_decision',
      label: '04. Underwriting Decision & Stips',
      status:
        activeIndex >= 4
          ? options.decisionFlagged
            ? 'flagged'
            : 'completed'
          : stageStatus(3, false),
      summary: options.decisionSummary,
    },
  ];
}

function decisionLabelForStatus(status: UnderwritingStatus): string {
  switch (status) {
    case 'approved':
      return 'Approved';
    case 'approved_with_conditions':
      return 'Conditional Approval';
    case 'manual_review':
      return 'Referred for Manual Review';
    case 'declined':
      return 'Declined — Policy Exception';
    case 'in_review':
      return 'Underwriting in Progress';
    default:
      return 'Not Yet Evaluated';
  }
}

export async function runUnderwritingWorkflow(
  appId: string,
  triggeredBy: 'submission' | 'agent_tool' | 'manual_request',
  options: { emitChatFollowUp?: boolean } = {}
): Promise<UnderwritingReport> {
  const initialApp = getApplication(appId);
  if (!initialApp) {
    throw new Error('Loan application session not found.');
  }

  const reportId = crypto.randomUUID();
  const reportStart = performance.now();

  const emitProgress = (report: UnderwritingReport) => {
    const latest = getApplication(appId);
    if (!latest) return;
    latest.underwriting = report;
    saveApplication(latest, { persist: false, emitSync: true });
    emitEvent(appId, { type: 'underwriting_sync', underwriting: report });
  };

  // Stage 1: Intake & Document Package Check
  const reqDocsVerified = initialApp.metrics.requiredDocsVerifiedCount;
  const reqDocsTotal = initialApp.metrics.requiredDocsTotalCount;
  const intakeSummary = `${initialApp.metrics.completionPercent}% application data complete · ${reqDocsVerified}/${reqDocsTotal} required documents verified.`;

  const stage1Report: UnderwritingReport = {
    id: reportId,
    status: 'in_review',
    decisionLabel: 'Underwriting in Progress',
    evaluatedAt: new Date().toISOString(),
    triggeredBy,
    riskTier: 'Standard',
    recommendedApr: initialApp.metrics.estimatedApr,
    recommendedMaxAmount: initialApp.loan.requestedAmount,
    recommendedTermMonths: initialApp.loan.termMonths,
    estimatedMonthlyPayment: initialApp.metrics.estimatedMonthlyPayment,
    executiveSummary:
      'Underwriting Agent is auditing borrower profile, verified documents, and collateral guidelines...',
    strengths: [],
    riskFlags: [],
    stipulations: [],
    policyChecks: [],
    workflowStages: buildWorkflowStages(0, {
      intakeSummary,
      policySummary: 'Pending ratio and guideline audit...',
      auditSummary: 'Pending AI credit memo synthesis...',
      decisionSummary: 'Awaiting final underwriting determination...',
      hasPolicyFlags: false,
    }),
  };
  emitProgress(stage1Report);

  // Stage 2: Deterministic Policy & Guideline Audit
  const currentApp = getApplication(appId) ?? initialApp;
  const policyChecks = evaluateUnderwritingPolicyChecks(currentApp);
  const passCount = policyChecks.filter((c) => c.status === 'pass').length;
  const warnCount = policyChecks.filter((c) => c.status === 'warning').length;
  const failCount = policyChecks.filter((c) => c.status === 'fail').length;
  const policySummary = `${passCount} passed · ${warnCount} attention · ${failCount} exception${
    failCount === 1 ? '' : 's'
  }.`;

  const stage2Report: UnderwritingReport = {
    ...stage1Report,
    policyChecks,
    workflowStages: buildWorkflowStages(2, {
      intakeSummary,
      policySummary,
      auditSummary: 'Synthesizing income, DTI/LTV ratios, and verified document evidence...',
      decisionSummary: 'Generating structured credit decision & funding conditions...',
      hasPolicyFlags: failCount > 0 || warnCount > 0,
    }),
  };
  emitProgress(stage2Report);

  // Stage 3 & 4: Gemini Senior Auto Loan Underwriter Agent Synthesis
  const guide = getBorrowingGuide();
  const docEvidence = Object.values(currentApp.documents).map((d) => ({
    docType: d.docType,
    label: d.label,
    required: d.required,
    status: d.status,
    extractedSummary: d.extractedSummary ?? null,
    verificationNote: d.verificationNote ?? null,
  }));

  const matchingLoanType = guide.loanTypes.find(
    (lt) =>
      lt.name.toLowerCase() ===
      (currentApp.loan.loanPurpose || '').toLowerCase()
  );

  const underwritingPrompt = `You are the Underwriting & Credit Decisioning Agent (Underwriting module) for Vehicle Financing Personal Agent.
Evaluate this auto loan file strictly against the deterministic policy checks and program guidelines from data/borrowing-guide.json.

Application Snapshot (${currentApp.referenceCode}):
- Application Status: ${currentApp.status} (Completion: ${currentApp.metrics.completionPercent}%)
- Personal: ${JSON.stringify({
    fullName: currentApp.personal.fullName,
    citizenshipStatus: currentApp.personal.citizenshipStatus,
    cityStateZip: currentApp.personal.cityStateZip,
  })}
- Employment: ${JSON.stringify(currentApp.employment)}
- Income & Liabilities: ${JSON.stringify(currentApp.income)}
- Auto Loan & Vehicle: ${JSON.stringify(currentApp.loan)}
- Calculated Financial Ratios: ${JSON.stringify({
    dtiRatioPercent: currentApp.metrics.dtiRatioPercent,
    dtiAssessment: currentApp.metrics.dtiAssessment,
    ltvRatioPercent: currentApp.metrics.ltvRatioPercent,
    estimatedApr: currentApp.metrics.estimatedApr,
    estimatedMonthlyPayment: currentApp.metrics.estimatedMonthlyPayment,
  })}
- Document Verification Evidence: ${JSON.stringify(docEvidence)}
- Vehicle & Collateral Verification Summary: ${
    currentApp.vehicleVerification
      ? JSON.stringify({
          status: currentApp.vehicleVerification.statusLabel,
          vinValidated: currentApp.vehicleVerification.vinValidated,
          titleBrandStatus: currentApp.vehicleVerification.titleBrandStatus,
          valuation: currentApp.vehicleVerification.valuation,
          conditions: currentApp.vehicleVerification.conditions,
        })
      : 'Not yet executed'
  }
- Deterministic Policy Audit Results: ${JSON.stringify(policyChecks)}
- Program Limits & Guidelines Reference: ${JSON.stringify({
    loanLimits: guide.loanLimits,
    dtiGuidelines: guide.dtiGuidelines,
    ltvGuidelines: guide.ltvGuidelines,
    loanTypes: matchingLoanType ? [matchingLoanType] : guide.loanTypes,
  })}

Underwriting Decision Rules (MUST OBEY):
1. "approved": Allowed ONLY when all 6 policy checks are "pass" (except optional auto_insurance may be noted as standard closing item, or if all 3 required docs are verified and ratios are within standard guidelines with zero warnings/fails).
2. "approved_with_conditions": Use when core affordability and vehicle eligibility are sound, or when minor recoverable items exist (e.g., optional Auto Insurance Binder not yet uploaded, DTI 43-50%, LTV 105%-maxLtv, short tenure, or remaining pre-submission docs/fields pending). List concrete stipulations.
3. "manual_review": Use when any policy check is "fail" (recoverable via senior underwriter exception, down payment increase, or document re-upload) or when critical financial data is incomplete/conflicting.
4. "declined": Use ONLY when severe hard policy failures cannot be cured under standard guidelines (e.g., DTI > 55%, unemployed with $0 verifiable income, loan request far above $150,000, or severe collateral age/mileage violation).
5. Never fabricate numbers, credit scores, or document claims not present in the snapshot. Keep executiveSummary to 2–3 crisp, factual sentences.`;

  try {
    const ai = getGeminiClient();
    const response = await generateContentWithRetry(
      ai,
      {
        contents: [{ role: 'user', parts: [{ text: underwritingPrompt }] }],
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
          responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            decision: {
              type: Type.STRING,
              description:
                'Strictly one of: approved, approved_with_conditions, manual_review, declined.',
            },
            riskTier: {
              type: Type.STRING,
              description: 'Strictly one of: Prime, Near-Prime, Standard, High-Risk.',
            },
            recommendedApr: {
              type: Type.NUMBER,
              nullable: true,
              description: 'Recommended indicative APR percent (4.99 to 16.99).',
            },
            recommendedMaxAmount: {
              type: Type.NUMBER,
              nullable: true,
              description: 'Recommended maximum approved loan amount in USD.',
            },
            recommendedTermMonths: {
              type: Type.INTEGER,
              nullable: true,
              description: 'Recommended term in months (36, 48, 60, 72, or 84).',
            },
            executiveSummary: {
              type: Type.STRING,
              description:
                '2-3 sentence credit underwriting summary grounded strictly in observed ratios and documents.',
            },
            strengths: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: '2-4 concise underwriting strengths.',
            },
            riskFlags: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: '0-4 factual risk flags or policy exceptions.',
            },
            stipulations: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: '0-4 concrete funding conditions or stipulations.',
            },
          },
          required: [
            'decision',
            'riskTier',
            'executiveSummary',
            'strengths',
            'riskFlags',
            'stipulations',
          ],
        },
        },
      },
      { model: FAST_MODEL }
    );

    const latencyMs = Math.round(performance.now() - reportStart);
    const usage = response.usageMetadata;
    const promptTokens = usage?.promptTokenCount ?? 0;
    const outputTokens =
      (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0);
    const totalTokens = usage?.totalTokenCount ?? promptTokens + outputTokens;

    recordTurnEvaluation({
      applicationId: currentApp.id,
      referenceCode: currentApp.referenceCode,
      operation: 'underwriting_review',
      responseTimeMs: latencyMs,
      promptTokens,
      outputTokens,
      totalTokens,
      toolCallsAttempted: 0,
      toolCallsSucceeded: 0,
      toolNames: ['underwriting_agent'],
      fieldsExtracted: 0,
      hallucinationDetected: false,
    });

    const rawJson = (response.text ?? '{}')
      .trim()
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```$/i, '')
      .trim();

    let parsed: {
      decision?: string;
      riskTier?: string;
      recommendedApr?: number | null;
      recommendedMaxAmount?: number | null;
      recommendedTermMonths?: number | null;
      executiveSummary?: string;
      strengths?: string[];
      riskFlags?: string[];
      stipulations?: string[];
    } = {};

    try {
      parsed = JSON.parse(rawJson) as typeof parsed;
    } catch {
      parsed = {};
    }

    // Apply deterministic guardrails on decision outcome
    let status: UnderwritingStatus =
      parsed.decision === 'approved' ||
      parsed.decision === 'approved_with_conditions' ||
      parsed.decision === 'manual_review' ||
      parsed.decision === 'declined'
        ? parsed.decision
        : failCount > 0
        ? 'manual_review'
        : warnCount > 0
        ? 'approved_with_conditions'
        : 'approved';

    const docCheck = policyChecks.find((c) => c.id === 'document_verification');
    const insuranceMissing =
      currentApp.documents.auto_insurance.status !== 'verified';

    if (failCount > 0 && (status === 'approved' || status === 'approved_with_conditions')) {
      status = 'manual_review';
    } else if (
      (warnCount > 0 || docCheck?.status !== 'pass' || insuranceMissing) &&
      status === 'approved'
    ) {
      status = 'approved_with_conditions';
    }

    const allowedTiers = ['Prime', 'Near-Prime', 'Standard', 'High-Risk'] as const;
    const riskTier = allowedTiers.includes(
      parsed.riskTier as (typeof allowedTiers)[number]
    )
      ? (parsed.riskTier as UnderwritingReport['riskTier'])
      : currentApp.metrics.dtiRatioPercent !== null &&
        currentApp.metrics.dtiRatioPercent <= 30 &&
        failCount === 0
      ? 'Prime'
      : failCount > 0
      ? 'High-Risk'
      : 'Standard';

    const recTerm =
      typeof parsed.recommendedTermMonths === 'number' &&
      [36, 48, 60, 72, 84].includes(Math.round(parsed.recommendedTermMonths))
        ? Math.round(parsed.recommendedTermMonths)
        : currentApp.loan.termMonths;

    const recAmount =
      typeof parsed.recommendedMaxAmount === 'number' &&
      Number.isFinite(parsed.recommendedMaxAmount) &&
      parsed.recommendedMaxAmount > 0
        ? Math.round(parsed.recommendedMaxAmount)
        : currentApp.loan.requestedAmount;

    const baseCalc = calculateLoanEstimate(
      currentApp.loan.requestedAmount ?? recAmount,
      recTerm,
      currentApp.metrics.dtiRatioPercent,
      currentApp.loan.loanPurpose || 'New Vehicle Purchase',
      currentApp.metrics.ltvRatioPercent
    );

    const recApr =
      typeof parsed.recommendedApr === 'number' &&
      Number.isFinite(parsed.recommendedApr) &&
      parsed.recommendedApr >= 4.99 &&
      parsed.recommendedApr <= 18
        ? Number(parsed.recommendedApr.toFixed(2))
        : baseCalc.estimatedApr;

    let monthlyPayment = baseCalc.estimatedMonthlyPayment;
    if (
      recApr !== null &&
      (currentApp.loan.requestedAmount ?? recAmount) !== null &&
      recTerm !== null &&
      recTerm > 0
    ) {
      const principal = currentApp.loan.requestedAmount ?? recAmount ?? 0;
      if (principal > 0) {
        const r = recApr / 100 / 12;
        const factor = Math.pow(1 + r, recTerm);
        monthlyPayment = Number(((principal * (r * factor)) / (factor - 1)).toFixed(2));
      }
    }

    const stipulations = Array.isArray(parsed.stipulations)
      ? parsed.stipulations.filter((s) => typeof s === 'string' && s.trim())
      : [];

    if (
      insuranceMissing &&
      !stipulations.some((s) => s.toLowerCase().includes('insurance'))
    ) {
      stipulations.push(
        'Provide an Auto Insurance Binder showing comprehensive & collision coverage prior to loan funding.'
      );
    }

    const finalReport: UnderwritingReport = {
      id: reportId,
      status,
      decisionLabel: decisionLabelForStatus(status),
      evaluatedAt: new Date().toISOString(),
      triggeredBy,
      riskTier,
      recommendedApr: recApr,
      recommendedMaxAmount: recAmount,
      recommendedTermMonths: recTerm,
      estimatedMonthlyPayment: monthlyPayment,
      executiveSummary:
        parsed.executiveSummary?.trim() ||
        `Underwriting evaluation completed with ${passCount} passed checks and ${warnCount + failCount} items noted.`,
      strengths: Array.isArray(parsed.strengths)
        ? parsed.strengths.filter((s) => typeof s === 'string' && s.trim())
        : [],
      riskFlags: Array.isArray(parsed.riskFlags)
        ? parsed.riskFlags.filter((s) => typeof s === 'string' && s.trim())
        : [],
      stipulations,
      policyChecks,
      workflowStages: buildWorkflowStages(4, {
        intakeSummary,
        policySummary,
        auditSummary: `Risk Tier: ${riskTier} · Est. APR ${
          recApr !== null ? `${recApr}%` : 'Pending'
        }`,
        decisionSummary: `${decisionLabelForStatus(status)}${
          stipulations.length > 0
            ? ` (${stipulations.length} condition${
                stipulations.length === 1 ? '' : 's'
              })`
            : ''
        }`,
        hasPolicyFlags: failCount > 0 || warnCount > 0,
        decisionFlagged: status === 'manual_review' || status === 'declined',
      }),
    };

    const latestApp = getApplication(appId) ?? currentApp;
    latestApp.underwriting = finalReport;

    if (options.emitChatFollowUp !== false) {
      const stipNote =
        finalReport.stipulations.length > 0
          ? ` Conditions: ${finalReport.stipulations[0]}`
          : '';
      const followUpMessage: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'assistant',
        text: `Underwriting Agent completed review for ${latestApp.referenceCode}: ${finalReport.decisionLabel} (${finalReport.riskTier} tier). ${finalReport.executiveSummary}${stipNote}`,
        timestamp: new Date().toISOString(),
      };
      latestApp.messages.push(followUpMessage);
      saveApplication(latestApp);
      emitEvent(appId, { type: 'chat_message', message: followUpMessage });
    } else {
      saveApplication(latestApp);
    }

    emitEvent(appId, { type: 'underwriting_sync', underwriting: finalReport });
    return finalReport;
  } catch (err) {
    console.warn('Underwriting synthesis fallback triggered:', err);
    const parsedErr =
      err instanceof GeminiUpstreamError
        ? { friendlyMessage: err.message, retryable: err.retryable }
        : parseGeminiError(err);

    if (!parsedErr.retryable) {
      throw err;
    }

    const docCheck = policyChecks.find((c) => c.id === 'document_verification');
    const insuranceMissing =
      currentApp.documents.auto_insurance.status !== 'verified';

    let fallbackStatus: UnderwritingStatus = 'approved';
    if (failCount > 0) {
      fallbackStatus = 'manual_review';
    } else if (warnCount > 0 || docCheck?.status !== 'pass' || insuranceMissing) {
      fallbackStatus = 'approved_with_conditions';
    }

    const fallbackTier: UnderwritingReport['riskTier'] =
      failCount > 0
        ? 'High-Risk'
        : currentApp.metrics.dtiRatioPercent !== null &&
          currentApp.metrics.dtiRatioPercent <= 30 &&
          warnCount === 0
        ? 'Prime'
        : 'Standard';

    const fallbackStips = policyChecks
      .filter((c) => c.status !== 'pass')
      .map((c) => `${c.label}: ${c.note}`);
    if (
      insuranceMissing &&
      !fallbackStips.some((s) => s.toLowerCase().includes('insurance'))
    ) {
      fallbackStips.push(
        'Provide an Auto Insurance Binder showing comprehensive & collision coverage prior to loan funding.'
      );
    }

    const fallbackReport: UnderwritingReport = {
      ...stage2Report,
      status: fallbackStatus,
      decisionLabel: decisionLabelForStatus(fallbackStatus),
      evaluatedAt: new Date().toISOString(),
      riskTier: fallbackTier,
      recommendedApr: currentApp.metrics.estimatedApr,
      recommendedMaxAmount: currentApp.loan.requestedAmount,
      recommendedTermMonths: currentApp.loan.termMonths,
      estimatedMonthlyPayment: currentApp.metrics.estimatedMonthlyPayment,
      executiveSummary: `Deterministic underwriting policy evaluation completed (${passCount} passed, ${warnCount} attention, ${failCount} exceptions) under ${fallbackTier} tier.`,
      strengths: policyChecks
        .filter((c) => c.status === 'pass')
        .map((c) => `${c.label}: ${c.observedValue}`),
      riskFlags: policyChecks
        .filter((c) => c.status === 'fail')
        .map((c) => `${c.label}: ${c.note}`),
      stipulations: fallbackStips,
      workflowStages: buildWorkflowStages(4, {
        intakeSummary,
        policySummary,
        auditSummary: `Risk Tier: ${fallbackTier} · Est. APR ${
          currentApp.metrics.estimatedApr !== null
            ? `${currentApp.metrics.estimatedApr}%`
            : 'Pending'
        }`,
        decisionSummary: decisionLabelForStatus(fallbackStatus),
        hasPolicyFlags: failCount > 0 || warnCount > 0,
        decisionFlagged: fallbackStatus === 'manual_review',
      }),
    };

    recordTurnEvaluation({
      applicationId: currentApp.id,
      referenceCode: currentApp.referenceCode,
      operation: 'underwriting_review',
      responseTimeMs: Math.round(performance.now() - reportStart),
      promptTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      toolCallsAttempted: 0,
      toolCallsSucceeded: 0,
      toolNames: ['underwriting_agent_deterministic'],
      fieldsExtracted: 0,
      hallucinationDetected: false,
    });

    const latestApp = getApplication(appId) ?? currentApp;
    latestApp.underwriting = fallbackReport;
    if (options.emitChatFollowUp !== false) {
      const followUpMessage: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'assistant',
        text: `Underwriting Agent completed review for ${latestApp.referenceCode}: ${fallbackReport.decisionLabel} (${fallbackReport.riskTier} tier). ${fallbackReport.executiveSummary}`,
        timestamp: new Date().toISOString(),
      };
      latestApp.messages.push(followUpMessage);
      saveApplication(latestApp);
      emitEvent(appId, { type: 'chat_message', message: followUpMessage });
    } else {
      saveApplication(latestApp);
    }

    emitEvent(appId, {
      type: 'underwriting_sync',
      underwriting: fallbackReport,
    });
    return fallbackReport;
  }
}
