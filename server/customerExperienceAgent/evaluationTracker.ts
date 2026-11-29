import crypto from 'node:crypto';
import {
  isSubmittedApplication,
  type EvaluationMetricsSummary,
  type LoanApplication,
  type TurnEvaluationRecord,
} from '../../src/types/loan.ts';
import { broadcastToAllClients, getAllApplications } from './applicationStore.ts';

const turnRecords: TurnEvaluationRecord[] = [];
const extractedFieldHistory = new Map<string, Map<string, string>>();

let totalFieldsExtracted = 0;
let userCorrectedFields = 0;
let rejectedExtractions = 0;

export function recordExtractedField(
  appId: string,
  fieldPath: string,
  value: unknown
): void {
  let appMap = extractedFieldHistory.get(appId);
  if (!appMap) {
    appMap = new Map<string, string>();
    extractedFieldHistory.set(appId, appMap);
  }
  appMap.set(fieldPath, String(value ?? '').trim());
  totalFieldsExtracted += 1;
}

export function recordRejectedExtraction(): void {
  rejectedExtractions += 1;
}

export function recordUserManualPatch(
  appId: string,
  section: 'personal' | 'employment' | 'income' | 'loan',
  updates: Record<string, unknown>
): void {
  const appMap = extractedFieldHistory.get(appId);
  if (!appMap) return;

  for (const [key, val] of Object.entries(updates)) {
    const fieldPath = `${section}.${key}`;
    const prevExtracted = appMap.get(fieldPath);
    if (prevExtracted !== undefined) {
      const nextStr = String(val ?? '').trim();
      if (nextStr !== prevExtracted) {
        userCorrectedFields += 1;
        // Consume once so repeated edits on the same field don't double-count
        appMap.delete(fieldPath);
      }
    }
  }
  broadcastToAllClients({
    type: 'evaluation_sync',
    summary: getEvaluationSummary(),
  });
}

export function auditAssistantResponseForHallucination(
  app: LoanApplication,
  replyText: string
): { hallucinationDetected: boolean; reason?: string } {
  const lower = replyText.toLowerCase();

  // 1. Check fabricated submission status
  if (
    !isSubmittedApplication(app) &&
    (/\byour (?:auto )?loan application (?:has been|is now) (?:formally )?submitted\b/.test(
      lower
    ) ||
      /\bconfirmation code\s+[A-Z0-9-]{6,}/i.test(replyText))
  ) {
    return {
      hallucinationDetected: true,
      reason: 'Claimed application was submitted while status is not submitted.',
    };
  }

  // 2. Check mismatched reference or confirmation codes
  const refMatches = replyText.match(/\bAL-2026-\d{4}\b/g);
  if (refMatches && refMatches.some((code) => code !== app.referenceCode)) {
    return {
      hallucinationDetected: true,
      reason: `Referenced non-matching application code (${refMatches.join(', ')}).`,
    };
  }

  const confMatches = replyText.match(/\bCONF-\d{4}-\d{6}\b/g);
  if (
    confMatches &&
    confMatches.some((code) => code !== app.submissionConfirmationCode)
  ) {
    return {
      hallucinationDetected: true,
      reason: 'Generated unverified confirmation code.',
    };
  }

  // 3. Check claiming an unverified document is verified
  const docChecks: Array<{
    key: keyof LoanApplication['documents'];
    pattern: RegExp;
    label: string;
  }> = [
    {
      key: 'government_id',
      pattern: /(driver'?s license|photo id)[^.!?\n]{0,40}\b(is now|has been) verified\b/,
      label: "Driver's License / Photo ID",
    },
    {
      key: 'proof_of_income',
      pattern: /proof of income[^.!?\n]{0,40}\b(is now|has been) verified\b/,
      label: 'Proof of Income',
    },
    {
      key: 'vehicle_purchase_agreement',
      pattern: /(purchase order|payoff quote|purchase agreement)[^.!?\n]{0,40}\b(is now|has been) verified\b/,
      label: 'Purchase Order / Payoff Quote',
    },
    {
      key: 'auto_insurance',
      pattern: /auto insurance[^.!?\n]{0,40}\b(is now|has been) verified\b/,
      label: 'Auto Insurance Binder',
    },
  ];

  for (const check of docChecks) {
    if (
      check.pattern.test(lower) &&
      app.documents[check.key].status !== 'verified'
    ) {
      return {
        hallucinationDetected: true,
        reason: `Claimed ${check.label} is verified when status is ${app.documents[check.key].status}.`,
      };
    }
  }

  // 4. Check out-of-scope loan creation claims
  if (
    /\b(recorded|updated|created|submitted) your (mortgage|student loan|home equity|personal loan|business loan)\b/.test(
      lower
    )
  ) {
    return {
      hallucinationDetected: true,
      reason: 'Claimed processing an out-of-scope non-auto loan product.',
    };
  }

  return { hallucinationDetected: false };
}

export function recordTurnEvaluation(
  record: Omit<TurnEvaluationRecord, 'id' | 'timestamp'>
): TurnEvaluationRecord {
  const fullRecord: TurnEvaluationRecord = {
    ...record,
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
  };
  turnRecords.push(fullRecord);
  if (turnRecords.length > 200) {
    turnRecords.shift();
  }
  broadcastToAllClients({
    type: 'evaluation_sync',
    summary: getEvaluationSummary(),
  });
  return fullRecord;
}

function computeP95(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil(0.95 * sorted.length) - 1);
  return Math.round(sorted[idx]);
}

