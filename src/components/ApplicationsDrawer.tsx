import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  APPLICATION_STATUS_LABELS,
  type ApplicationStatus,
  type LoanApplicationSummary,
} from '../types/loan';

interface ApplicationsDrawerProps {
  isOpen: boolean;
  currentApplicationId: string;
  applications: LoanApplicationSummary[];
  counts: { total: number; complete: number; incomplete: number };
  isLoading: boolean;
  onRefresh: () => void;
  onSelectApplication: (app: LoanApplicationSummary) => void;
  onDeleteApplication: (id: string) => void;
  onClose: () => void;
}

type FilterTab = 'all' | 'incomplete' | 'complete';

const STATUS_META: Record<
  ApplicationStatus,
  { label: string; colorClass: string }
> = {
  draft: { label: APPLICATION_STATUS_LABELS.draft, colorClass: 'text-slate-500' },
  collecting_details: {
    label: APPLICATION_STATUS_LABELS.collecting_details,
    colorClass: 'text-slate-700',
  },
  awaiting_documents: {
    label: APPLICATION_STATUS_LABELS.awaiting_documents,
    colorClass: 'text-[#0F4C81]',
  },
  verifying_vehicle: {
    label: APPLICATION_STATUS_LABELS.verifying_vehicle,
    colorClass: 'text-[#0F4C81]',
  },
  ready_to_submit: {
    label: APPLICATION_STATUS_LABELS.ready_to_submit,
    colorClass: 'text-[#0F4C81]',
  },
  submitted: {
    label: APPLICATION_STATUS_LABELS.submitted,
    colorClass: 'text-[#15803D]',
  },
  underwriting_review: {
    label: APPLICATION_STATUS_LABELS.underwriting_review,
    colorClass: 'text-[#0F4C81]',
  },
  compliance_review: {
    label: APPLICATION_STATUS_LABELS.compliance_review,
    colorClass: 'text-[#0F4C81]',
  },
  credit_approval_review: {
    label: APPLICATION_STATUS_LABELS.credit_approval_review,
    colorClass: 'text-[#0F4C81]',
  },
  approved: {
    label: APPLICATION_STATUS_LABELS.approved,
    colorClass: 'text-[#15803D]',
  },
  conditionally_approved: {
    label: APPLICATION_STATUS_LABELS.conditionally_approved,
    colorClass: 'text-[#0F4C81]',
  },
  closing_review: {
    label: APPLICATION_STATUS_LABELS.closing_review,
    colorClass: 'text-[#0F4C81]',
  },
  awaiting_closing_signature: {
    label: APPLICATION_STATUS_LABELS.awaiting_closing_signature,
    colorClass: 'text-[#0F4C81]',
  },
  closing_complete: {
    label: APPLICATION_STATUS_LABELS.closing_complete,
    colorClass: 'text-[#15803D]',
  },
  manual_review: {
    label: APPLICATION_STATUS_LABELS.manual_review,
    colorClass: 'text-[#B45309]',
  },
  declined: {
    label: APPLICATION_STATUS_LABELS.declined,
    colorClass: 'text-[#DC2626]',
  },
  abandoned: {
    label: APPLICATION_STATUS_LABELS.abandoned,
    colorClass: 'text-[#B45309]',
  },
};

function formatCurrency(val: number | null): string {
  if (val === null) return '';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(val);
}

