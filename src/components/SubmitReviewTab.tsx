import React, { useState } from 'react';
import {
  CheckCircle2,
  Circle,
  Printer,
  ShieldCheck,
  AlertTriangle,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import type {
  ComplianceReport,
  CreditApprovalReport,
  LoanApplication,
  UnderwritingReport,
} from '../types/loan';
import type { WorkspaceTab } from './TopBar';

interface SubmitReviewTabProps {
  application: LoanApplication;
  isSubmitting: boolean;
  isUnsubmitting?: boolean;
  submitError: string | null;
  isUnderwriting: boolean;
  underwritingError: string | null;
  isCreditApproving?: boolean;
  creditApprovalError?: string | null;
  isComplianceRunning?: boolean;
  complianceError?: string | null;
  isRunningDecisionPipeline?: boolean;
  onRunUnderwriting: () => Promise<void>;
  onRunCompliance?: () => Promise<void>;
  onRunCreditApproval?: () => Promise<void>;
  onRunFullDecisionWorkflow?: () => Promise<void>;
  onSubmitApplication: (signatureName: string) => Promise<void>;
  onUnsubmitApplication?: () => Promise<void>;
  onSelectTab: (tab: WorkspaceTab) => void;
}

function formatMoney(val: number | null): string {
  if (val === null) return '—';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: val % 1 === 0 ? 0 : 2,
  }).format(val);
}

function getDecisionAccent(status: UnderwritingReport['status']): string {
  switch (status) {
    case 'approved':
      return 'text-[#15803D]';
    case 'approved_with_conditions':
      return 'text-[#0F4C81]';
    case 'manual_review':
      return 'text-[#B45309]';
    case 'declined':
      return 'text-[#DC2626]';
    case 'in_review':
      return 'text-[#0F4C81]';
    default:
      return 'text-slate-700';
  }
}

function getComplianceAccent(status: ComplianceReport['status']): string {
  switch (status) {
    case 'cleared':
      return 'text-[#15803D]';
    case 'action_required':
      return 'text-[#B45309]';
    case 'hold':
      return 'text-[#DC2626]';
    case 'in_review':
      return 'text-[#0F4C81]';
    default:
      return 'text-slate-700';
  }
}

function getCreditApprovalAccent(
  status: CreditApprovalReport['status']
): string {
  switch (status) {
    case 'final_approved':
      return 'text-[#15803D]';
    case 'approved_subject_to_conditions':
    case 'in_review':
      return 'text-[#0F4C81]';
    case 'deferred':
      return 'text-[#B45309]';
    case 'declined':
      return 'text-[#DC2626]';
    default:
      return 'text-slate-700';
  }
}

