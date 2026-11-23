import React, { useState } from 'react';
import {
  CheckCircle2,
  Circle,
  Printer,
  ShieldCheck,
  AlertTriangle,
} from 'lucide-react';
import type { LoanApplication } from '../types/loan';
import type { WorkspaceTab } from './TopBar';

interface SubmitReviewTabProps {
  application: LoanApplication;
  isSubmitting: boolean;
  submitError: string | null;
  onSubmitApplication: (signatureName: string) => Promise<void>;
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

export const SubmitReviewTab: React.FC<SubmitReviewTabProps> = ({
  application,
  isSubmitting,
  submitError,
  onSubmitApplication,
  onSelectTab,
}) => {
  const [signatureName, setSignatureName] = useState(
    application.personal.fullName || ''
  );
  const [agreed, setAgreed] = useState(false);

  const { metrics } = application;

  if (application.status === 'submitted') {
    return (
      <div className="p-5 space-y-6">
        <div className="border border-emerald-200 bg-emerald-50/70 rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2 text-[#16A34A] font-display font-semibold text-base">
            <ShieldCheck className="w-5 h-5" aria-hidden="true" />
            <span>Loan Application Submitted</span>
          </div>
          <p className="text-sm text-slate-700 leading-relaxed">
            Thank you, <span className="font-semibold">{application.signatureName}</span>.
            Your application has been transmitted to Vehicle Financing Personal Agent underwriting.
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

        <button
          type="button"
          onClick={() => window.print()}
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-slate-800 bg-white border border-slate-200 hover:border-slate-400 rounded-lg transition-colors cursor-pointer"
        >
          <Printer className="w-4 h-4" aria-hidden="true" />
          <span>Print Application Summary</span>
        </button>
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
          Review & Final Submission
        </h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Confirm every requirement below before signing electronically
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
            I certify that all information and uploaded documents are accurate and authorize Vehicle Financing Personal Agent to evaluate my application for credit terms.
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
            ? 'Submitting Application...'
            : metrics.readyToSubmit
            ? 'Submit Loan Application'
            : 'Complete Checklist Above to Submit'}
        </button>
      </form>
    </div>
  );
};
