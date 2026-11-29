import crypto from 'node:crypto';
import { ThinkingLevel, Type } from '@google/genai';
import type {
  ChatMessage,
  CreditApprovalReport,
  CreditApprovalStatus,
  CreditApprovalWorkflowStage,
  LoanApplication,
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
import { runUnderwritingWorkflow } from './underwriting.ts';

function buildApprovalStages(
  activeIndex: number,
  options: {
    authoritySummary: string;
    uwSummary: string;
    pricingSummary: string;
    decisionSummary: string;
    uwFlagged: boolean;
    decisionFlagged?: boolean;
  }
): CreditApprovalWorkflowStage[] {
  const stageStatus = (
    idx: number,
    flagged: boolean
  ): CreditApprovalWorkflowStage['status'] => {
    if (idx < activeIndex) return flagged ? 'flagged' : 'completed';
    if (idx === activeIndex) return 'in_progress';
    return 'pending';
  };

  return [
    {
      stage: 'authority_verification',
      label: '01. Credit Authority & Policy Envelope',
      status: stageStatus(0, false),
      summary: options.authoritySummary,
    },
    {
      stage: 'underwriting_handoff',
      label: '02. Underwriting Handoff & Risk Tier Review',
      status: stageStatus(1, options.uwFlagged),
      summary: options.uwSummary,
    },
    {
      stage: 'pricing_terms_lock',
      label: '03. Approved Pricing & Rate-Lock Structure',
      status: stageStatus(2, false),
      summary: options.pricingSummary,
    },
    {
      stage: 'approval_issuance',
      label: '04. Credit Approval Determination',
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

function decisionLabelForCreditStatus(status: CreditApprovalStatus): string {
  switch (status) {
    case 'final_approved':
      return 'Final Credit Approval';
    case 'approved_subject_to_conditions':
      return 'Approved Subject to Conditions';
    case 'deferred':
      return 'Deferred — Senior Credit Officer Review';
    case 'declined':
      return 'Credit Approval Declined';
    case 'in_review':
      return 'Credit Approval in Progress';
    default:
      return 'Not Yet Reviewed';
  }
}

function computeExpirationIso(daysAhead = 30): string {
  const date = new Date();
  date.setDate(date.getDate() + daysAhead);
  return date.toISOString();
}

export async function runCreditApprovalWorkflow(
  appId: string,
  triggeredBy:
    | 'underwriting_handoff'
    | 'submission'
    | 'agent_tool'
    | 'manual_request',
  options: { emitChatFollowUp?: boolean } = {}
): Promise<CreditApprovalReport> {
  let app = getApplication(appId);
  if (!app) {
    throw new Error('Loan application session not found.');
  }

  // Ensure Underwriting Agent has run before Credit Approval evaluates the file
  if (!app.underwriting || app.underwriting.status === 'in_review') {
    await runUnderwritingWorkflow(appId, 'submission', {
      emitChatFollowUp: false,
    });
    app = getApplication(appId) ?? app;
  }

  const reportId = crypto.randomUUID();
  const startMs = performance.now();
  const underwriting = app.underwriting!;
  const guide = getBorrowingGuide();
  const requestedAmount =
    app.loan.requestedAmount ?? underwriting.recommendedMaxAmount ?? null;
  const approvedTerm =
    underwriting.recommendedTermMonths ?? app.loan.termMonths ?? null;

  const emitProgress = (report: CreditApprovalReport) => {
    const latest = getApplication(appId);
    if (!latest) return;
    latest.creditApproval = report;
    saveApplication(latest, { persist: false, emitSync: true });
    emitEvent(appId, { type: 'credit_approval_sync', creditApproval: report });
  };

  // Stage 1: Credit Authority & Policy Envelope
  const withinAutoAuthority =
    requestedAmount !== null &&
    requestedAmount <= guide.loanLimits.maxAmount &&
    underwriting.status !== 'manual_review' &&
    underwriting.status !== 'declined';

  const authorityLevel: CreditApprovalReport['authorityLevel'] =
    underwriting.status === 'declined' || app.compliance?.status === 'hold'
      ? 'Compliance Hold'
      : withinAutoAuthority
      ? 'Automated Delegated Authority'
      : 'Senior Credit Officer';

  const authoritySummary = `Authority: ${authorityLevel} · Program cap $${guide.loanLimits.maxAmount.toLocaleString()}.`;
  const uwSummary = `UW Decision: ${underwriting.decisionLabel} (${underwriting.riskTier} tier).`;
  const uwFlagged =
    underwriting.status === 'manual_review' || underwriting.status === 'declined';

  const stage1: CreditApprovalReport = {
    id: reportId,
    status: 'in_review',
    decisionLabel: 'Credit Approval in Progress',
    evaluatedAt: new Date().toISOString(),
    triggeredBy,
    authorityLevel,
    approvedAmount: underwriting.recommendedMaxAmount ?? requestedAmount,
    approvedApr: underwriting.recommendedApr ?? app.metrics.estimatedApr,
    approvedTermMonths: approvedTerm,
    estimatedMonthlyPayment:
      underwriting.estimatedMonthlyPayment ??
      app.metrics.estimatedMonthlyPayment,
    approvalExpirationDate: computeExpirationIso(30),
    decisionRationale:
      'Credit Approval Agent is reviewing underwriting determination, credit authority limits, and rate-lock terms...',
    creditConditions: [],
    workflowStages: buildApprovalStages(1, {
      authoritySummary,
      uwSummary,
      pricingSummary: 'Calculating final approved credit terms and payment schedule...',
      decisionSummary: 'Awaiting credit approval sign-off...',
      uwFlagged,
    }),
  };
  emitProgress(stage1);

  const latestApp = getApplication(appId) ?? app;
  const currentUw = latestApp.underwriting ?? underwriting;

  const creditPrompt = `You are the Underwriting & Credit Decisioning Agent (Credit Approval module) for Vehicle Financing Personal Agent.
Review the Underwriting Agent report, any existing Conditions & Compliance report, and the borrower application to issue a formal Credit Approval determination.

Application Reference: ${latestApp.referenceCode} (${latestApp.status})
Authority Level: ${authorityLevel}
Loan Request: ${JSON.stringify(latestApp.loan)}
Financial Metrics: ${JSON.stringify(latestApp.metrics)}
Underwriting Report: ${JSON.stringify({
    status: currentUw.status,
    decisionLabel: currentUw.decisionLabel,
    riskTier: currentUw.riskTier,
    recommendedApr: currentUw.recommendedApr,
    recommendedMaxAmount: currentUw.recommendedMaxAmount,
    recommendedTermMonths: currentUw.recommendedTermMonths,
    stipulations: currentUw.stipulations,
    riskFlags: currentUw.riskFlags,
    policyChecks: currentUw.policyChecks,
  })}
Existing Compliance Status: ${
    latestApp.compliance
      ? JSON.stringify({
          status: latestApp.compliance.status,
          statusLabel: latestApp.compliance.statusLabel,
          openConditions: latestApp.compliance.openConditions,
        })
      : 'Pending Compliance Agent run'
  }

Credit Approval Rules:
1. "final_approved": Allowed ONLY when underwriting is "approved" AND compliance has no open conditions or hold.
2. "approved_subject_to_conditions": Use when underwriting is "approved_with_conditions" or "approved" with open closing/compliance conditions (e.g., auto insurance binder, title/lien filing, appraisal clearance, KYC/AML clearance).
3. "deferred": Use when underwriting is "manual_review" or compliance is on "hold".
4. "declined": Use when underwriting is "declined".
5. Provide a concise 2-3 sentence decisionRationale grounded strictly in the observed numbers and underwriting findings, plus 0-4 actionable creditConditions.`;

  try {
    const ai = getGeminiClient();
    const response = await generateContentWithRetry(
      ai,
      {
        contents: [{ role: 'user', parts: [{ text: creditPrompt }] }],
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              decision: {
                type: Type.STRING,
                description:
                  'Strictly one of: final_approved, approved_subject_to_conditions, deferred, declined.',
              },
              approvedAmount: {
                type: Type.NUMBER,
                nullable: true,
                description: 'Approved financed loan amount in USD.',
              },
              approvedApr: {
                type: Type.NUMBER,
                nullable: true,
                description: 'Approved APR percentage.',
              },
              approvedTermMonths: {
                type: Type.INTEGER,
                nullable: true,
                description: 'Approved repayment term in months.',
              },
              decisionRationale: {
                type: Type.STRING,
                description: '2-3 crisp sentences explaining credit approval decision.',
              },
              creditConditions: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '0-4 conditions required prior to loan funding.',
              },
            },
            required: ['decision', 'decisionRationale', 'creditConditions'],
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
      operation: 'credit_approval',
      responseTimeMs: latencyMs,
      promptTokens,
      outputTokens,
      totalTokens,
      toolCallsAttempted: 0,
      toolCallsSucceeded: 0,
      toolNames: ['credit_approval_agent'],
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
      approvedAmount?: number | null;
      approvedApr?: number | null;
      approvedTermMonths?: number | null;
      decisionRationale?: string;
      creditConditions?: string[];
    } = {};

    try {
      parsed = JSON.parse(rawJson) as typeof parsed;
    } catch {
      parsed = {};
    }

    // Deterministic credit authority guardrails
    let status: CreditApprovalStatus =
      parsed.decision === 'final_approved' ||
      parsed.decision === 'approved_subject_to_conditions' ||
      parsed.decision === 'deferred' ||
      parsed.decision === 'declined'
        ? parsed.decision
        : 'approved_subject_to_conditions';

    if (currentUw.status === 'declined') {
      status = 'declined';
    } else if (
      currentUw.status === 'manual_review' ||
      latestApp.compliance?.status === 'hold'
    ) {
      status = 'deferred';
    } else if (
      status === 'final_approved' &&
      (currentUw.status === 'approved_with_conditions' ||
        currentUw.stipulations.length > 0 ||
        latestApp.compliance?.status !== 'cleared')
    ) {
      status = 'approved_subject_to_conditions';
    }

    const finalAmount =
      status === 'declined'
        ? null
        : typeof parsed.approvedAmount === 'number' &&
          Number.isFinite(parsed.approvedAmount) &&
          parsed.approvedAmount > 0
        ? Math.round(parsed.approvedAmount)
        : currentUw.recommendedMaxAmount ?? latestApp.loan.requestedAmount;

    const finalTerm =
      status === 'declined'
        ? null
        : typeof parsed.approvedTermMonths === 'number' &&
          [36, 48, 60, 72, 84].includes(Math.round(parsed.approvedTermMonths))
        ? Math.round(parsed.approvedTermMonths)
        : currentUw.recommendedTermMonths ?? latestApp.loan.termMonths;

    const fallbackCalc = calculateLoanEstimate(
      finalAmount,
      finalTerm,
      latestApp.metrics.dtiRatioPercent,
      latestApp.loan.loanPurpose || 'New Vehicle Purchase',
      latestApp.metrics.ltvRatioPercent
    );

    const finalApr =
      status === 'declined'
        ? null
        : typeof parsed.approvedApr === 'number' &&
          Number.isFinite(parsed.approvedApr) &&
          parsed.approvedApr >= 4.99 &&
          parsed.approvedApr <= 18
        ? Number(parsed.approvedApr.toFixed(2))
        : currentUw.recommendedApr ?? fallbackCalc.estimatedApr;

    let monthlyPayment = fallbackCalc.estimatedMonthlyPayment;
    if (finalApr !== null && finalAmount && finalTerm && finalTerm > 0) {
      const r = finalApr / 100 / 12;
      const factor = Math.pow(1 + r, finalTerm);
      monthlyPayment = Number(
        ((finalAmount * (r * factor)) / (factor - 1)).toFixed(2)
      );
    }

    const creditConditions = Array.isArray(parsed.creditConditions)
      ? parsed.creditConditions.filter((c) => typeof c === 'string' && c.trim())
      : [];

    if (
      status === 'approved_subject_to_conditions' &&
      creditConditions.length === 0
    ) {
      for (const stip of currentUw.stipulations) {
        creditConditions.push(stip);
      }
      if (creditConditions.length === 0) {
        creditConditions.push(
          'Complete Conditions & Compliance clearance (Title, Insurance, Appraisal, KYC, AML/AMC) prior to funding.'
        );
      }
    }

    const pricingSummary =
      status === 'declined'
        ? 'No credit facility authorized due to underwriting policy decline.'
        : `${
            finalAmount ? `$${finalAmount.toLocaleString()}` : 'Amount pending'
          } · ${finalApr !== null ? `${finalApr}% APR` : 'APR pending'} · ${
            finalTerm ? `${finalTerm} mo` : 'Term pending'
          }`;

    const finalReport: CreditApprovalReport = {
      id: reportId,
      status,
      decisionLabel: decisionLabelForCreditStatus(status),
      evaluatedAt: new Date().toISOString(),
      triggeredBy,
      authorityLevel,
      approvedAmount: finalAmount,
      approvedApr: finalApr,
      approvedTermMonths: finalTerm,
      estimatedMonthlyPayment: status === 'declined' ? null : monthlyPayment,
      approvalExpirationDate: computeExpirationIso(30),
      decisionRationale:
        parsed.decisionRationale?.trim() ||
        `Credit Approval issued as ${decisionLabelForCreditStatus(
          status
        )} under ${authorityLevel}.`,
      creditConditions,
      workflowStages: buildApprovalStages(4, {
        authoritySummary,
        uwSummary,
        pricingSummary,
        decisionSummary: decisionLabelForCreditStatus(status),
        uwFlagged,
        decisionFlagged: status === 'deferred' || status === 'declined',
      }),
    };

    const appToSave = getApplication(appId) ?? latestApp;
    appToSave.creditApproval = finalReport;

    if (options.emitChatFollowUp !== false) {
      const followUpMessage: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'assistant',
        text: `Credit Approval Agent completed review for ${appToSave.referenceCode}: ${finalReport.decisionLabel} (${finalReport.authorityLevel}). ${finalReport.decisionRationale}`,
        timestamp: new Date().toISOString(),
      };
      appToSave.messages.push(followUpMessage);
      saveApplication(appToSave);
      emitEvent(appId, { type: 'chat_message', message: followUpMessage });
    } else {
      saveApplication(appToSave);
    }

    emitEvent(appId, {
      type: 'credit_approval_sync',
      creditApproval: finalReport,
    });
    return finalReport;
  } catch (err) {
    console.warn('Credit Approval synthesis fallback triggered:', err);
    const parsedErr =
      err instanceof GeminiUpstreamError
        ? { friendlyMessage: err.message, retryable: err.retryable }
        : parseGeminiError(err);

    if (!parsedErr.retryable) {
      throw err;
    }

    let fallbackStatus: CreditApprovalStatus = 'approved_subject_to_conditions';
    if (currentUw.status === 'declined') {
      fallbackStatus = 'declined';
    } else if (
      currentUw.status === 'manual_review' ||
      latestApp.compliance?.status === 'hold'
    ) {
      fallbackStatus = 'deferred';
    } else if (
      currentUw.status === 'approved' &&
      currentUw.stipulations.length === 0 &&
      latestApp.compliance?.status === 'cleared'
    ) {
      fallbackStatus = 'final_approved';
    }

    const fallbackAmount =
      fallbackStatus === 'declined'
        ? null
        : currentUw.recommendedMaxAmount ?? latestApp.loan.requestedAmount;
    const fallbackTerm =
      fallbackStatus === 'declined'
        ? null
        : currentUw.recommendedTermMonths ?? latestApp.loan.termMonths;
    const fallbackCalc = calculateLoanEstimate(
      fallbackAmount,
      fallbackTerm,
      latestApp.metrics.dtiRatioPercent,
      latestApp.loan.loanPurpose || 'New Vehicle Purchase',
      latestApp.metrics.ltvRatioPercent
    );
    const fallbackApr =
      fallbackStatus === 'declined'
        ? null
        : currentUw.recommendedApr ?? fallbackCalc.estimatedApr;

    let fallbackPayment = fallbackCalc.estimatedMonthlyPayment;
    if (fallbackApr !== null && fallbackAmount && fallbackTerm && fallbackTerm > 0) {
      const r = fallbackApr / 100 / 12;
      const factor = Math.pow(1 + r, fallbackTerm);
      fallbackPayment = Number(
        ((fallbackAmount * (r * factor)) / (factor - 1)).toFixed(2)
      );
    }

    const fallbackConditions =
      fallbackStatus === 'approved_subject_to_conditions'
        ? currentUw.stipulations.length > 0
          ? [...currentUw.stipulations]
          : [
              'Complete Conditions & Compliance clearance (Title, Insurance, Appraisal, KYC, AML/AMC) prior to funding.',
            ]
        : [];

    const pricingSummary =
      fallbackStatus === 'declined'
        ? 'No credit facility authorized due to underwriting policy decline.'
        : `${
            fallbackAmount ? `$${fallbackAmount.toLocaleString()}` : 'Amount pending'
          } · ${fallbackApr !== null ? `${fallbackApr}% APR` : 'APR pending'} · ${
            fallbackTerm ? `${fallbackTerm} mo` : 'Term pending'
          }`;

    const fallbackReport: CreditApprovalReport = {
      id: reportId,
      status: fallbackStatus,
      decisionLabel: decisionLabelForCreditStatus(fallbackStatus),
      evaluatedAt: new Date().toISOString(),
      triggeredBy,
      authorityLevel,
      approvedAmount: fallbackAmount,
      approvedApr: fallbackApr,
      approvedTermMonths: fallbackTerm,
      estimatedMonthlyPayment:
        fallbackStatus === 'declined' ? null : fallbackPayment,
      approvalExpirationDate: computeExpirationIso(30),
      decisionRationale: `Deterministic credit approval determination (${decisionLabelForCreditStatus(
        fallbackStatus
      )}) under ${authorityLevel}, based on Underwriting (${currentUw.decisionLabel}) and Compliance (${latestApp.compliance?.statusLabel ?? 'Pending'}).`,
      creditConditions: fallbackConditions,
      workflowStages: buildApprovalStages(4, {
        authoritySummary,
        uwSummary,
        pricingSummary,
        decisionSummary: decisionLabelForCreditStatus(fallbackStatus),
        uwFlagged,
        decisionFlagged:
          fallbackStatus === 'deferred' || fallbackStatus === 'declined',
      }),
    };

    recordTurnEvaluation({
      applicationId: latestApp.id,
      referenceCode: latestApp.referenceCode,
      operation: 'credit_approval',
      responseTimeMs: Math.round(performance.now() - startMs),
      promptTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      toolCallsAttempted: 0,
      toolCallsSucceeded: 0,
      toolNames: ['credit_approval_deterministic'],
      fieldsExtracted: 0,
      hallucinationDetected: false,
    });

    const appToSave = getApplication(appId) ?? latestApp;
    appToSave.creditApproval = fallbackReport;
    if (options.emitChatFollowUp !== false) {
      const followUpMessage: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'assistant',
        text: `Credit Approval Agent completed review for ${appToSave.referenceCode}: ${fallbackReport.decisionLabel} (${fallbackReport.authorityLevel}). ${fallbackReport.decisionRationale}`,
        timestamp: new Date().toISOString(),
      };
      appToSave.messages.push(followUpMessage);
      saveApplication(appToSave);
      emitEvent(appId, { type: 'chat_message', message: followUpMessage });
    } else {
      saveApplication(appToSave);
    }

    emitEvent(appId, {
      type: 'credit_approval_sync',
      creditApproval: fallbackReport,
    });
    return fallbackReport;
  }
}
