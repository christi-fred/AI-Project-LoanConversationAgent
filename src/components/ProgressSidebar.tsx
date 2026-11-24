import React from 'react';
import {
  CheckCircle2,
  Circle,
  AlertTriangle,
  Loader2,
  FileCheck2,
  FileUp,
} from 'lucide-react';
import type { DocumentType, LoanApplication } from '../types/loan';
import type { WorkspaceTab } from './TopBar';

interface ProgressSidebarProps {
  application: LoanApplication;
  onSelectSection: (section: 'personal' | 'employment' | 'income' | 'loan') => void;
  onSelectDoc: (docType: DocumentType) => void;
  onSelectTab: (tab: WorkspaceTab) => void;
}

const STATUS_LABELS: Record<LoanApplication['status'], string> = {
  draft: 'Draft Started',
  collecting_details: 'Collecting Details',
  awaiting_documents: 'Awaiting Documents',
  ready_to_submit: 'Ready to Submit',
  submitted: 'Submitted',
  abandoned: 'Abandoned',
};

function formatCurrency(val: number | null): string {
  if (val === null) return '—';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: val % 1 === 0 ? 0 : 2,
  }).format(val);
}

export const ProgressSidebar: React.FC<ProgressSidebarProps> = ({
  application,
  onSelectSection,
  onSelectDoc,
  onSelectTab,
}) => {
  const { metrics, documents } = application;

  const sections = [
    {
      id: 'personal' as const,
      label: 'Personal Details',
      complete: metrics.personalComplete,
      detail: application.personal.fullName || 'Name, contact, address',
    },
    {
      id: 'employment' as const,
      label: 'Employment',
      complete: metrics.employmentComplete,
      detail:
        application.employment.employerName ||
        application.employment.employmentStatus ||
        'Employer, role, tenure',
    },
    {
      id: 'income' as const,
      label: 'Income & Liabilities',
      complete: metrics.incomeComplete,
      detail:
        application.income.annualGrossIncome !== null
          ? `${formatCurrency(application.income.annualGrossIncome)} / yr`
          : 'Annual income & monthly debt',
    },
    {
      id: 'loan' as const,
      label: 'Auto Loan & Vehicle',
      complete: metrics.loanComplete,
      detail:
        application.loan.vehicleMake && application.loan.vehicleModel
          ? `${application.loan.vehicleYear ?? ''} ${application.loan.vehicleMake} ${application.loan.vehicleModel}`.trim()
          : application.loan.requestedAmount !== null
          ? `${formatCurrency(application.loan.requestedAmount)} · ${
              application.loan.termMonths ?? '?'
            } mo`
          : 'Vehicle, loan type, term',
    },
  ];

  const docList = Object.values(documents);

  return (
    <aside className="w-full lg:w-[272px] bg-white border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col justify-between shrink-0 overflow-y-auto">
      <div className="p-5 space-y-6">
        {/* Application Header & Progress */}
        <div>
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span className="font-mono-tabular font-medium text-slate-700">
              {application.referenceCode}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-medium text-slate-700">
              {STATUS_LABELS[application.status]}
            </span>
          </div>

          <div className="mt-3 flex items-baseline justify-between">
            <h2 className="font-display text-sm font-semibold text-slate-900">
              Application Progress
            </h2>
            <span className="font-mono-tabular text-sm font-semibold text-[#0F4C81]">
              {metrics.completionPercent}%
            </span>
          </div>

          <div
            className="mt-2 h-1.5 w-full bg-slate-100 rounded-full overflow-hidden"
            role="progressbar"
            aria-valuenow={metrics.completionPercent}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Loan application completion"
          >
            <div
              className="h-full bg-[#0F4C81] transition-all duration-300"
              style={{ width: `${metrics.completionPercent}%` }}
            />
          </div>
        </div>

        {/* 4 Application Sections */}
        <div className="pt-5 border-t border-slate-200">
          <h3 className="text-xs font-semibold text-slate-500 mb-3">
            Application Sections
          </h3>
          <ul className="space-y-1">
            {sections.map((sec) => (
              <li key={sec.id}>
                <button
                  type="button"
                  onClick={() => {
                    onSelectTab('application');
                    onSelectSection(sec.id);
                  }}
                  className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-slate-50 transition-colors flex items-start gap-2.5 cursor-pointer group"
                >
                  {sec.complete ? (
                    <CheckCircle2
                      className="w-4 h-4 text-[#16A34A] shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                  ) : (
                    <Circle
                      className="w-4 h-4 text-slate-300 group-hover:text-slate-400 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium text-slate-900 truncate">
                        {sec.label}
                      </span>
                      <span
                        className={`text-xs shrink-0 ${
                          sec.complete ? 'text-[#16A34A] font-medium' : 'text-slate-400'
                        }`}
                      >
                        {sec.complete ? 'Complete' : 'Pending'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 truncate mt-0.5">{sec.detail}</p>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </div>

        {/* Document Checklist */}
        <div className="pt-5 border-t border-slate-200">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-xs font-semibold text-slate-500">
              Document Verification
            </h3>
            <span className="font-mono-tabular text-xs font-medium text-slate-600">
              {metrics.requiredDocsVerifiedCount}/{metrics.requiredDocsTotalCount} Verified
            </span>
          </div>

          <ul className="space-y-1">
            {docList.map((doc) => {
              const isInProgress =
                doc.status === 'uploading' ||
                doc.status === 'scanning' ||
                doc.status === 'analyzing';

              let statusText = doc.required ? 'Required' : 'Optional';
              let statusClass = 'text-slate-500';
              if (doc.status === 'uploading') {
                statusText = 'Uploading';
                statusClass = 'text-[#0F4C81] font-medium';
              } else if (doc.status === 'scanning') {
                statusText = 'Scanning';
                statusClass = 'text-[#0F4C81] font-medium';
              } else if (doc.status === 'analyzing') {
                statusText = 'Analyzing';
                statusClass = 'text-[#0F4C81] font-medium';
              } else if (doc.status === 'verified') {
                statusText = 'Verified';
                statusClass = 'text-[#16A34A] font-medium';
              } else if (doc.status === 'needs_review') {
                statusText = 'Needs Review';
                statusClass = 'text-[#D97706] font-medium';
              }

              return (
                <li key={doc.docType}>
                  <button
                    type="button"
                    onClick={() => {
                      onSelectTab('documents');
                      onSelectDoc(doc.docType);
                    }}
                    className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-slate-50 transition-colors flex items-start gap-2.5 cursor-pointer"
                  >
                    {doc.status === 'verified' ? (
                      <FileCheck2
                        className="w-4 h-4 text-[#16A34A] shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                    ) : doc.status === 'needs_review' ? (
                      <AlertTriangle
                        className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                    ) : isInProgress ? (
                      <Loader2
                        className="w-4 h-4 text-[#0F4C81] animate-spin shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                    ) : (
                      <FileUp
                        className="w-4 h-4 text-slate-400 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                    )}

                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-slate-900 truncate">
                        {doc.label}
                      </div>
                      <div className="flex items-center gap-1.5 text-xs mt-0.5">
                        <span className={statusClass}>{statusText}</span>
                        {doc.fileName && (
                          <>
                            <span aria-hidden="true" className="text-slate-300">
                              ·
                            </span>
                            <span className="text-slate-500 truncate">
                              {doc.fileName}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </div>

      {/* Live Financial Snapshot */}
      <div className="p-5 border-t border-slate-200 bg-slate-50/70 space-y-2.5">
        <div className="text-xs font-semibold text-slate-500">
          Indicative Terms Estimate
        </div>
        <div className="flex items-baseline justify-between text-sm">
          <span className="text-slate-600">Est. Monthly Payment</span>
          <span className="font-mono-tabular font-semibold text-slate-900">
            {formatCurrency(metrics.estimatedMonthlyPayment)}
          </span>
        </div>
        <div className="flex items-baseline justify-between text-sm">
          <span className="text-slate-600">Indicative APR</span>
          <span className="font-mono-tabular font-medium text-slate-900">
            {metrics.estimatedApr !== null ? `${metrics.estimatedApr}%` : '—'}
          </span>
        </div>
        <div className="flex items-baseline justify-between text-sm">
          <span className="text-slate-600">Debt-to-Income (DTI)</span>
          <span
            className={`font-mono-tabular font-medium ${
              metrics.dtiAssessment === 'Favorable'
                ? 'text-[#16A34A]'
                : metrics.dtiAssessment === 'Moderate'
                ? 'text-slate-900'
                : metrics.dtiAssessment === 'Elevated'
                ? 'text-[#D97706]'
                : 'text-slate-400'
            }`}
          >
            {metrics.dtiRatioPercent !== null
              ? `${metrics.dtiRatioPercent}% (${metrics.dtiAssessment})`
              : '—'}
          </span>
        </div>
        <div className="flex items-baseline justify-between text-sm">
          <span className="text-slate-600">Loan-to-Value (LTV)</span>
          <span className="font-mono-tabular font-medium text-slate-900">
            {metrics.ltvRatioPercent !== null ? `${metrics.ltvRatioPercent}%` : '—'}
          </span>
        </div>
        {application.underwriting && (
          <div className="pt-2 border-t border-slate-200 flex items-baseline justify-between text-sm gap-2">
            <span className="text-slate-600">Underwriting</span>
            <button
              type="button"
              onClick={() => onSelectTab('submit')}
              className={`font-medium text-right truncate hover:underline cursor-pointer ${
                application.underwriting.status === 'approved'
                  ? 'text-[#15803D]'
                  : application.underwriting.status === 'approved_with_conditions' ||
                    application.underwriting.status === 'in_review'
                  ? 'text-[#0F4C81]'
                  : application.underwriting.status === 'declined'
                  ? 'text-[#DC2626]'
                  : 'text-[#B45309]'
              }`}
            >
              {application.underwriting.decisionLabel}
            </button>
          </div>
        )}
        {application.compliance && (
          <div className="flex items-baseline justify-between text-sm gap-2">
            <span className="text-slate-600">Compliance</span>
            <button
              type="button"
              onClick={() => onSelectTab('submit')}
              className={`font-medium text-right truncate hover:underline cursor-pointer ${
                application.compliance.status === 'cleared'
                  ? 'text-[#15803D]'
                  : application.compliance.status === 'in_review'
                  ? 'text-[#0F4C81]'
                  : application.compliance.status === 'hold'
                  ? 'text-[#DC2626]'
                  : 'text-[#B45309]'
              }`}
            >
              {application.compliance.statusLabel}
            </button>
          </div>
        )}
        {application.creditApproval && (
          <div className="flex items-baseline justify-between text-sm gap-2">
            <span className="text-slate-600">Credit Approval</span>
            <button
              type="button"
              onClick={() => onSelectTab('submit')}
              className={`font-medium text-right truncate hover:underline cursor-pointer ${
                application.creditApproval.status === 'final_approved'
                  ? 'text-[#15803D]'
                  : application.creditApproval.status === 'approved_subject_to_conditions' ||
                    application.creditApproval.status === 'in_review'
                  ? 'text-[#0F4C81]'
                  : application.creditApproval.status === 'declined'
                  ? 'text-[#DC2626]'
                  : 'text-[#B45309]'
              }`}
            >
              {application.creditApproval.decisionLabel}
            </button>
          </div>
        )}
      </div>
    </aside>
  );
};
