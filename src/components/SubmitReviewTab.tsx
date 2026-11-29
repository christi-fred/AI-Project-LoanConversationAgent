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
import {
  APPLICATION_STATUS_LABELS,
  computeApplicationStageBreakdown,
  isSubmittedApplication,
  type AgentStageProgressItem,
  type ApplicationStatus,
  type ClosingProcessingReport,
  type ComplianceReport,
  type CreditApprovalReport,
  type LoanApplication,
  type UnderwritingReport,
  type VehicleVerificationReport,
} from '../types/loan';
import type { WorkspaceTab } from './TopBar';

interface SubmitReviewTabProps {
  application: LoanApplication;
  isSubmitting: boolean;
  isUnsubmitting?: boolean;
  submitError: string | null;
  isUnderwriting: boolean;
  underwritingError: string | null;
  isVehicleVerifying?: boolean;
  vehicleVerificationError?: string | null;
  isCreditApproving?: boolean;
  creditApprovalError?: string | null;
  isComplianceRunning?: boolean;
  complianceError?: string | null;
  isClosingRunning?: boolean;
  closingError?: string | null;
  isSigningClosing?: boolean;
  closingSignError?: string | null;
  isRunningDecisionPipeline?: boolean;
  onRunVehicleVerification?: () => Promise<void>;
  onRunUnderwriting: () => Promise<void>;
  onRunCompliance?: () => Promise<void>;
  onRunCreditApproval?: () => Promise<void>;
  onRunClosingProcessing?: () => Promise<void>;
  onSignClosingDocuments?: (signerName: string) => Promise<void>;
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

function getVehicleVerificationAccent(
  status: VehicleVerificationReport['status']
): string {
  switch (status) {
    case 'verified':
      return 'text-[#15803D]';
    case 'conditional':
    case 'in_review':
      return 'text-[#0F4C81]';
    case 'flagged':
      return 'text-[#DC2626]';
    default:
      return 'text-slate-700';
  }
}

function getClosingAccent(status: ClosingProcessingReport['status']): string {
  switch (status) {
    case 'funded_ready':
      return 'text-[#15803D]';
    case 'ready_for_signature':
    case 'in_review':
      return 'text-[#0F4C81]';
    case 'action_required':
      return 'text-[#B45309]';
    case 'on_hold':
      return 'text-[#DC2626]';
    default:
      return 'text-slate-700';
  }
}

function getStatusTheme(status: ApplicationStatus): {
  cardBorder: string;
  cardBg: string;
  headerText: string;
  barFill: string;
  divider: string;
} {
  switch (status) {
    case 'approved':
    case 'closing_complete':
    case 'submitted':
      return {
        cardBorder: 'border-emerald-200',
        cardBg: 'bg-emerald-50/70',
        headerText: 'text-[#15803D]',
        barFill: 'bg-[#16A34A]',
        divider: 'border-emerald-200/70',
      };
    case 'conditionally_approved':
    case 'underwriting_review':
    case 'compliance_review':
    case 'credit_approval_review':
    case 'closing_review':
    case 'awaiting_closing_signature':
    case 'verifying_vehicle':
    case 'ready_to_submit':
    case 'awaiting_documents':
      return {
        cardBorder: 'border-[#0F4C81]/25',
        cardBg: 'bg-slate-50/90',
        headerText: 'text-[#0F4C81]',
        barFill: 'bg-[#0F4C81]',
        divider: 'border-slate-200',
      };
    case 'manual_review':
    case 'abandoned':
      return {
        cardBorder: 'border-amber-200',
        cardBg: 'bg-amber-50/70',
        headerText: 'text-[#B45309]',
        barFill: 'bg-[#D97706]',
        divider: 'border-amber-200/70',
      };
    case 'declined':
      return {
        cardBorder: 'border-red-200',
        cardBg: 'bg-red-50/70',
        headerText: 'text-[#DC2626]',
        barFill: 'bg-[#DC2626]',
        divider: 'border-red-200/70',
      };
    default:
      return {
        cardBorder: 'border-slate-200',
        cardBg: 'bg-slate-50/70',
        headerText: 'text-slate-800',
        barFill: 'bg-[#0F4C81]',
        divider: 'border-slate-200',
      };
  }
}

const StageStateIcon: React.FC<{ state: AgentStageProgressItem['state'] }> = ({
  state,
}) => {
  if (state === 'completed') {
    return (
      <CheckCircle2
        className="w-3.5 h-3.5 text-[#16A34A] shrink-0 mt-0.5"
        aria-hidden="true"
      />
    );
  }
  if (state === 'in_progress') {
    return (
      <Loader2
        className="w-3.5 h-3.5 text-[#0F4C81] animate-spin shrink-0 mt-0.5"
        aria-hidden="true"
      />
    );
  }
  if (state === 'attention' || state === 'flagged') {
    return (
      <AlertTriangle
        className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
          state === 'flagged' ? 'text-[#DC2626]' : 'text-[#D97706]'
        }`}
        aria-hidden="true"
      />
    );
  }
  return (
    <Circle
      className="w-3.5 h-3.5 text-slate-300 shrink-0 mt-0.5"
      aria-hidden="true"
    />
  );
};

const DecisionSuiteProgressCard: React.FC<{
  application: LoanApplication;
}> = ({ application }) => {
  const breakdown = computeApplicationStageBreakdown(application);
  const isSubmitted = isSubmittedApplication(application);
  const theme = getStatusTheme(breakdown.status);
  const cxStages = breakdown.stages.filter(
    (stage) => stage.agent === 'customer_experience'
  );
  const uwStages = breakdown.stages.filter(
    (stage) => stage.agent === 'underwriting_credit_decisioning'
  );
  const closingStages = breakdown.stages.filter(
    (stage) => stage.agent === 'closing_processing'
  );
  const isActiveStatus =
    breakdown.status === 'verifying_vehicle' ||
    breakdown.status === 'underwriting_review' ||
    breakdown.status === 'compliance_review' ||
    breakdown.status === 'credit_approval_review' ||
    breakdown.status === 'closing_review';

  return (
    <div className="space-y-4">
      <div
        className={`border ${theme.cardBorder} ${theme.cardBg} rounded-xl p-4 space-y-3`}
      >
        <div className="flex items-center justify-between gap-2">
          <div
            className={`flex items-center gap-2 ${theme.headerText} font-display font-semibold text-sm`}
          >
            {isActiveStatus ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
            ) : breakdown.status === 'declined' || breakdown.status === 'manual_review' ? (
              <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            ) : (
              <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
            )}
            <span>{APPLICATION_STATUS_LABELS[breakdown.status]}</span>
          </div>
          <span className="font-mono-tabular text-xs font-semibold text-slate-900">
            {breakdown.completionPercent}% Complete
          </span>
        </div>

        <div className="space-y-1.5">
          <div className="h-2 bg-white/90 border border-slate-200/80 rounded-sm overflow-hidden">
            <div
              className={`h-full ${theme.barFill} transition-all duration-300`}
              style={{ width: `${breakdown.completionPercent}%` }}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-slate-600 font-mono-tabular">
            <span>
              CX: {breakdown.customerExperienceEarned}% / 70%
            </span>
            <span>
              UW & Credit: {breakdown.underwritingEarned}% / 15%
            </span>
            <span>
              Closing: {breakdown.closingEarned}% / 15%
            </span>
          </div>
        </div>

        {isSubmitted && (
          <>
            <p className="text-xs text-slate-700 leading-relaxed">
              Thank you,{' '}
              <span className="font-semibold">
                {application.signatureName || application.personal.fullName || 'Applicant'}
              </span>
              . Your application has been transmitted through underwriting,
              credit decisioning, and closing preparation.
            </p>
            <div
              className={`pt-2 border-t ${theme.divider} space-y-1 text-xs text-slate-700 font-mono-tabular`}
            >
              <div className="flex justify-between">
                <span className="text-slate-500 font-sans">Reference Code</span>
                <span className="font-semibold text-slate-900">
                  {application.referenceCode}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 font-sans">Confirmation ID</span>
                <span className="font-semibold text-slate-900">
                  {application.submissionConfirmationCode || '—'}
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
          </>
        )}
      </div>

      {/* Agent Stage Progress Breakdown (0–70% CX + 70–85% UW & Credit + 85–100% Closing) */}
      <div className="border border-slate-200 rounded-lg bg-white overflow-hidden">
        <div className="px-3.5 py-2.5 bg-slate-50/80 border-b border-slate-200 flex items-center justify-between gap-2">
          <span className="font-display text-xs font-semibold text-slate-800">
            Customer Experience Agent (0–70%)
          </span>
          <span className="font-mono-tabular text-xs font-semibold text-[#0F4C81]">
            {breakdown.customerExperienceEarned}% / 70%
          </span>
        </div>
        <div className="divide-y divide-slate-100">
          {cxStages.map((stage) => (
            <div
              key={stage.id}
              className="px-3.5 py-2.5 flex items-start justify-between gap-3 text-xs"
            >
              <div className="flex items-start gap-2 min-w-0">
                <StageStateIcon state={stage.state} />
                <div className="min-w-0">
                  <div className="font-medium text-slate-900">{stage.label}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {stage.statusText}
                  </div>
                </div>
              </div>
              <span className="font-mono-tabular text-[11px] font-semibold text-slate-700 shrink-0">
                {stage.earnedPercent}% / {stage.weightPercent}%
              </span>
            </div>
          ))}
        </div>

        <div className="px-3.5 py-2.5 bg-slate-50/80 border-y border-slate-200 flex items-center justify-between gap-2">
          <span className="font-display text-xs font-semibold text-slate-800">
            Underwriting & Credit Decisioning Agent (70–85%)
          </span>
          <span className="font-mono-tabular text-xs font-semibold text-[#0F4C81]">
            {breakdown.underwritingEarned}% / 15%
          </span>
        </div>
        <div className="divide-y divide-slate-100">
          {uwStages.map((stage) => (
            <div
              key={stage.id}
              className="px-3.5 py-2.5 flex items-start justify-between gap-3 text-xs"
            >
              <div className="flex items-start gap-2 min-w-0">
                <StageStateIcon state={stage.state} />
                <div className="min-w-0">
                  <div className="font-medium text-slate-900">{stage.label}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {stage.statusText}
                  </div>
                </div>
              </div>
              <span className="font-mono-tabular text-[11px] font-semibold text-slate-700 shrink-0">
                {stage.earnedPercent}% / {stage.weightPercent}%
              </span>
            </div>
          ))}
        </div>

        <div className="px-3.5 py-2.5 bg-slate-50/80 border-y border-slate-200 flex items-center justify-between gap-2">
          <span className="font-display text-xs font-semibold text-slate-800">
            Closing & Processing Agent (85–100%)
          </span>
          <span className="font-mono-tabular text-xs font-semibold text-[#0F4C81]">
            {breakdown.closingEarned}% / 15%
          </span>
        </div>
        <div className="divide-y divide-slate-100">
          {closingStages.map((stage) => (
            <div
              key={stage.id}
              className="px-3.5 py-2.5 flex items-start justify-between gap-3 text-xs"
            >
              <div className="flex items-start gap-2 min-w-0">
                <StageStateIcon state={stage.state} />
                <div className="min-w-0">
                  <div className="font-medium text-slate-900">{stage.label}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {stage.statusText}
                  </div>
                </div>
              </div>
              <span className="font-mono-tabular text-[11px] font-semibold text-slate-700 shrink-0">
                {stage.earnedPercent}% / {stage.weightPercent}%
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

const VehicleVerificationReportView: React.FC<{
  vehicleVerification?: VehicleVerificationReport;
  isVehicleVerifying: boolean;
  vehicleVerificationError: string | null;
  isSubmitted: boolean;
  hasMinimumDataForPrecheck: boolean;
  onRunVehicleVerification?: () => Promise<void>;
}> = ({
  vehicleVerification,
  isVehicleVerifying,
  vehicleVerificationError,
  isSubmitted,
  hasMinimumDataForPrecheck,
  onRunVehicleVerification,
}) => {
  const isRunning =
    isVehicleVerifying || vehicleVerification?.status === 'in_review';

  return (
    <div className="pt-4 border-t border-slate-200 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-display text-xs font-semibold text-slate-800">
            Customer Experience Agent · Vehicle & Collateral Verification
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            VIN validation, Carfax/AutoCheck history, NADA/KBB/Black Book valuation, title & odometer
          </p>
        </div>

        {onRunVehicleVerification && (
          <button
            type="button"
            onClick={() => void onRunVehicleVerification()}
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
                ? 'Verifying...'
                : vehicleVerification
                ? 'Re-run Vehicle Check'
                : 'Run Vehicle Check'}
            </span>
          </button>
        )}
      </div>

      {vehicleVerificationError && (
        <div
          role="alert"
          className="bg-red-50 border border-red-200 text-red-800 rounded-lg px-3 py-2 text-xs flex items-start gap-2"
        >
          <AlertTriangle
            className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <span>{vehicleVerificationError}</span>
        </div>
      )}

      {!vehicleVerification ? (
        <div className="border border-slate-200 rounded-lg p-4 bg-slate-50/70 text-xs text-slate-600 leading-relaxed">
          {hasMinimumDataForPrecheck
            ? 'Run the Vehicle & Collateral Verification agent to validate the 17-character VIN, review Carfax/AutoCheck history, benchmark NADA/Kelley Blue Book/Black Book values, verify ownership & title status, inspect odometer records, and screen for salvage, rebuilt, or branded titles.'
            : 'Provide vehicle make, model, year, or VIN details to run collateral verification.'}
        </div>
      ) : (
        <div className="space-y-4">
          {/* Status Summary */}
          <div className="border border-slate-200 rounded-lg p-4 bg-white space-y-2.5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div
                className={`font-display text-sm font-semibold ${getVehicleVerificationAccent(
                  vehicleVerification.status
                )}`}
              >
                {vehicleVerification.statusLabel}
              </div>
              <div className="text-xs text-slate-500 font-mono-tabular flex flex-wrap items-center gap-1.5">
                {vehicleVerification.vinValidated && (
                  <>
                    <span className="font-semibold text-slate-800">
                      VIN {vehicleVerification.vinValidated}
                    </span>
                    <span aria-hidden="true">·</span>
                  </>
                )}
                <span
                  className={
                    vehicleVerification.titleBrandStatus === 'Clean Title'
                      ? 'font-semibold text-[#15803D]'
                      : vehicleVerification.titleBrandStatus ===
                        'Branded / Salvage / Rebuilt Risk'
                      ? 'font-semibold text-[#DC2626]'
                      : 'font-semibold text-[#B45309]'
                  }
                >
                  {vehicleVerification.titleBrandStatus}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {new Date(vehicleVerification.evaluatedAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </div>
            </div>

            <p className="text-xs text-slate-700 leading-relaxed">
              {vehicleVerification.summary}
            </p>
          </div>

          {/* 3-Guide Market Valuation Benchmark */}
          <div className="border border-slate-200 rounded-lg bg-white overflow-hidden">
            <div className="grid grid-cols-3 divide-x divide-slate-200 text-xs">
              <div className="p-3">
                <div className="text-slate-500">NADA Guide</div>
                <div className="font-mono-tabular font-semibold text-slate-900 mt-0.5">
                  {formatMoney(vehicleVerification.valuation.nadaValue)}
                </div>
              </div>
              <div className="p-3">
                <div className="text-slate-500">Kelley Blue Book</div>
                <div className="font-mono-tabular font-semibold text-slate-900 mt-0.5">
                  {formatMoney(vehicleVerification.valuation.kbbValue)}
                </div>
              </div>
              <div className="p-3">
                <div className="text-slate-500">Black Book</div>
                <div className="font-mono-tabular font-semibold text-slate-900 mt-0.5">
                  {formatMoney(vehicleVerification.valuation.blackBookValue)}
                </div>
              </div>
            </div>
            <div className="px-3.5 py-2.5 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-600">
                Consensus Value:{' '}
                <span className="font-mono-tabular font-semibold text-slate-900">
                  {formatMoney(vehicleVerification.valuation.consensusValue)}
                </span>
              </span>
              <span className="text-slate-600">
                Verified LTV:{' '}
                <span className="font-mono-tabular font-semibold text-[#0F4C81]">
                  {vehicleVerification.valuation.verifiedLtvPercent !== null
                    ? `${vehicleVerification.valuation.verifiedLtvPercent}%`
                    : '—'}
                </span>
              </span>
            </div>
            {vehicleVerification.valuation.sourceNotes && (
              <div className="px-3.5 py-2 border-t border-slate-200 text-[11px] text-slate-500 leading-relaxed">
                {vehicleVerification.valuation.sourceNotes}
              </div>
            )}
          </div>

          {/* Workflow Stages */}
          <div className="border border-slate-200 rounded-lg divide-y divide-slate-200 bg-white">
            {vehicleVerification.workflowStages.map((stage) => (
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

          {/* 6 Collateral & Vehicle Verification Checks */}
          {vehicleVerification.checks.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-500">
                Collateral Verification Checks (VIN · History · Valuation · Title · Odometer · Brand)
              </div>
              <div className="border border-slate-200 rounded-lg divide-y divide-slate-200 bg-white">
                {vehicleVerification.checks.map((item) => (
                  <div key={item.id} className="px-3.5 py-3 space-y-1 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-900">
                        {item.label}
                      </span>
                      <span
                        className={`font-semibold shrink-0 ${
                          item.status === 'pass'
                            ? 'text-[#15803D]'
                            : item.status === 'attention'
                            ? 'text-[#B45309]'
                            : 'text-[#DC2626]'
                        }`}
                      >
                        {item.status === 'pass'
                          ? 'Pass'
                          : item.status === 'attention'
                          ? 'Attention'
                          : 'Flagged'}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                      <span className="text-slate-700">{item.observedValue}</span>
                      <span className="font-mono-tabular text-slate-500">
                        {item.sourceSystem}
                        {item.referenceCode ? ` · ${item.referenceCode}` : ''}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 leading-relaxed">
                      {item.detailSummary}
                    </p>
                    {item.requiredAction &&
                      item.requiredAction !== 'None' &&
                      item.status !== 'pass' && (
                        <p className="text-[11px] font-medium text-[#B45309]">
                          Required: {item.requiredAction}
                        </p>
                      )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Collateral Conditions */}
          {vehicleVerification.conditions.length > 0 && (
            <div className="border border-slate-200 rounded-lg p-3.5 bg-white space-y-1.5 text-xs">
              <div className="font-semibold text-[#B45309]">
                Vehicle & Collateral Verification Conditions
              </div>
              <ul className="list-disc pl-4 space-y-0.5 text-slate-700">
                {vehicleVerification.conditions.map((cond) => (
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
            Underwriting & Credit Decisioning Agent · Underwriting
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
            Underwriting & Credit Decisioning Agent · Compliance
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
            Underwriting & Credit Decisioning Agent · Credit Approval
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

const ClosingProcessingReportView: React.FC<{
  closing?: ClosingProcessingReport;
  defaultSignerName: string;
  isClosingRunning: boolean;
  closingError: string | null;
  isSigningClosing: boolean;
  closingSignError: string | null;
  isSubmitted: boolean;
  hasMinimumDataForPrecheck: boolean;
  onRunClosingProcessing?: () => Promise<void>;
  onSignClosingDocuments?: (signerName: string) => Promise<void>;
}> = ({
  closing,
  defaultSignerName,
  isClosingRunning,
  closingError,
  isSigningClosing,
  closingSignError,
  isSubmitted,
  hasMinimumDataForPrecheck,
  onRunClosingProcessing,
  onSignClosingDocuments,
}) => {
  const [closingSignerName, setClosingSignerName] = useState(defaultSignerName);
  const [closingAgreed, setClosingAgreed] = useState(false);

  const isRunning = isClosingRunning || closing?.status === 'in_review';
  const effectiveSignerName = closingSignerName || defaultSignerName;

  const handleSignSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (
      !onSignClosingDocuments ||
      !closingAgreed ||
      effectiveSignerName.trim().length < 2 ||
      isSigningClosing
    ) {
      return;
    }
    await onSignClosingDocuments(effectiveSignerName.trim());
  };

  return (
    <div className="pt-4 border-t border-slate-200 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-display text-xs font-semibold text-slate-800">
            Closing & Processing Agent · Contract, Fees & Funding
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Final conditions, fee & tax calculation, lienholder ELT, contract, loan agreement, funding package & customer sign
          </p>
        </div>

        {onRunClosingProcessing && (
          <button
            type="button"
            onClick={() => void onRunClosingProcessing()}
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
                ? 'Preparing...'
                : closing
                ? 'Re-run Closing'
                : 'Run Closing & Processing'}
            </span>
          </button>
        )}
      </div>

      {closingError && (
        <div
          role="alert"
          className="bg-red-50 border border-red-200 text-red-800 rounded-lg px-3 py-2 text-xs flex items-start gap-2"
        >
          <AlertTriangle
            className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <span>{closingError}</span>
        </div>
      )}

      {!closing ? (
        <div className="border border-slate-200 rounded-lg p-4 bg-slate-50/70 text-xs text-slate-600 leading-relaxed">
          {hasMinimumDataForPrecheck
            ? 'Closing & Processing runs automatically once Credit Approval is issued to calculate fees and taxes, verify lienholder ELT, prepare the contract and loan agreement, assemble the funding package, and capture customer closing signature.'
            : 'Provide basic vehicle, loan amount, or income details before preparing a closing package.'}
        </div>
      ) : (
        <div className="space-y-4">
          {/* Status Summary */}
          <div className="border border-slate-200 rounded-lg p-4 bg-white space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="space-y-0.5">
                <div
                  className={`font-display text-sm font-semibold ${getClosingAccent(
                    closing.status
                  )}`}
                >
                  {closing.statusLabel}
                </div>
                <div className="text-xs text-slate-500 flex flex-wrap items-center gap-1.5 font-mono-tabular">
                  <span>{closing.contractSummary.contractNumber}</span>
                  <span aria-hidden="true">·</span>
                  <span>{closing.loanAgreement.agreementId}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {new Date(closing.evaluatedAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
              </div>

              <div className="text-right font-mono-tabular">
                <div className="text-sm font-semibold text-slate-900">
                  {formatMoney(closing.fundingPackage.netFundingAmount)}
                </div>
                <div className="text-xs text-slate-500">
                  Net Funding Amount
                </div>
              </div>
            </div>

            <p className="text-xs text-slate-700 leading-relaxed">
              {closing.summary}
            </p>
          </div>

          {/* Contract & Loan Agreement */}
          <div className="border border-slate-200 rounded-lg bg-white divide-y divide-slate-200 text-xs">
            <div className="px-3.5 py-2.5 bg-slate-50/70 flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-800">
                Contract & Loan Agreement
              </span>
              <span className="font-mono-tabular text-slate-600">
                {closing.contractSummary.contractType}
              </span>
            </div>
            <div className="px-3.5 py-3 grid grid-cols-2 gap-x-4 gap-y-2">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Principal</span>
                <span className="font-mono-tabular font-medium text-slate-900">
                  {formatMoney(closing.loanAgreement.principalAmount)}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">APR / Term</span>
                <span className="font-mono-tabular font-medium text-slate-900">
                  {closing.loanAgreement.aprPercent}% ·{' '}
                  {closing.loanAgreement.termMonths} mo
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Monthly Payment</span>
                <span className="font-mono-tabular font-semibold text-[#0F4C81]">
                  {formatMoney(closing.loanAgreement.monthlyPayment)}/mo
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">1st Payment Due</span>
                <span className="font-mono-tabular text-slate-900">
                  {closing.loanAgreement.firstPaymentDueDate}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Finance Charge</span>
                <span className="font-mono-tabular text-slate-900">
                  {formatMoney(
                    closing.loanAgreement.truthInLendingSummary.financeCharge
                  )}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Total of Payments</span>
                <span className="font-mono-tabular font-medium text-slate-900">
                  {formatMoney(
                    closing.loanAgreement.truthInLendingSummary.totalOfPayments
                  )}
                </span>
              </div>
            </div>
            {closing.contractSummary.keyClauses.length > 0 && (
              <div className="px-3.5 py-2.5 space-y-1">
                <div className="text-[11px] font-semibold text-slate-500">
                  Key Contract Clauses
                </div>
                <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-slate-600">
                  {closing.contractSummary.keyClauses.map((clause) => (
                    <li key={clause}>{clause}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* Fee & Tax Calculations */}
          <div className="border border-slate-200 rounded-lg bg-white divide-y divide-slate-200 text-xs">
            <div className="px-3.5 py-2.5 bg-slate-50/70 flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-800">
                Fee & Tax Calculations
              </span>
              <span className="font-mono-tabular font-semibold text-slate-900">
                Total: {formatMoney(closing.feeAndTaxBreakdown.totalFeesAndTaxes)}
              </span>
            </div>
            <div className="px-3.5 py-3 space-y-1.5">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Vehicle Price</span>
                <span className="font-mono-tabular text-slate-900">
                  {formatMoney(closing.feeAndTaxBreakdown.vehiclePrice)}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">
                  Est. Sales Tax (
                  {closing.feeAndTaxBreakdown.estimatedSalesTaxRatePercent}%)
                </span>
                <span className="font-mono-tabular text-slate-900">
                  {formatMoney(
                    closing.feeAndTaxBreakdown.estimatedSalesTaxAmount
                  )}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Doc & Title / DMV Fee</span>
                <span className="font-mono-tabular text-slate-900">
                  {formatMoney(closing.feeAndTaxBreakdown.docAndTitleFee)}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">ELT Lien Filing Fee</span>
                <span className="font-mono-tabular text-slate-900">
                  {formatMoney(closing.feeAndTaxBreakdown.lienFilingFee)}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Loan Origination Fee</span>
                <span className="font-mono-tabular text-[#15803D] font-medium">
                  {formatMoney(closing.feeAndTaxBreakdown.loanOriginationFee)}
                </span>
              </div>
              <p className="pt-1.5 border-t border-slate-100 text-[11px] text-slate-500">
                {closing.feeAndTaxBreakdown.taxJurisdictionNote}
              </p>
            </div>
          </div>

          {/* Lienholder Verification & Funding Package */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="border border-slate-200 rounded-lg p-3.5 bg-white space-y-1.5 text-xs">
              <div className="font-semibold text-slate-800">
                Lienholder Verification
              </div>
              <div className="font-medium text-slate-900">
                {closing.lienholder.lienholderName}
              </div>
              <div className="text-[11px] font-mono-tabular text-slate-600">
                ELT: {closing.lienholder.eltCode} · {closing.lienholder.lienPosition}
              </div>
              <div className="text-[11px] text-slate-600">
                {closing.lienholder.filingMethod}
              </div>
              <div className="text-[11px] text-slate-500">
                {closing.lienholder.lienholderAddress}
              </div>
            </div>

            <div className="border border-slate-200 rounded-lg p-3.5 bg-white space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-800">
                  Funding Package
                </span>
                <span className="font-mono-tabular text-[11px] text-[#0F4C81] font-semibold">
                  {closing.fundingPackage.packageId}
                </span>
              </div>
              <div className="text-[11px] text-slate-700">
                {closing.fundingPackage.disbursementMethod} ·{' '}
                {closing.fundingPackage.payeeName}
              </div>
              <div className="text-[11px] text-slate-600">
                Status:{' '}
                <span className="font-semibold text-slate-900">
                  {closing.fundingPackage.fundingStatus === 'ready_to_disburse'
                    ? 'Ready to Disburse'
                    : closing.fundingPackage.fundingStatus === 'pending_signature'
                    ? 'Pending Customer Signature'
                    : 'On Hold'}
                </span>
              </div>
              <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-slate-500 pt-1">
                {closing.fundingPackage.includedDocuments.map((doc) => (
                  <li key={doc}>{doc}</li>
                ))}
              </ul>
            </div>
          </div>

          {/* Workflow Stages */}
          <div className="border border-slate-200 rounded-lg divide-y divide-slate-200 bg-white">
            {closing.workflowStages.map((stage) => (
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

          {/* 9 Closing & Processing Checks */}
          {closing.checks.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-500">
                Closing & Processing Checklist (9 Functions)
              </div>
              <div className="border border-slate-200 rounded-lg divide-y divide-slate-200 bg-white">
                {closing.checks.map((item) => (
                  <div key={item.id} className="px-3.5 py-2.5 space-y-1 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-900">
                        {item.label}
                      </span>
                      <span
                        className={`font-semibold shrink-0 ${
                          item.status === 'completed'
                            ? 'text-[#15803D]'
                            : item.status === 'pending_signature'
                            ? 'text-[#0F4C81]'
                            : item.status === 'action_required'
                            ? 'text-[#B45309]'
                            : 'text-[#DC2626]'
                        }`}
                      >
                        {item.status === 'completed'
                          ? 'Completed'
                          : item.status === 'pending_signature'
                          ? 'Awaiting Signature'
                          : item.status === 'action_required'
                          ? 'Action Required'
                          : 'On Hold'}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                      <span className="text-slate-700">{item.observedValue}</span>
                      {item.referenceCode && (
                        <span className="font-mono-tabular text-slate-500">
                          Ref: {item.referenceCode}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-600 leading-relaxed">
                      {item.detailSummary}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {closing.remainingConditions.length > 0 && (
            <div className="border border-slate-200 rounded-lg p-3.5 bg-white space-y-1.5 text-xs">
              <div className="font-semibold text-[#B45309]">
                Remaining Closing Conditions
              </div>
              <ul className="list-disc pl-4 space-y-0.5 text-slate-700">
                {closing.remainingConditions.map((cond) => (
                  <li key={cond}>{cond}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Customer Document Sign */}
          {closing.status !== 'on_hold' && (
            <div className="border border-slate-200 rounded-lg p-4 bg-slate-50/70 space-y-3">
              <div className="font-display text-xs font-semibold text-slate-900">
                Customer Document Sign · Retail Installment Contract & TILA Disclosure
              </div>

              {closing.customerSignature.signed ? (
                <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 space-y-1.5 text-xs">
                  <div className="flex items-center gap-2 font-semibold text-[#15803D]">
                    <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Closing Documents Executed</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 text-[11px] text-slate-700">
                    <div>
                      Signed by:{' '}
                      <span className="font-semibold text-slate-900">
                        {closing.customerSignature.signerName}
                      </span>
                    </div>
                    <div className="font-mono-tabular">
                      Audit ID: {closing.customerSignature.signingAuditId || '—'}
                    </div>
                    <div>
                      Method: {closing.customerSignature.signatureMethod}
                    </div>
                    <div className="font-mono-tabular">
                      Signed:{' '}
                      {closing.customerSignature.signedAt
                        ? new Date(closing.customerSignature.signedAt).toLocaleString()
                        : '—'}
                    </div>
                  </div>
                </div>
              ) : isSubmitted && onSignClosingDocuments ? (
                <form onSubmit={handleSignSubmit} className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Borrower E-Signature (Type Full Legal Name)
                    </label>
                    <input
                      type="text"
                      value={effectiveSignerName}
                      onChange={(e) => setClosingSignerName(e.target.value)}
                      placeholder={defaultSignerName || 'Full Legal Name'}
                      disabled={isSigningClosing}
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0F4C81] disabled:bg-slate-50"
                    />
                  </div>

                  <label className="flex items-start gap-2 text-xs text-slate-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={closingAgreed}
                      onChange={(e) => setClosingAgreed(e.target.checked)}
                      disabled={isSigningClosing}
                      className="mt-0.5 rounded border-slate-300 text-[#0F4C81] focus:ring-[#0F4C81]"
                    />
                    <span>
                      I accept the Truth-in-Lending disclosures, fee & tax
                      itemization, lienholder assignment, and Promissory Note /
                      Loan Agreement terms above.
                    </span>
                  </label>

                  {closingSignError && (
                    <div
                      role="alert"
                      className="bg-red-50 border border-red-200 text-red-800 rounded-lg px-3 py-2 text-xs flex items-start gap-2"
                    >
                      <AlertTriangle className="w-4 h-4 text-[#DC2626] shrink-0" />
                      <span>{closingSignError}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={
                      !closingAgreed ||
                      effectiveSignerName.trim().length < 2 ||
                      isSigningClosing
                    }
                    className="w-full py-2 px-3 text-xs font-semibold text-white bg-[#15803D] hover:bg-[#166534] disabled:bg-slate-300 disabled:cursor-not-allowed rounded-lg transition-colors cursor-pointer"
                  >
                    {isSigningClosing
                      ? 'Executing Closing Package...'
                      : 'Sign & Execute Closing Documents'}
                  </button>
                </form>
              ) : (
                <p className="text-xs text-slate-600">
                  Customer closing e-signature becomes active once the loan
                  application is submitted.
                </p>
              )}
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
  isVehicleVerifying = false,
  vehicleVerificationError = null,
  isCreditApproving = false,
  creditApprovalError = null,
  isComplianceRunning = false,
  complianceError = null,
  isClosingRunning = false,
  closingError = null,
  isSigningClosing = false,
  closingSignError = null,
  isRunningDecisionPipeline = false,
  onRunVehicleVerification,
  onRunUnderwriting,
  onRunCompliance,
  onRunCreditApproval,
  onRunClosingProcessing,
  onSignClosingDocuments,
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

  const {
    metrics,
    vehicleVerification,
    underwriting,
    compliance,
    creditApproval,
    closing,
  } = application;
  const hasMinimumDataForPrecheck = Boolean(
    application.loan.requestedAmount ||
      application.income.annualGrossIncome ||
      application.loan.vehicleMake ||
      application.loan.vehicleVin ||
      metrics.completionPercent > 15
  );
  const anyAgentRunning =
    isRunningDecisionPipeline ||
    isVehicleVerifying ||
    isUnderwriting ||
    isComplianceRunning ||
    isCreditApproving ||
    isClosingRunning ||
    vehicleVerification?.status === 'in_review' ||
    underwriting?.status === 'in_review' ||
    compliance?.status === 'in_review' ||
    creditApproval?.status === 'in_review' ||
    closing?.status === 'in_review';

  if (isSubmittedApplication(application)) {
    return (
      <div className="p-5 space-y-6">
        <DecisionSuiteProgressCard application={application} />

        {onRunFullDecisionWorkflow && (
          <div className="border border-slate-200 rounded-lg p-3.5 bg-white flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="font-display text-xs font-semibold text-slate-900">
                Decision, Compliance & Closing Pipeline
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Vehicle & Collateral · Underwriting · Compliance · Credit Approval · Closing & Processing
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
                  : vehicleVerification ||
                    underwriting ||
                    compliance ||
                    creditApproval ||
                    closing
                  ? 'Re-run All Agents'
                  : 'Run Full Pipeline'}
              </span>
            </button>
          </div>
        )}

        <VehicleVerificationReportView
          vehicleVerification={vehicleVerification}
          isVehicleVerifying={isVehicleVerifying}
          vehicleVerificationError={vehicleVerificationError}
          isSubmitted={true}
          hasMinimumDataForPrecheck={true}
          onRunVehicleVerification={onRunVehicleVerification}
        />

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

        <ClosingProcessingReportView
          closing={closing}
          defaultSignerName={
            application.signatureName || application.personal.fullName || ''
          }
          isClosingRunning={isClosingRunning}
          closingError={closingError}
          isSigningClosing={isSigningClosing}
          closingSignError={closingSignError}
          isSubmitted={true}
          hasMinimumDataForPrecheck={true}
          onRunClosingProcessing={onRunClosingProcessing}
          onSignClosingDocuments={onSignClosingDocuments}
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
            {application.loan.vehicleVin && (
              <div className="flex justify-between">
                <span className="text-slate-600">VIN</span>
                <span className="font-mono-tabular font-medium text-slate-900">
                  {application.loan.vehicleVin}
                </span>
              </div>
            )}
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
          {application.autoSubmitSuppressed
            ? 'Your draft is reopened for editing—run checks or sign below whenever you are ready to resubmit'
            : 'Once all sections and documents are complete, the Customer Experience Agent automatically verifies the vehicle, submits your application, and runs Underwriting & Credit Decisioning'}
        </p>
      </div>

      <DecisionSuiteProgressCard application={application} />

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

      {/* Decision, Compliance & Closing Pipeline Orchestrator */}
      {onRunFullDecisionWorkflow && (
        <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50/70 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="font-display text-xs font-semibold text-slate-900">
              Decision, Compliance & Closing Pipeline
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Run Vehicle & Collateral, Underwriting, Compliance, Credit Approval, and Closing & Processing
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
                : vehicleVerification ||
                  underwriting ||
                  compliance ||
                  creditApproval ||
                  closing
                ? 'Re-run All Agents'
                : 'Run Full Pipeline'}
            </span>
          </button>
        </div>
      )}

      {/* Pre-Submission Vehicle & Collateral Verification Agent */}
      <VehicleVerificationReportView
        vehicleVerification={vehicleVerification}
        isVehicleVerifying={isVehicleVerifying}
        vehicleVerificationError={vehicleVerificationError}
        isSubmitted={false}
        hasMinimumDataForPrecheck={hasMinimumDataForPrecheck}
        onRunVehicleVerification={onRunVehicleVerification}
      />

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

      {/* Pre-Submission Closing & Processing Preview */}
      <ClosingProcessingReportView
        closing={closing}
        defaultSignerName={
          application.signatureName || application.personal.fullName || ''
        }
        isClosingRunning={isClosingRunning}
        closingError={closingError}
        isSigningClosing={isSigningClosing}
        closingSignError={closingSignError}
        isSubmitted={false}
        hasMinimumDataForPrecheck={hasMinimumDataForPrecheck}
        onRunClosingProcessing={onRunClosingProcessing}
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
          {application.loan.vehicleVin && (
            <div className="px-3.5 py-2.5 flex justify-between gap-4">
              <span className="text-slate-500">VIN</span>
              <span className="font-mono-tabular font-medium text-slate-900 text-right">
                {application.loan.vehicleVin}
              </span>
            </div>
          )}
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
