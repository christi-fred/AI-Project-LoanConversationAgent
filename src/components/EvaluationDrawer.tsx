import React from 'react';
import { RefreshCw, RotateCcw, X } from 'lucide-react';
import type { EvaluationMetricsSummary } from '../types/loan';

interface EvaluationDrawerProps {
  isOpen: boolean;
  summary: EvaluationMetricsSummary | null;
  isLoading: boolean;
  onRefresh: () => void;
  onReset: () => void;
  onClose: () => void;
}

function formatPercent(value: number | null): string {
  if (value === null) return '—';
  return `${value.toFixed(1)}%`;
}

function formatMs(value: number | null): string {
  if (value === null) return '—';
  if (value >= 1000) {
    return `${(value / 1000).toFixed(2)} s`;
  }
  return `${Math.round(value)} ms`;
}

function formatInt(value: number | null): string {
  if (value === null) return '—';
  return new Intl.NumberFormat('en-US').format(value);
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

export const EvaluationDrawer: React.FC<EvaluationDrawerProps> = ({
  isOpen,
  summary,
  isLoading,
  onRefresh,
  onReset,
  onClose,
}) => {
  if (!isOpen) return null;

  const counts = summary?.sessionCounts ?? {
    totalInitiated: 0,
    submitted: 0,
    abandoned: 0,
    inProgress: 0,
  };
  const quality = summary?.quality;
  const performance = summary?.performance;
  const recentTurns = summary?.recentTurns ?? [];

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/40"
      role="dialog"
      aria-modal="true"
      aria-labelledby="eval-metrics-title"
    >
      <div className="w-full max-w-3xl bg-white h-full border-l border-slate-200 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2
              id="eval-metrics-title"
              className="font-display text-base font-semibold text-slate-900"
            >
              Customer Experience Agent · Evaluation Tracker
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Live agent quality, extraction fidelity, latency percentiles, token accounting, and groundedness audits
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onRefresh}
              disabled={isLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 rounded-md transition-colors cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={onReset}
              disabled={isLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 rounded-md transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Reset</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close evaluation telemetry"
              className="p-2 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-100 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6 bg-[#F8FAFC]">
          {/* Session Funnel Strip */}
          <section aria-label="Session funnel overview">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Session Funnel
              </h3>
              {summary?.updatedAt && (
                <span className="text-[11px] font-mono-tabular tabular-nums text-slate-400">
                  Updated {formatTime(summary.updatedAt)}
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 bg-white border border-slate-200 rounded-lg divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
              <div className="p-3.5">
                <div className="text-xs text-slate-500">Initiated Sessions</div>
                <div className="mt-1 text-xl font-semibold font-mono-tabular tabular-nums text-slate-900">
                  {formatInt(counts.totalInitiated)}
                </div>
              </div>
              <div className="p-3.5">
                <div className="text-xs text-slate-500">Submitted</div>
                <div className="mt-1 text-xl font-semibold font-mono-tabular tabular-nums text-[#15803D]">
                  {formatInt(counts.submitted)}
                </div>
              </div>
              <div className="p-3.5">
                <div className="text-xs text-slate-500">Abandoned</div>
                <div className="mt-1 text-xl font-semibold font-mono-tabular tabular-nums text-[#B45309]">
                  {formatInt(counts.abandoned)}
                </div>
              </div>
              <div className="p-3.5">
                <div className="text-xs text-slate-500">In Progress</div>
                <div className="mt-1 text-xl font-semibold font-mono-tabular tabular-nums text-[#0F4C81]">
                  {formatInt(counts.inProgress)}
                </div>
              </div>
            </div>
          </section>

          {/* Quality Metrics */}
          <section aria-label="LLM quality metrics">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
              Quality Metrics
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div className="bg-white border border-slate-200 rounded-lg p-4">
                <div className="text-xs font-medium text-slate-500">
                  Task Completion Rate
                </div>
                <div className="mt-1.5 text-2xl font-semibold font-mono-tabular tabular-nums text-slate-900">
                  {formatPercent(quality?.taskCompletionRatePercent ?? null)}
                </div>
                <div className="mt-1 text-[11px] font-mono-tabular tabular-nums text-slate-500">
                  {counts.submitted} submitted / {counts.totalInitiated} initiated
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg p-4">
                <div className="text-xs font-medium text-slate-500">
                  Abandonment Rate
                </div>
                <div className="mt-1.5 text-2xl font-semibold font-mono-tabular tabular-nums text-slate-900">
                  {formatPercent(quality?.abandonmentRatePercent ?? null)}
                </div>
                <div className="mt-1 text-[11px] font-mono-tabular tabular-nums text-slate-500">
                  {counts.abandoned} abandoned / {counts.totalInitiated} initiated
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg p-4">
                <div className="text-xs font-medium text-slate-500">
                  Avg Conversation Turns
                </div>
                <div className="mt-1.5 text-2xl font-semibold font-mono-tabular tabular-nums text-slate-900">
                  {quality ? quality.averageConversationTurns.toFixed(1) : '0.0'}
                </div>
                <div className="mt-1 text-[11px] text-slate-500">
                  User messages per initiated session
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg p-4 sm:col-span-2 lg:col-span-2">
                <div className="text-xs font-medium text-slate-500">
                  Information Extraction Accuracy
                </div>
                <div className="mt-1.5 text-2xl font-semibold font-mono-tabular tabular-nums text-slate-900">
                  {formatPercent(
                    quality?.informationExtractionAccuracyPercent ?? null
                  )}
                </div>
                <div className="mt-1 text-[11px] font-mono-tabular tabular-nums text-slate-500">
                  {quality?.totalFieldsExtracted ?? 0} extracted ·{' '}
                  {quality?.userCorrectedFields ?? 0} user-corrected ·{' '}
                  {quality?.rejectedExtractions ?? 0} rejected
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg p-4">
                <div className="text-xs font-medium text-slate-500">
                  Tool Call Success Rate
                </div>
                <div className="mt-1.5 text-2xl font-semibold font-mono-tabular tabular-nums text-slate-900">
                  {formatPercent(quality?.toolCallSuccessRatePercent ?? null)}
                </div>
                <div className="mt-1 text-[11px] font-mono-tabular tabular-nums text-slate-500">
                  {quality?.toolCallsSucceeded ?? 0} /{' '}
                  {quality?.toolCallsAttempted ?? 0} tool calls succeeded
                </div>
              </div>
            </div>
          </section>

          {/* Performance & Safety Metrics */}
          <section aria-label="Performance and grounding metrics">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
              Performance & Grounding
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="bg-white border border-slate-200 rounded-lg p-4">
                <div className="text-xs font-medium text-slate-500">
                  Avg Response Time
                </div>
                <div className="mt-1.5 text-2xl font-semibold font-mono-tabular tabular-nums text-slate-900">
                  {formatMs(performance?.averageResponseTimeMs ?? null)}
                </div>
                <div className="mt-1 text-[11px] font-mono-tabular tabular-nums text-slate-500">
                  Across {performance?.evaluatedTurnsCount ?? 0} model calls
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg p-4">
                <div className="text-xs font-medium text-slate-500">
                  P95 Response Time
                </div>
                <div className="mt-1.5 text-2xl font-semibold font-mono-tabular tabular-nums text-slate-900">
                  {formatMs(performance?.p95ResponseTimeMs ?? null)}
                </div>
                <div className="mt-1 text-[11px] text-slate-500">
                  95th percentile latency
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg p-4">
                <div className="text-xs font-medium text-slate-500">
                  Token Usage
                </div>
                <div className="mt-1.5 text-2xl font-semibold font-mono-tabular tabular-nums text-slate-900">
                  {formatInt(performance?.totalTokens ?? 0)}
                </div>
                <div className="mt-1 text-[11px] font-mono-tabular tabular-nums text-slate-500">
                  {formatInt(performance?.promptTokens ?? 0)} in ·{' '}
                  {formatInt(performance?.outputTokens ?? 0)} out ·{' '}
                  {performance?.averageTokensPerTurn !== null &&
                  performance?.averageTokensPerTurn !== undefined
                    ? `${formatInt(performance.averageTokensPerTurn)}/call`
                    : '—'}
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg p-4">
                <div className="text-xs font-medium text-slate-500">
                  Hallucination Rate
                </div>
                <div
                  className={`mt-1.5 text-2xl font-semibold font-mono-tabular tabular-nums ${
                    (performance?.hallucinationCount ?? 0) > 0
                      ? 'text-[#DC2626]'
                      : 'text-slate-900'
                  }`}
                >
                  {formatPercent(performance?.hallucinationRatePercent ?? null)}
                </div>
                <div className="mt-1 text-[11px] font-mono-tabular tabular-nums text-slate-500">
                  {performance?.hallucinationCount ?? 0} flagged chat turns
                </div>
              </div>
            </div>
          </section>

          {/* Recent Turn Evaluation Trace */}
          <section aria-label="Recent turn evaluation trace">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
              Recent Evaluation Trace
            </h3>
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              {recentTurns.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  No LLM turns recorded yet. Send a chat message or upload a verification document to observe live quality and latency telemetry.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="py-2.5 px-3 text-left font-semibold">
                          Time
                        </th>
                        <th className="py-2.5 px-3 text-left font-semibold">
                          Session
                        </th>
                        <th className="py-2.5 px-3 text-left font-semibold">
                          Operation
                        </th>
                        <th className="py-2.5 px-3 text-right font-semibold">
                          Latency
                        </th>
                        <th className="py-2.5 px-3 text-right font-semibold">
                          Tokens
                        </th>
                        <th className="py-2.5 px-3 text-right font-semibold">
                          Tools
                        </th>
                        <th className="py-2.5 px-3 text-right font-semibold">
                          Fields
                        </th>
                        <th className="py-2.5 px-3 text-left font-semibold">
                          Grounding
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {recentTurns.map((turn) => (
                        <tr key={turn.id} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-3 font-mono-tabular tabular-nums text-slate-500 whitespace-nowrap">
                            {formatTime(turn.timestamp)}
                          </td>
                          <td className="py-2.5 px-3 font-mono-tabular text-slate-800 whitespace-nowrap">
                            {turn.referenceCode}
                          </td>
                          <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                            {turn.operation === 'chat_turn'
                              ? 'Chat Turn'
                              : turn.operation === 'vehicle_verification'
                              ? 'Vehicle Verify'
                              : turn.operation === 'underwriting_review'
                              ? 'Underwriting'
                              : turn.operation === 'credit_approval'
                              ? 'Credit Approval'
                              : turn.operation === 'compliance_management'
                              ? 'Compliance'
                              : turn.operation === 'closing_processing'
                              ? 'Closing & Docs'
                              : 'Doc Verify'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono-tabular tabular-nums text-slate-900 whitespace-nowrap">
                            {formatMs(turn.responseTimeMs)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono-tabular tabular-nums text-slate-700 whitespace-nowrap">
                            {formatInt(turn.totalTokens)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono-tabular tabular-nums text-slate-700 whitespace-nowrap">
                            {turn.toolCallsAttempted > 0
                              ? `${turn.toolCallsSucceeded}/${turn.toolCallsAttempted}`
                              : '0/0'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono-tabular tabular-nums text-slate-700 whitespace-nowrap">
                            {turn.fieldsExtracted}
                          </td>
                          <td
                            className={`py-2.5 px-3 font-medium whitespace-nowrap ${
                              turn.hallucinationDetected
                                ? 'text-[#DC2626]'
                                : 'text-[#15803D]'
                            }`}
                            title={turn.hallucinationReason || 'Passed grounding checks'}
                          >
                            {turn.hallucinationDetected
                              ? `Flagged${
                                  turn.hallucinationReason
                                    ? `: ${turn.hallucinationReason}`
                                    : ''
                                }`
                              : 'Grounded'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
