import React, { useEffect, useState } from 'react';
import { X, MessageSquare } from 'lucide-react';

interface BorrowingGuideLoanType {
  id: string;
  name: string;
  description: string;
  typicalTermsMonths: number[];
  indicativeAprRange: string;
}

interface BorrowingGuideDocument {
  docType: string;
  label: string;
  required: boolean;
  requirements: string;
}

interface BorrowingGuidePayload {
  loanLimits: {
    minAmount: number;
    maxAmount: number;
    supportedTermsMonths: number[];
  };
  loanTypes: BorrowingGuideLoanType[];
  requiredDocuments: BorrowingGuideDocument[];
}

interface LoanFaqItem {
  id: string;
  category: string;
  question: string;
  answer: string;
}

interface BorrowingGuideDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  onAskAgent: (question: string) => void;
}

function formatUsd(amount: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(amount);
}

export const BorrowingGuideDrawer: React.FC<BorrowingGuideDrawerProps> = ({
  isOpen,
  onClose,
  onAskAgent,
}) => {
  const [guide, setGuide] = useState<BorrowingGuidePayload | null>(null);
  const [faqs, setFaqs] = useState<LoanFaqItem[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setLoading(true);

    Promise.all([
      fetch('/api/knowledge/borrowing-guide').then((r) => r.json()),
      fetch('/api/knowledge/faq').then((r) => r.json()),
    ])
      .then(([guideData, faqData]) => {
        if (cancelled) return;
        setGuide(guideData as BorrowingGuidePayload);
        setFaqs(((faqData as { faqs?: LoanFaqItem[] }).faqs ?? []).slice(0, 6));
      })
      .catch(() => {
        // Keep drawer usable even if fetch fails
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const askAndClose = (question: string) => {
    onAskAgent(question);
    onClose();
  };

  const minAmount = guide?.loanLimits.minAmount ?? 2000;
  const maxAmount = guide?.loanLimits.maxAmount ?? 150000;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/40"
      role="dialog"
      aria-modal="true"
      aria-labelledby="guide-title"
    >
      <div className="w-full max-w-lg bg-white h-full border-l border-slate-200 flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2
              id="guide-title"
              className="font-display text-base font-semibold text-slate-900"
            >
              Auto Financing Guide & Verification Standards
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Indicative auto loan tiers, LTV rules, and required vehicle documents
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close auto financing guide"
            className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-8 text-sm text-slate-700">
          {loading && !guide ? (
            <div className="text-xs text-slate-500">
              Loading borrowing guide data...
            </div>
          ) : (
            <>
              <section>
                <h3 className="font-display font-semibold text-slate-900 mb-2">
                  1. Indicative Auto Loan Rates & Terms
                </h3>
                <p className="text-slate-600 mb-3">
                  Vehicle Financing Personal Agent finances new vehicles, used vehicles, auto loan refinances, and lease buyouts from{' '}
                  <span className="font-mono-tabular font-medium text-slate-900">
                    {formatUsd(minAmount)}
                  </span>{' '}
                  to{' '}
                  <span className="font-mono-tabular font-medium text-slate-900">
                    {formatUsd(maxAmount)}
                  </span>{' '}
                  across 36 to 84 month terms with zero prepayment penalties.
                </p>
                <div className="border border-slate-200 rounded-lg overflow-hidden">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="py-2.5 px-3 font-semibold">Auto Loan Type</th>
                        <th className="py-2.5 px-3 font-semibold">Typical Terms</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Indicative APR</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 font-mono-tabular">
                      {(guide?.loanTypes ?? []).map((lt) => {
                        const minTerm = Math.min(...lt.typicalTermsMonths);
                        const maxTerm = Math.max(...lt.typicalTermsMonths);
                        return (
                          <tr key={lt.id}>
                            <td className="py-2.5 px-3 font-sans font-medium text-slate-900">
                              {lt.name}
                            </td>
                            <td className="py-2.5 px-3 text-slate-600">
                              {minTerm}–{maxTerm} mo
                            </td>
                            <td className="py-2.5 px-3 text-right text-slate-900 font-medium">
                              {lt.indicativeAprRange}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="pt-6 border-t border-slate-200">
                <h3 className="font-display font-semibold text-slate-900 mb-2">
                  2. Required Auto Loan Documents
                </h3>
                <ul className="space-y-3 text-slate-600">
                  {(guide?.requiredDocuments ?? []).map((doc) => (
                    <li key={doc.docType}>
                      <span className="font-medium text-slate-900">
                        {doc.label}
                        {!doc.required ? ' (Optional)' : ''}:
                      </span>{' '}
                      {doc.requirements}
                    </li>
                  ))}
                </ul>
                <p className="text-xs text-slate-500 mt-3">
                  Accepted file formats: PDF, DOC, DOCX, TXT, PNG, JPG, or WEBP up to 10 MB per document (Proof of Income accepts TXT, DOC, DOCX, or PDF).
                </p>
              </section>

              <section className="pt-6 border-t border-slate-200">
                <h3 className="font-display font-semibold text-slate-900 mb-3">
                  3. Quick Auto Financing Questions
                </h3>
                <div className="space-y-2">
                  {faqs.map((faq) => (
                    <button
                      key={faq.id}
                      type="button"
                      onClick={() => askAndClose(faq.question)}
                      className="w-full text-left px-3.5 py-2.5 rounded-lg border border-slate-200 hover:border-[#0F4C81] hover:bg-slate-50 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                    >
                      <span className="text-sm text-slate-800">{faq.question}</span>
                      <MessageSquare
                        className="w-4 h-4 text-[#0F4C81] shrink-0"
                        aria-hidden="true"
                      />
                    </button>
                  ))}
                </div>
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