function formatUpdatedAt(iso: string): string {
  try {
    return new Date(iso).toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export const ApplicationsDrawer: React.FC<ApplicationsDrawerProps> = ({
  isOpen,
  currentApplicationId,
  applications,
  counts,
  isLoading,
  onRefresh,
  onSelectApplication,
  onDeleteApplication,
  onClose,
}) => {
  const [filter, setFilter] = useState<FilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const filteredApplications = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return applications.filter((app) => {
      if (filter === 'complete' && !app.isComplete) return false;
      if (filter === 'incomplete' && app.isComplete) return false;
      if (!q) return true;
      return (
        app.referenceCode.toLowerCase().includes(q) ||
        app.applicantName.toLowerCase().includes(q) ||
        app.applicantEmail.toLowerCase().includes(q) ||
        app.vehicleLabel.toLowerCase().includes(q) ||
        app.loanPurpose.toLowerCase().includes(q) ||
        (app.submissionConfirmationCode?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [applications, filter, searchQuery]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/40"
      role="dialog"
      aria-modal="true"
      aria-labelledby="saved-apps-title"
    >
      <div className="w-full max-w-2xl bg-white h-full border-l border-slate-200 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2
              id="saved-apps-title"
              className="font-display text-base font-semibold text-slate-900"
            >
              Saved Auto Loan Applications
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Submitted and unsubmitted applications stay saved across sessions so you can resume or review anytime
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
              onClick={onClose}
              aria-label="Close saved applications"
              className="p-2 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-100 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Summary & Controls */}
        <div className="px-6 py-4 bg-white border-b border-slate-200 space-y-3 shrink-0">
          <div className="grid grid-cols-3 border border-slate-200 rounded-lg divide-x divide-slate-200">
            <div className="px-3.5 py-2.5">
              <div className="text-[11px] text-slate-500">Total Stored</div>
              <div className="text-lg font-semibold font-mono-tabular tabular-nums text-slate-900">
                {counts.total}
              </div>
            </div>
            <div className="px-3.5 py-2.5">
              <div className="text-[11px] text-slate-500">Incomplete</div>
              <div className="text-lg font-semibold font-mono-tabular tabular-nums text-[#0F4C81]">
                {counts.incomplete}
              </div>
            </div>
            <div className="px-3.5 py-2.5">
              <div className="text-[11px] text-slate-500">Complete</div>
              <div className="text-lg font-semibold font-mono-tabular tabular-nums text-[#15803D]">
                {counts.complete}
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg shrink-0">
              <button
                type="button"
                onClick={() => setFilter('all')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  filter === 'all'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All ({counts.total})
              </button>
              <button
                type="button"
                onClick={() => setFilter('incomplete')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  filter === 'incomplete'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Incomplete ({counts.incomplete})
              </button>
              <button
                type="button"
                onClick={() => setFilter('complete')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  filter === 'complete'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Complete ({counts.complete})
              </button>
            </div>

            <div className="relative flex-1 min-w-0">
              <Search
                className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by ref code, applicant, vehicle..."
                aria-label="Search saved applications"
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 focus:bg-white focus:border-[#0F4C81] focus:outline-none rounded-lg text-slate-900 placeholder:text-slate-400"
              />
            </div>
          </div>
        </div>

        {/* Stored Application List */}
        <div className="flex-1 overflow-y-auto p-6 space-y-3 bg-[#F8FAFC]">
          {filteredApplications.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-lg p-8 text-center space-y-1.5">
              <div className="text-sm font-medium text-slate-800">
                {counts.total === 0
                  ? 'No saved applications yet'
                  : 'No applications match your filter'}
              </div>
              <p className="text-xs text-slate-500">
                {counts.total === 0
                  ? 'Start chatting with the Customer Experience Agent or fill in any section to automatically save your application.'
                  : 'Try switching tabs or clearing your search query.'}
              </p>
            </div>
          ) : (
            filteredApplications.map((item) => {
              const isCurrent = item.id === currentApplicationId;
              const statusInfo = STATUS_META[item.status] ?? {
                label: item.status,
                colorClass: 'text-slate-600',
              };
              const amountTerm = [
                formatCurrency(item.requestedAmount),
                item.termMonths ? `${item.termMonths} mo` : '',
              ]
                .filter(Boolean)
                .join(' · ');

              return (
                <div
                  key={item.id}
                  className={`bg-white border rounded-lg p-4 transition-colors ${
                    isCurrent ? 'border-[#0F4C81]' : 'border-slate-200'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                        <span className="font-mono-tabular text-xs font-semibold text-slate-900">
                          {item.referenceCode}
                        </span>
                        {isCurrent && (
                          <span className="text-[11px] font-semibold text-[#0F4C81]">
                            Current Workspace
                          </span>
                        )}
                        <span className="text-slate-300" aria-hidden="true">
                          ·
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 text-xs font-semibold ${statusInfo.colorClass}`}
                        >
                          {item.isComplete ? (
                            <CheckCircle2
                              className="w-3.5 h-3.5"
                              aria-hidden="true"
                            />
                          ) : (
                            <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                          )}
                          <span>{statusInfo.label}</span>
                        </span>
                      </div>

                      <div className="text-sm font-semibold text-slate-900 truncate">
                        {item.applicantName || 'Unnamed Applicant'}
                        {item.applicantEmail ? (
                          <span className="font-normal text-xs text-slate-500 ml-2">
                            {item.applicantEmail}
                          </span>
                        ) : null}
                      </div>

                      <div className="text-xs text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span>
                          {item.loanPurpose || 'Auto loan type pending'}
                        </span>
                        {item.vehicleLabel && (
                          <>
                            <span className="text-slate-300" aria-hidden="true">
                              ·
                            </span>
                            <span className="font-medium text-slate-800">
                              {item.vehicleLabel}
                            </span>
                          </>
                        )}
                        {amountTerm && (
                          <>
                            <span className="text-slate-300" aria-hidden="true">
                              ·
                            </span>
                            <span className="font-mono-tabular tabular-nums">
                              {amountTerm}
                            </span>
                          </>
                        )}
                      </div>

                      {(item.submissionConfirmationCode ||
                        item.vehicleVerificationLabel ||
                        item.underwritingDecisionLabel ||
                        item.complianceLabel ||
                        item.creditApprovalLabel ||
                        item.closingLabel) && (
                        <div className="text-xs font-mono-tabular text-[#15803D] flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          {item.submissionConfirmationCode && (
                            <span>Confirmation: {item.submissionConfirmationCode}</span>
                          )}
                          {item.vehicleVerificationLabel && (
                            <>
                              {item.submissionConfirmationCode && (
                                <span className="text-slate-300" aria-hidden="true">
                                  ·
                                </span>
                              )}
                              <span className="font-sans font-medium text-slate-700">
                                Vehicle: {item.vehicleVerificationLabel}
                              </span>
                            </>
                          )}
                          {item.underwritingDecisionLabel && (
                            <>
                              {(item.submissionConfirmationCode ||
                                item.vehicleVerificationLabel) && (
                                <span className="text-slate-300" aria-hidden="true">
                                  ·
                                </span>
                              )}
                              <span className="font-sans font-medium text-[#0F4C81]">
                                UW: {item.underwritingDecisionLabel}
                              </span>
                            </>
                          )}
                          {item.complianceLabel && (
                            <>
                              {(item.submissionConfirmationCode ||
                                item.vehicleVerificationLabel ||
                                item.underwritingDecisionLabel) && (
                                <span className="text-slate-300" aria-hidden="true">
                                  ·
                                </span>
                              )}
                              <span className="font-sans font-medium text-slate-700">
                                Compliance: {item.complianceLabel}
                              </span>
                            </>
                          )}
                          {item.creditApprovalLabel && (
                            <>
                              {(item.submissionConfirmationCode ||
                                item.vehicleVerificationLabel ||
                                item.underwritingDecisionLabel ||
                                item.complianceLabel) && (
                                <span className="text-slate-300" aria-hidden="true">
                                  ·
                                </span>
                              )}
                              <span className="font-sans font-medium text-[#15803D]">
                                Approval: {item.creditApprovalLabel}
                              </span>
                            </>
                          )}
                          {item.closingLabel && (
                            <>
                              {(item.submissionConfirmationCode ||
                                item.vehicleVerificationLabel ||
                                item.underwritingDecisionLabel ||
                                item.complianceLabel ||
                                item.creditApprovalLabel) && (
                                <span className="text-slate-300" aria-hidden="true">
                                  ·
                                </span>
                              )}
                              <span className="font-sans font-medium text-[#0F4C81]">
                                Closing: {item.closingLabel}
                              </span>
                            </>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 shrink-0">
                      <div className="text-right">
                        <div className="text-xs font-mono-tabular tabular-nums font-semibold text-slate-900">
                          {item.completionPercent}% complete
                        </div>
                        <div className="text-[11px] font-mono-tabular tabular-nums text-slate-500">
                          {item.requiredDocsVerifiedCount}/
                          {item.requiredDocsTotalCount} docs ·{' '}
                          {formatUpdatedAt(item.updatedAt)}
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        {confirmDeleteId === item.id ? (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                onDeleteApplication(item.id);
                                setConfirmDeleteId(null);
                              }}
                              className="px-2.5 py-1.5 text-xs font-semibold text-white bg-[#DC2626] hover:bg-red-700 rounded-md transition-colors cursor-pointer"
                            >
                              Confirm Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors cursor-pointer"
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(item.id)}
                              aria-label={`Delete application ${item.referenceCode}`}
                              title="Delete saved application"
                              className="p-1.5 text-slate-400 hover:text-[#DC2626] hover:bg-red-50 rounded-md transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onSelectApplication(item)}
                              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                                isCurrent
                                  ? 'text-slate-700 bg-slate-100 hover:bg-slate-200'
                                  : 'text-white bg-[#0F4C81] hover:bg-[#0c3d68]'
                              }`}
                            >
                              <span>
                                {isCurrent
                                  ? 'Open'
                                  : item.isComplete
                                  ? 'View Record'
                                  : 'Resume'}
                              </span>
                              <ArrowRight
                                className="w-3.5 h-3.5"
                                aria-hidden="true"
                              />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