const UnderwritingReportView: React.FC<{
  underwriting?: UnderwritingReport;
  isUnderwriting: boolean;
  underwritingError: string | null;
  isSubmitted: boolean;
  hasMinimumDataForPrecheck: boolean;
  onRunUnderwriting: () => Promise<void>;
}> = ({
  underwriting,
  isUnderwriting,
  underwritingError,
  isSubmitted,
  hasMinimumDataForPrecheck,
  onRunUnderwriting,
}) => {
  const isRunning = isUnderwriting || underwriting?.status === 'in_review';

  return (
    <div className="pt-4 border-t border-slate-200 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-display text-xs font-semibold text-slate-800">
            Underwriting Agent Evaluation
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Automated DTI, LTV, collateral, and document policy audit
          </p>
        </div>

        <button
          type="button"
          onClick={() => void onRunUnderwriting()}
          disabled={isRunning || (!isSubmitted && !hasMinimumDataForPrecheck)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0F4C81] bg-white border border-slate-200 hover:border-[#0F4C81] disabled:opacity-50 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {isRunning ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          )}
          <span>
            {isRunning
              ? 'Evaluating...'
              : underwriting
              ? 'Re-run Review'
              : isSubmitted
              ? 'Run Underwriting'
              : 'Run Pre-Check'}
          </span>
        </button>
      </div>

      {underwritingError && (
        <div
          role="alert"
          className="bg-red-50 border border-red-200 text-red-800 rounded-lg px-3 py-2 text-xs flex items-start gap-2"
        >
          <AlertTriangle
            className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <span>{underwritingError}</span>
        </div>
      )}

      {!underwriting ? (
        <div className="border border-slate-200 rounded-lg p-4 bg-slate-50/70 text-xs text-slate-600 leading-relaxed">
          {hasMinimumDataForPrecheck
            ? 'Run an underwriting pre-check anytime to verify DTI, LTV, vehicle collateral eligibility, and stipulations before submitting, or submit your application to initiate final underwriting automatically.'
            : 'Provide basic vehicle, loan amount, or income details (via chat, form, or documents) to run an underwriting pre-check.'}
        </div>
      ) : (
        <div className="space-y-4">
          {/* Decision Header & Terms */}
          <div className="border border-slate-200 rounded-lg p-4 bg-white space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="space-y-0.5">
                <div
                  className={`font-display text-sm font-semibold ${getDecisionAccent(
                    underwriting.status
                  )}`}
                >
                  {underwriting.decisionLabel}
                </div>
                <div className="text-xs text-slate-500 flex items-center gap-1.5">
                  <span>{underwriting.riskTier} Tier</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {new Date(underwriting.evaluatedAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
              </div>

              {underwriting.recommendedApr !== null && (
                <div className="text-right font-mono-tabular">
                  <div className="text-sm font-semibold text-slate-900">
                    {underwriting.recommendedApr}% APR
                  </div>
                  {underwriting.estimatedMonthlyPayment !== null && (
                    <div className="text-xs text-slate-500">
                      {formatMoney(underwriting.estimatedMonthlyPayment)}/mo
                    </div>
                  )}
                </div>
              )}
            </div>

            <p className="text-xs text-slate-700 leading-relaxed">
              {underwriting.executiveSummary}
            </p>

            {(underwriting.recommendedMaxAmount !== null ||
              underwriting.recommendedTermMonths !== null) && (
              <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600">
                <span>Recommended Structure</span>
                <span className="font-mono-tabular font-medium text-slate-900">
                  Up to {formatMoney(underwriting.recommendedMaxAmount)}
                  {underwriting.recommendedTermMonths
                    ? ` · ${underwriting.recommendedTermMonths} mo`
                    : ''}
                </span>
              </div>
            )}
          </div>

          {/* Workflow Pipeline Stages */}
          <div className="border border-slate-200 rounded-lg divide-y divide-slate-200 bg-white">
            {underwriting.workflowStages.map((stage) => (
              <div
                key={stage.stage}
                className="px-3.5 py-2.5 flex items-start gap-2.5 text-xs"
              >
                {stage.status === 'completed' ? (
                  <CheckCircle2
                    className="w-3.5 h-3.5 text-[#16A34A] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                ) : stage.status === 'in_progress' ? (
                  <Loader2
                    className="w-3.5 h-3.5 text-[#0F4C81] animate-spin shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                ) : stage.status === 'flagged' ? (
                  <AlertTriangle
                    className="w-3.5 h-3.5 text-[#D97706] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                ) : (
                  <Circle
                    className="w-3.5 h-3.5 text-slate-300 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-slate-900">{stage.label}</div>
                  <div className="text-slate-500 mt-0.5">{stage.summary}</div>
                </div>
              </div>
            ))}
          </div>

          {/* Policy Checks */}
          {underwriting.policyChecks.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-500">
                Policy & Guideline Checks
              </div>
              <div className="border border-slate-200 rounded-lg divide-y divide-slate-200 bg-white">
                {underwriting.policyChecks.map((check) => (
                  <div key={check.id} className="px-3.5 py-2.5 space-y-1 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-900">
                        {check.label}
                      </span>
                      <span
                        className={`font-semibold shrink-0 ${
                          check.status === 'pass'
                            ? 'text-[#15803D]'
                            : check.status === 'warning'
                            ? 'text-[#B45309]'
                            : 'text-[#DC2626]'
                        }`}
                      >
                        {check.status === 'pass'
                          ? 'Pass'
                          : check.status === 'warning'
                          ? 'Attention'
                          : 'Exception'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                      <span className="font-mono-tabular text-slate-700">
                        {check.observedValue}
                      </span>
                      <span className="truncate">{check.guideline}</span>
                    </div>
                    <p className="text-[11px] text-slate-600">{check.note}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Strengths, Flags & Stipulations */}
          {(underwriting.strengths.length > 0 ||
            underwriting.riskFlags.length > 0 ||
            underwriting.stipulations.length > 0) && (
            <div className="border border-slate-200 rounded-lg p-3.5 bg-white space-y-3 text-xs">
              {underwriting.strengths.length > 0 && (
                <div className="space-y-1">
                  <div className="font-semibold text-[#15803D]">
                    Key Strengths
                  </div>
                  <ul className="list-disc pl-4 space-y-0.5 text-slate-700">
                    {underwriting.strengths.map((s) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ul>
                </div>
              )}

              {underwriting.riskFlags.length > 0 && (
                <div className="space-y-1 pt-2 border-t border-slate-100">
                  <div className="font-semibold text-[#B45309]">
                    Risk Flags & Exceptions
                  </div>
                  <ul className="list-disc pl-4 space-y-0.5 text-slate-700">
                    {underwriting.riskFlags.map((f) => (
                      <li key={f}>{f}</li>
                    ))}
                  </ul>
                </div>
              )}

              {underwriting.stipulations.length > 0 && (
                <div className="space-y-1 pt-2 border-t border-slate-100">
                  <div className="font-semibold text-[#0F4C81]">
                    Funding Conditions & Stipulations
                  </div>
                  <ul className="list-disc pl-4 space-y-0.5 text-slate-700">
                    {underwriting.stipulations.map((stip) => (
                      <li key={stip}>{stip}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

const ComplianceReportView: React.FC<{
  compliance?: ComplianceReport;
  isComplianceRunning: boolean;
  complianceError: string | null;
  isSubmitted: boolean;
  hasMinimumDataForPrecheck: boolean;
  onRunCompliance?: () => Promise<void>;
}> = ({
  compliance,
  isComplianceRunning,
  complianceError,
  isSubmitted,
  hasMinimumDataForPrecheck,
  onRunCompliance,
}) => {
  const isRunning = isComplianceRunning || compliance?.status === 'in_review';

  return (
    <div className="pt-4 border-t border-slate-200 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-display text-xs font-semibold text-slate-800">
            Conditions & Compliance Management
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Title, insurance, appraisal ordering, KYC & AML / Anti-Money Laundering (AMC)
          </p>
        </div>

        {onRunCompliance && (
          <button
            type="button"
            onClick={() => void onRunCompliance()}
            disabled={isRunning || (!isSubmitted && !hasMinimumDataForPrecheck)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0F4C81] bg-white border border-slate-200 hover:border-[#0F4C81] disabled:opacity-50 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isRunning ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>
              {isRunning
                ? 'Screening...'
                : compliance
                ? 'Re-run Compliance'
                : 'Run Compliance Check'}
            </span>
          </button>
        )}
      </div>

      {complianceError && (
        <div
          role="alert"
          className="bg-red-50 border border-red-200 text-red-800 rounded-lg px-3 py-2 text-xs flex items-start gap-2"
        >
          <AlertTriangle
            className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <span>{complianceError}</span>
        </div>
      )}

      {!compliance ? (
        <div className="border border-slate-200 rounded-lg p-4 bg-slate-50/70 text-xs text-slate-600 leading-relaxed">
          {hasMinimumDataForPrecheck
            ? 'Run the Conditions & Compliance Management agent to order vehicle appraisal, verify title & lien status, check insurance loss-payee binders, and screen KYC / AML (AMC) identity compliance.'
            : 'Provide basic applicant and vehicle details to initiate Title, Insurance, Appraisal, KYC, and AML (AMC) compliance checks.'}
        </div>
      ) : (
        <div className="space-y-4">
          {/* Status Summary */}
          <div className="border border-slate-200 rounded-lg p-4 bg-white space-y-2.5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div
                className={`font-display text-sm font-semibold ${getComplianceAccent(
                  compliance.status
                )}`}
              >
                {compliance.statusLabel}
              </div>
              <div className="text-xs text-slate-500 font-mono-tabular flex items-center gap-1.5">
                <span className="font-semibold text-slate-800">
                  {compliance.overallReadiness}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {new Date(compliance.evaluatedAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </div>
            </div>

            <p className="text-xs text-slate-700 leading-relaxed">
              {compliance.summary}
            </p>
          </div>

          {/* Compliance Workflow Stages */}
          <div className="border border-slate-200 rounded-lg divide-y divide-slate-200 bg-white">
            {compliance.workflowStages.map((stage) => (
              <div
                key={stage.stage}
                className="px-3.5 py-2.5 flex items-start gap-2.5 text-xs"
              >
                {stage.status === 'completed' ? (
                  <CheckCircle2
                    className="w-3.5 h-3.5 text-[#16A34A] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                ) : stage.status === 'in_progress' ? (
                  <Loader2
                    className="w-3.5 h-3.5 text-[#0F4C81] animate-spin shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                ) : stage.status === 'flagged' ? (
                  <AlertTriangle
                    className="w-3.5 h-3.5 text-[#D97706] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                ) : (
                  <Circle
                    className="w-3.5 h-3.5 text-slate-300 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-slate-900">{stage.label}</div>
                  <div className="text-slate-500 mt-0.5">{stage.summary}</div>
                </div>
              </div>
            ))}
          </div>

          {/* 5-Domain Compliance Verification Checks */}
          {compliance.checks.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-500">
                Verification Domains (Title · Insurance · Appraisal · KYC · AML/AMC)
              </div>
              <div className="border border-slate-200 rounded-lg divide-y divide-slate-200 bg-white">
                {compliance.checks.map((item) => (
                  <div key={item.id} className="px-3.5 py-3 space-y-1 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-900">
                        {item.category}
                      </span>
                      <span
                        className={`font-semibold shrink-0 ${
                          item.status === 'cleared'
                            ? 'text-[#15803D]'
                            : item.status === 'pending'
                            ? 'text-[#0F4C81]'
                            : item.status === 'action_required'
                            ? 'text-[#B45309]'
                            : 'text-[#DC2626]'
                        }`}
                      >
                        {item.status === 'cleared'
                          ? 'Cleared'
                          : item.status === 'pending'
                          ? 'Pending'
                          : item.status === 'action_required'
                          ? 'Action Required'
                          : 'Flagged'}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                      <span className="text-slate-700">
                        {item.evidenceObserved}
                      </span>
                      {item.orderReference && (
                        <span className="font-mono-tabular text-slate-500">
                          Ref: {item.orderReference}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-600 leading-relaxed">
                      {item.detailSummary}
                    </p>
                    {item.requiredAction &&
                      item.requiredAction !== 'None' &&
                      item.status !== 'cleared' && (
                        <p className="text-[11px] font-medium text-[#B45309]">
                          Required: {item.requiredAction}
                        </p>
                      )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Open Closing Conditions */}
          {compliance.openConditions.length > 0 && (
            <div className="border border-slate-200 rounded-lg p-3.5 bg-white space-y-1.5 text-xs">
              <div className="font-semibold text-[#B45309]">
                Open Compliance & Closing Conditions
              </div>
              <ul className="list-disc pl-4 space-y-0.5 text-slate-700">
                {compliance.openConditions.map((cond) => (
                  <li key={cond}>{cond}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

const CreditApprovalReportView: React.FC<{
  creditApproval?: CreditApprovalReport;
  isCreditApproving: boolean;
  creditApprovalError: string | null;
  isSubmitted: boolean;
  hasMinimumDataForPrecheck: boolean;
  onRunCreditApproval?: () => Promise<void>;
}> = ({
  creditApproval,
  isCreditApproving,
  creditApprovalError,
  isSubmitted,
  hasMinimumDataForPrecheck,
  onRunCreditApproval,
}) => {
  const isRunning =
    isCreditApproving || creditApproval?.status === 'in_review';

  return (
    <div className="pt-4 border-t border-slate-200 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-display text-xs font-semibold text-slate-800">
            Credit Approval Agent
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Delegated authority verification, pricing lock & credit commitment
          </p>
        </div>

        {onRunCreditApproval && (
          <button
            type="button"
            onClick={() => void onRunCreditApproval()}
            disabled={isRunning || (!isSubmitted && !hasMinimumDataForPrecheck)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0F4C81] bg-white border border-slate-200 hover:border-[#0F4C81] disabled:opacity-50 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isRunning ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>
              {isRunning
                ? 'Authorizing...'
                : creditApproval
                ? 'Re-run Approval'
                : 'Run Credit Approval'}
            </span>
          </button>
        )}
      </div>

      {creditApprovalError && (
        <div
          role="alert"
          className="bg-red-50 border border-red-200 text-red-800 rounded-lg px-3 py-2 text-xs flex items-start gap-2"
        >
          <AlertTriangle
            className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <span>{creditApprovalError}</span>
        </div>
      )}

      {!creditApproval ? (
        <div className="border border-slate-200 rounded-lg p-4 bg-slate-50/70 text-xs text-slate-600 leading-relaxed">
          {hasMinimumDataForPrecheck
            ? 'Run the Credit Approval agent to verify lending authority, lock approved loan structure, and issue final or conditional credit approval.'
            : 'Provide basic vehicle, loan amount, or income details before requesting credit approval.'}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="border border-slate-200 rounded-lg p-4 bg-white space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="space-y-0.5">
                <div
                  className={`font-display text-sm font-semibold ${getCreditApprovalAccent(
                    creditApproval.status
                  )}`}
                >
                  {creditApproval.decisionLabel}
                </div>
                <div className="text-xs text-slate-500 flex flex-wrap items-center gap-1.5">
                  <span>{creditApproval.authorityLevel}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {new Date(creditApproval.evaluatedAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
              </div>

              {creditApproval.approvedApr !== null && (
                <div className="text-right font-mono-tabular">
                  <div className="text-sm font-semibold text-slate-900">
                    {creditApproval.approvedApr}% APR
                  </div>
                  {creditApproval.estimatedMonthlyPayment !== null && (
                    <div className="text-xs text-slate-500">
                      {formatMoney(creditApproval.estimatedMonthlyPayment)}/mo
                    </div>
                  )}
                </div>
              )}
            </div>

            <p className="text-xs text-slate-700 leading-relaxed">
              {creditApproval.decisionRationale}
            </p>

            {(creditApproval.approvedAmount !== null ||
              creditApproval.approvedTermMonths !== null) && (
              <div className="pt-2.5 border-t border-slate-100 space-y-1 text-xs text-slate-600">
                <div className="flex items-center justify-between gap-2">
                  <span>Committed Loan Terms</span>
                  <span className="font-mono-tabular font-medium text-slate-900">
                    {formatMoney(creditApproval.approvedAmount)}
                    {creditApproval.approvedTermMonths
                      ? ` · ${creditApproval.approvedTermMonths} mo`
                      : ''}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span>Commitment Valid Through</span>
                  <span className="font-mono-tabular text-slate-700">
                    {creditApproval.approvalExpirationDate}
                  </span>
                </div>
              </div>
            )}
          </div>

          <div className="border border-slate-200 rounded-lg divide-y divide-slate-200 bg-white">
            {creditApproval.workflowStages.map((stage) => (
              <div
                key={stage.stage}
                className="px-3.5 py-2.5 flex items-start gap-2.5 text-xs"
              >
                {stage.status === 'completed' ? (
                  <CheckCircle2
                    className="w-3.5 h-3.5 text-[#16A34A] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                ) : stage.status === 'in_progress' ? (
                  <Loader2
                    className="w-3.5 h-3.5 text-[#0F4C81] animate-spin shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                ) : stage.status === 'flagged' ? (
                  <AlertTriangle
                    className="w-3.5 h-3.5 text-[#D97706] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                ) : (
                  <Circle
                    className="w-3.5 h-3.5 text-slate-300 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-slate-900">{stage.label}</div>
                  <div className="text-slate-500 mt-0.5">{stage.summary}</div>
                </div>
              </div>
            ))}
          </div>

          {creditApproval.creditConditions.length > 0 && (
            <div className="border border-slate-200 rounded-lg p-3.5 bg-white space-y-1.5 text-xs">
              <div className="font-semibold text-[#0F4C81]">
                Credit Approval Conditions
              </div>
              <ul className="list-disc pl-4 space-y-0.5 text-slate-700">
                {creditApproval.creditConditions.map((cond) => (
                  <li key={cond}>{cond}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export const SubmitReviewTab: React.FC<SubmitReviewTabProps> = ({
  application,
  isSubmitting,
  isUnsubmitting = false,
  submitError,
  isUnderwriting,
  underwritingError,
  isCreditApproving = false,
  creditApprovalError = null,
  isComplianceRunning = false,
  complianceError = null,
  isRunningDecisionPipeline = false,
  onRunUnderwriting,
  onRunCompliance,
  onRunCreditApproval,
  onRunFullDecisionWorkflow,
  onSubmitApplication,
  onUnsubmitApplication,
  onSelectTab,
}) => {
  const [signatureName, setSignatureName] = useState(
    application.personal.fullName || ''
  );
  const [agreed, setAgreed] = useState(false);
  const [confirmUnsubmit, setConfirmUnsubmit] = useState(false);

  const { metrics, underwriting, compliance, creditApproval } = application;
  const hasMinimumDataForPrecheck = Boolean(
    application.loan.requestedAmount ||
      application.income.annualGrossIncome ||
      application.loan.vehicleMake ||
      metrics.completionPercent > 15
  );
  const anyAgentRunning =
    isRunningDecisionPipeline ||
    isUnderwriting ||
    isComplianceRunning ||
    isCreditApproving ||
    underwriting?.status === 'in_review' ||
    compliance?.status === 'in_review' ||
    creditApproval?.status === 'in_review';

  if (application.status === 'submitted') {
    return (
      <div className="p-5 space-y-6">
        <div className="border border-emerald-200 bg-emerald-50/70 rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2 text-[#16A34A] font-display font-semibold text-base">
            <ShieldCheck className="w-5 h-5" aria-hidden="true" />
            <span>Loan Application Submitted</span>
          </div>
          <p className="text-sm text-slate-700 leading-relaxed">
            Thank you,{' '}
            <span className="font-semibold">{application.signatureName}</span>.
            Your application has been transmitted to Vehicle Financing Personal
            Agent underwriting.
          </p>
          <div className="pt-2 border-t border-emerald-200/70 space-y-1 text-xs text-slate-700 font-mono-tabular">
            <div className="flex justify-between">
              <span className="text-slate-500 font-sans">Reference Code</span>
              <span className="font-semibold text-slate-900">
                {application.referenceCode}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500 font-sans">Confirmation ID</span>
              <span className="font-semibold text-slate-900">
                {application.submissionConfirmationCode}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500 font-sans">Submitted At</span>
              <span>
                {application.submittedAt
                  ? new Date(application.submittedAt).toLocaleString()
                  : '—'}
              </span>
            </div>
          </div>
        </div>

        {onRunFullDecisionWorkflow && (
          <div className="border border-slate-200 rounded-lg p-3.5 bg-white flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="font-display text-xs font-semibold text-slate-900">
                Decision & Compliance Pipeline
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Underwriting · Title, Insurance, Appraisal, KYC, AML/AMC · Credit Approval
              </div>
            </div>
            <button
              type="button"
              onClick={() => void onRunFullDecisionWorkflow()}
              disabled={anyAgentRunning}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0F4C81] hover:bg-[#0c3d68] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {anyAgentRunning ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>
                {anyAgentRunning
                  ? 'Running...'
                  : underwriting || compliance || creditApproval
                  ? 'Re-run All Agents'
                  : 'Run Full Pipeline'}
              </span>
            </button>
          </div>
        )}

        <UnderwritingReportView
          underwriting={underwriting}
          isUnderwriting={isUnderwriting}
          underwritingError={underwritingError}
          isSubmitted={true}
          hasMinimumDataForPrecheck={true}
          onRunUnderwriting={onRunUnderwriting}
        />

        <ComplianceReportView
          compliance={compliance}
          isComplianceRunning={isComplianceRunning}
          complianceError={complianceError}
          isSubmitted={true}
          hasMinimumDataForPrecheck={true}
          onRunCompliance={onRunCompliance}
        />

        <CreditApprovalReportView
          creditApproval={creditApproval}
          isCreditApproving={isCreditApproving}
          creditApprovalError={creditApprovalError}
          isSubmitted={true}
          hasMinimumDataForPrecheck={true}
          onRunCreditApproval={onRunCreditApproval}
        />

        <div className="border-t border-slate-200 pt-5 space-y-3 text-sm">
          <h3 className="font-display text-xs font-semibold text-slate-600">
            Submitted Auto Loan Summary
          </h3>
          <div className="space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-slate-600">Financing Type</span>
              <span className="font-medium text-slate-900">
                {application.loan.loanPurpose}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Vehicle</span>
              <span className="font-medium text-slate-900">
                {[
                  application.loan.vehicleYear,
                  application.loan.vehicleMake,
                  application.loan.vehicleModel,
                ]
                  .filter(Boolean)
                  .join(' ') || '—'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Financed Amount</span>
              <span className="font-mono-tabular font-semibold text-slate-900">
                {formatMoney(application.loan.requestedAmount)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Repayment Term</span>
              <span className="font-mono-tabular text-slate-900">
                {application.loan.termMonths} months
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Indicative APR</span>
              <span className="font-mono-tabular text-slate-900">
                {metrics.estimatedApr}%
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Est. Monthly Payment</span>
              <span className="font-mono-tabular font-semibold text-slate-900">
                {formatMoney(metrics.estimatedMonthlyPayment)}
              </span>
            </div>
          </div>
        </div>

        <div className="space-y-2.5">
          <button
            type="button"
            onClick={() => window.print()}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-slate-800 bg-white border border-slate-200 hover:border-slate-400 rounded-lg transition-colors cursor-pointer"
          >
            <Printer className="w-4 h-4" aria-hidden="true" />
            <span>Print Application & Underwriting Summary</span>
          </button>

          {onUnsubmitApplication && (
            <div className="pt-2 border-t border-slate-200">
              {confirmUnsubmit ? (
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2.5">
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Reopen this application as an unsubmitted draft? Your form fields, verified documents, and chat history will remain saved across sessions.
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={isUnsubmitting}
                      onClick={() => {
                        setConfirmUnsubmit(false);
                        void onUnsubmitApplication();
                      }}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-[#0F4C81] hover:bg-[#0c3d68] disabled:opacity-50 rounded-md transition-colors cursor-pointer"
                    >
                      {isUnsubmitting ? 'Reopening...' : 'Confirm Unsubmit'}
                    </button>
                    <button
                      type="button"
                      disabled={isUnsubmitting}
                      onClick={() => setConfirmUnsubmit(false)}
                      className="px-3 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-200 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmUnsubmit(true)}
                  className="w-full py-2 px-3 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-50 border border-transparent hover:border-slate-200 rounded-lg transition-colors cursor-pointer"
                >
                  Unsubmit & Reopen Draft for Editing
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  const checklist = [
    {
      label: 'Personal identity & address',
      complete: metrics.personalComplete,
      actionTab: 'application' as WorkspaceTab,
    },
    {
      label: 'Employment details',
      complete: metrics.employmentComplete,
      actionTab: 'application' as WorkspaceTab,
    },
    {
      label: 'Income & monthly obligations',
      complete: metrics.incomeComplete,
      actionTab: 'application' as WorkspaceTab,
    },
    {
      label: 'Vehicle, loan type & term',
      complete: metrics.loanComplete,
      actionTab: 'application' as WorkspaceTab,
    },
    {
      label: `Required documents verified (${metrics.requiredDocsVerifiedCount}/${metrics.requiredDocsTotalCount})`,
      complete:
        metrics.requiredDocsVerifiedCount === metrics.requiredDocsTotalCount,
      actionTab: 'documents' as WorkspaceTab,
    },
  ];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!metrics.readyToSubmit || !agreed || !signatureName.trim() || isSubmitting) {
      return;
    }
    await onSubmitApplication(signatureName.trim());
  };

  return (
    <div className="p-5 space-y-6">
      <div>
        <h2 className="font-display text-sm font-semibold text-slate-900">
          Review, Underwriting & Submission
        </h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Run an underwriting pre-check or confirm every requirement below to submit
        </p>
      </div>

      {/* Readiness Checklist */}
      <div className="pt-4 border-t border-slate-200 space-y-2.5">
        <h3 className="text-xs font-semibold text-slate-500">Readiness Checklist</h3>
        <ul className="space-y-2">
          {checklist.map((item) => (
            <li
              key={item.label}
              className="flex items-center justify-between gap-3 text-sm"
            >
              <div className="flex items-center gap-2 min-w-0">
                {item.complete ? (
                  <CheckCircle2
                    className="w-4 h-4 text-[#16A34A] shrink-0"
                    aria-hidden="true"
                  />
                ) : (
                  <Circle
                    className="w-4 h-4 text-slate-300 shrink-0"
                    aria-hidden="true"
                  />
                )}
                <span
                  className={
                    item.complete ? 'text-slate-900' : 'text-slate-500'
                  }
                >
                  {item.label}
                </span>
              </div>
              {!item.complete && (
                <button
                  type="button"
                  onClick={() => onSelectTab(item.actionTab)}
                  className="text-xs font-medium text-[#0F4C81] hover:underline shrink-0 cursor-pointer"
                >
                  Complete
                </button>
              )}
            </li>
          ))}
        </ul>
      </div>

      {/* Decision & Compliance Pipeline Orchestrator */}
      {onRunFullDecisionWorkflow && (
        <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50/70 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="font-display text-xs font-semibold text-slate-900">
              Decision & Compliance Pipeline
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Run Underwriting, Compliance (Title/Insurance/Appraisal/KYC/AML), and Credit Approval
            </div>
          </div>
          <button
            type="button"
            onClick={() => void onRunFullDecisionWorkflow()}
            disabled={anyAgentRunning || !hasMinimumDataForPrecheck}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0F4C81] hover:bg-[#0c3d68] disabled:opacity-50 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {anyAgentRunning ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>
              {anyAgentRunning
                ? 'Running...'
                : underwriting || compliance || creditApproval
                ? 'Re-run All Agents'
                : 'Run Full Pipeline'}
            </span>
          </button>
        </div>
      )}

      {/* Pre-Submission Underwriting Agent Pre-Check */}
      <UnderwritingReportView
        underwriting={underwriting}
        isUnderwriting={isUnderwriting}
        underwritingError={underwritingError}
        isSubmitted={false}
        hasMinimumDataForPrecheck={hasMinimumDataForPrecheck}
        onRunUnderwriting={onRunUnderwriting}
      />

      {/* Pre-Submission Conditions & Compliance Check */}
      <ComplianceReportView
        compliance={compliance}
        isComplianceRunning={isComplianceRunning}
        complianceError={complianceError}
        isSubmitted={false}
        hasMinimumDataForPrecheck={hasMinimumDataForPrecheck}
        onRunCompliance={onRunCompliance}
      />

      {/* Pre-Submission Credit Approval Check */}
      <CreditApprovalReportView
        creditApproval={creditApproval}
        isCreditApproving={isCreditApproving}
        creditApprovalError={creditApprovalError}
        isSubmitted={false}
        hasMinimumDataForPrecheck={hasMinimumDataForPrecheck}
        onRunCreditApproval={onRunCreditApproval}
      />

      {/* Summary Table */}
      <div className="pt-4 border-t border-slate-200 space-y-2.5">
        <h3 className="text-xs font-semibold text-slate-500">
          Auto Loan Summary
        </h3>
        <div className="border border-slate-200 rounded-lg divide-y divide-slate-200 text-xs bg-white">
          <div className="px-3.5 py-2.5 flex justify-between gap-4">
            <span className="text-slate-500">Applicant</span>
            <span className="font-medium text-slate-900 text-right">
              {application.personal.fullName || '—'}
            </span>
          </div>
          <div className="px-3.5 py-2.5 flex justify-between gap-4">
            <span className="text-slate-500">Vehicle</span>
            <span className="font-medium text-slate-900 text-right">
              {[
                application.loan.vehicleYear,
                application.loan.vehicleMake,
                application.loan.vehicleModel,
              ]
                .filter(Boolean)
                .join(' ') || '—'}
            </span>
          </div>
          <div className="px-3.5 py-2.5 flex justify-between gap-4">
            <span className="text-slate-500">Employer</span>
            <span className="font-medium text-slate-900 text-right">
              {application.employment.employerName ||
                application.employment.employmentStatus ||
                '—'}
            </span>
          </div>
          <div className="px-3.5 py-2.5 flex justify-between gap-4">
            <span className="text-slate-500">Annual Gross Income</span>
            <span className="font-mono-tabular font-medium text-slate-900">
              {formatMoney(application.income.annualGrossIncome)}
            </span>
          </div>
          <div className="px-3.5 py-2.5 flex justify-between gap-4">
            <span className="text-slate-500">Debt-to-Income Ratio</span>
            <span className="font-mono-tabular font-medium text-slate-900">
              {metrics.dtiRatioPercent !== null
                ? `${metrics.dtiRatioPercent}% (${metrics.dtiAssessment})`
                : '—'}
            </span>
          </div>
          <div className="px-3.5 py-2.5 flex justify-between gap-4">
            <span className="text-slate-500">Financed Amount & Term</span>
            <span className="font-mono-tabular font-semibold text-slate-900">
              {formatMoney(application.loan.requestedAmount)}{' '}
              {application.loan.termMonths
                ? `· ${application.loan.termMonths} mo`
                : ''}
            </span>
          </div>
          <div className="px-3.5 py-2.5 flex justify-between gap-4">
            <span className="text-slate-500">Indicative APR / Payment</span>
            <span className="font-mono-tabular font-semibold text-[#0F4C81]">
              {metrics.estimatedApr !== null ? `${metrics.estimatedApr}%` : '—'} ·{' '}
              {formatMoney(metrics.estimatedMonthlyPayment)}/mo
            </span>
          </div>
        </div>
      </div>

      {/* Electronic Signature & Submit */}
      <form
        onSubmit={handleSubmit}
        className="pt-4 border-t border-slate-200 space-y-4"
      >
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">
            Electronic Signature (Type Full Legal Name)
          </label>
          <input
            type="text"
            value={signatureName}
            onChange={(e) => setSignatureName(e.target.value)}
            placeholder={application.personal.fullName || 'Full Legal Name'}
            disabled={!metrics.readyToSubmit || isSubmitting}
            className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0F4C81] disabled:bg-slate-50"
          />
        </div>

        <label className="flex items-start gap-2.5 text-xs text-slate-600 cursor-pointer">
          <input
            type="checkbox"
            checked={agreed}
            onChange={(e) => setAgreed(e.target.checked)}
            disabled={!metrics.readyToSubmit || isSubmitting}
            className="mt-0.5 rounded border-slate-300 text-[#0F4C81] focus:ring-[#0F4C81]"
          />
          <span>
            I certify that all information and uploaded documents are accurate and
            authorize Vehicle Financing Personal Agent underwriting to evaluate
            my application for credit terms.
          </span>
        </label>

        {submitError && (
          <div
            role="alert"
            className="bg-red-50 border border-red-200 text-red-800 rounded-lg px-3 py-2 text-xs flex items-start gap-2"
          >
            <AlertTriangle className="w-4 h-4 text-[#DC2626] shrink-0" />
            <span>{submitError}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={
            !metrics.readyToSubmit ||
            !agreed ||
            signatureName.trim().length < 2 ||
            isSubmitting
          }
          className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-[#0F4C81] hover:bg-[#0c3d68] disabled:bg-slate-300 disabled:cursor-not-allowed rounded-lg transition-colors cursor-pointer"
        >
          {isSubmitting
            ? 'Submitting to Underwriting...'
            : metrics.readyToSubmit
            ? 'Submit Loan Application'
            : 'Complete Checklist Above to Submit'}
        </button>
      </form>
    </div>
  );
};