export function getEvaluationSummary(): EvaluationMetricsSummary {
  const allApps = getAllApplications();

  // Only count sessions that actually had at least one user turn or activity
  const initiatedApps = allApps.filter(
    (app) =>
      app.messages.some((m) => m.role === 'user') ||
      app.metrics.completionPercent > 0 ||
      isSubmittedApplication(app) ||
      app.status === 'abandoned'
  );

  const submittedCount = initiatedApps.filter((a) =>
    isSubmittedApplication(a)
  ).length;
  const abandonedCount = initiatedApps.filter(
    (a) => a.status === 'abandoned'
  ).length;
  const inProgressCount = Math.max(
    0,
    initiatedApps.length - submittedCount - abandonedCount
  );

  const totalInitiated = initiatedApps.length;
  const taskCompletionRatePercent =
    totalInitiated > 0
      ? Number(((submittedCount / totalInitiated) * 100).toFixed(1))
      : null;

  const abandonmentRatePercent =
    totalInitiated > 0
      ? Number(((abandonedCount / totalInitiated) * 100).toFixed(1))
      : null;

  const totalUserTurnsAcrossApps = initiatedApps.reduce(
    (sum, app) => sum + app.messages.filter((m) => m.role === 'user').length,
    0
  );
  const averageConversationTurns =
    totalInitiated > 0
      ? Number((totalUserTurnsAcrossApps / totalInitiated).toFixed(1))
      : 0;

  const extractionDenominator = totalFieldsExtracted + rejectedExtractions;
  const informationExtractionAccuracyPercent =
    extractionDenominator > 0
      ? Number(
          (
            (Math.max(0, totalFieldsExtracted - userCorrectedFields) /
              extractionDenominator) *
            100
          ).toFixed(1)
        )
      : null;

  const toolCallsAttempted = turnRecords.reduce(
    (s, r) => s + r.toolCallsAttempted,
    0
  );
  const toolCallsSucceeded = turnRecords.reduce(
    (s, r) => s + r.toolCallsSucceeded,
    0
  );
  const toolCallSuccessRatePercent =
    toolCallsAttempted > 0
      ? Number(((toolCallsSucceeded / toolCallsAttempted) * 100).toFixed(1))
      : null;

  const latencies = turnRecords.map((r) => r.responseTimeMs);
  const averageResponseTimeMs =
    latencies.length > 0
      ? Math.round(latencies.reduce((s, v) => s + v, 0) / latencies.length)
      : null;
  const p95ResponseTimeMs = computeP95(latencies);

  const promptTokens = turnRecords.reduce((s, r) => s + r.promptTokens, 0);
  const outputTokens = turnRecords.reduce((s, r) => s + r.outputTokens, 0);
  const totalTokens = turnRecords.reduce((s, r) => s + r.totalTokens, 0);
  const averageTokensPerTurn =
    turnRecords.length > 0 ? Math.round(totalTokens / turnRecords.length) : null;

  const chatEvaluatedTurns = turnRecords.filter(
    (r) => r.operation === 'chat_turn'
  );
  const hallucinationCount = chatEvaluatedTurns.filter(
    (r) => r.hallucinationDetected
  ).length;
  const hallucinationRatePercent =
    chatEvaluatedTurns.length > 0
      ? Number(
          ((hallucinationCount / chatEvaluatedTurns.length) * 100).toFixed(1)
        )
      : null;

  return {
    updatedAt: new Date().toISOString(),
    sessionCounts: {
      totalInitiated,
      submitted: submittedCount,
      abandoned: abandonedCount,
      inProgress: inProgressCount,
    },
    quality: {
      taskCompletionRatePercent,
      abandonmentRatePercent,
      averageConversationTurns,
      informationExtractionAccuracyPercent,
      totalFieldsExtracted,
      userCorrectedFields,
      rejectedExtractions,
      toolCallSuccessRatePercent,
      toolCallsSucceeded,
      toolCallsAttempted,
    },
    performance: {
      averageResponseTimeMs,
      p95ResponseTimeMs,
      totalTokens,
      promptTokens,
      outputTokens,
      averageTokensPerTurn,
      hallucinationRatePercent,
      hallucinationCount,
      evaluatedTurnsCount: turnRecords.length,
    },
    recentTurns: [...turnRecords].reverse().slice(0, 25),
  };
}

export function resetEvaluationMetrics(): EvaluationMetricsSummary {
  turnRecords.length = 0;
  extractedFieldHistory.clear();
  totalFieldsExtracted = 0;
  userCorrectedFields = 0;
  rejectedExtractions = 0;
  const summary = getEvaluationSummary();
  broadcastToAllClients({ type: 'evaluation_sync', summary });
  return summary;
}
