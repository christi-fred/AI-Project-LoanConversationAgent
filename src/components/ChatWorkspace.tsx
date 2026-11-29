import React, { useEffect, useRef, useState } from 'react';
import {
  Send,
  Paperclip,
  Upload,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  ArrowRight,
} from 'lucide-react';
import {
  isSubmittedApplication,
  type DocumentType,
  type LoanApplication,
} from '../types/loan';
import type { WorkspaceTab } from './TopBar';

interface ChatWorkspaceProps {
  application: LoanApplication;
  isSending: boolean;
  chatError: string | null;
  onSendMessage: (text: string) => void;
  onRetryLastMessage?: () => void;
  onUploadDocument: (docType: DocumentType, file: File) => void;
  onSelectTab: (tab: WorkspaceTab) => void;
}

const DOC_OPTIONS: { docType: DocumentType; label: string }[] = [
  { docType: 'government_id', label: "Driver's License / Photo ID" },
  { docType: 'proof_of_income', label: 'Proof of Income' },
  { docType: 'vehicle_purchase_agreement', label: 'Purchase Order / Payoff Quote' },
  { docType: 'auto_insurance', label: 'Auto Insurance Binder' },
];

export const ChatWorkspace: React.FC<ChatWorkspaceProps> = ({
  application,
  isSending,
  chatError,
  onSendMessage,
  onRetryLastMessage,
  onUploadDocument,
  onSelectTab,
}) => {
  const [input, setInput] = useState('');
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [pendingAttachDocType, setPendingAttachDocType] =
    useState<DocumentType>('government_id');

  const scrollEndRef = useRef<HTMLDivElement>(null);
  const hiddenFileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [application.messages.length, isSending]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || isSending) return;
    setInput('');
    onSendMessage(trimmed);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit(e);
    }
  };

  const getAcceptForDocType = (docType: DocumentType) =>
    docType === 'proof_of_income'
      ? '.txt,.doc,.docx,.pdf,text/plain,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/pdf'
      : '.pdf,.doc,.docx,.png,.jpg,.jpeg,.webp,.txt,.csv';

  const triggerFilePickerFor = (docType: DocumentType) => {
    setPendingAttachDocType(docType);
    setAttachMenuOpen(false);
    if (hiddenFileInputRef.current) {
      hiddenFileInputRef.current.accept = getAcceptForDocType(docType);
      hiddenFileInputRef.current.click();
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onUploadDocument(pendingAttachDocType, file);
    }
    e.target.value = '';
  };

  return (
    <section
      aria-label="Auto loan specialist conversation"
      className="flex-1 flex flex-col min-w-0 bg-[#F8FAFC] h-full overflow-hidden"
    >
      {/* Conversation Header */}
      <div className="px-6 py-3.5 bg-white border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
        <div className="min-w-0">
          <h1 className="font-display text-sm font-semibold text-slate-900 truncate">
            Customer Experience Agent
          </h1>
          <p className="text-xs text-slate-500 truncate">
            Loan application, origination, document check, and vehicle verification in one workspace
          </p>
        </div>
        <div className="hidden sm:flex items-center gap-2 text-xs text-slate-500 shrink-0">
          <span className="font-mono-tabular">{application.referenceCode}</span>
          <span aria-hidden="true">·</span>
          <span>
            {application.metrics.requiredDocsVerifiedCount}/
            {application.metrics.requiredDocsTotalCount} docs verified
          </span>
        </div>
      </div>

      {/* Scrollable Message Stream */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-6 space-y-5">
        <div className="max-w-3xl mx-auto space-y-5">
          {application.messages.map((msg) => {
            const isUser = msg.role === 'user';
            const docForPrompt = msg.actionPrompt?.docType
              ? application.documents[msg.actionPrompt.docType]
              : undefined;

            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[88%] sm:max-w-[82%] px-4 py-3 text-[15px] leading-relaxed whitespace-pre-line ${
                    isUser
                      ? 'bg-[#0F4C81] text-white rounded-2xl rounded-br-sm'
                      : 'bg-white border border-slate-200 text-slate-800 rounded-2xl rounded-bl-sm'
                  }`}
                >
                  {msg.text}
                </div>

                {/* Unboxed metadata showing which fields were updated */}
                {!isUser && msg.updatedFields && msg.updatedFields.length > 0 && (
                  <div className="mt-1.5 px-1 text-xs text-slate-500 flex flex-wrap items-center gap-1.5">
                    <CheckCircle2
                      className="w-3.5 h-3.5 text-[#16A34A] shrink-0"
                      aria-hidden="true"
                    />
                    <span>Recorded: {msg.updatedFields.join(' · ')}</span>
                  </div>
                )}

                {/* Interactive Quick Reply Prompts */}
                {!isUser &&
                  msg.actionPrompt?.type === 'quick_replies' &&
                  msg.actionPrompt.suggestions && (
                    <div className="mt-3 flex flex-wrap gap-2 max-w-[88%]">
                      {msg.actionPrompt.suggestions.map((suggestion) => (
                        <button
                          key={suggestion}
                          type="button"
                          disabled={isSending}
                          onClick={() => onSendMessage(suggestion)}
                          className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:border-[#0F4C81] hover:text-[#0F4C81] rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {suggestion}
                        </button>
                      ))}
                    </div>
                  )}

                {/* Inline Document Upload Card synced in real time */}
                {!isUser &&
                  msg.actionPrompt?.type === 'upload_request' &&
                  docForPrompt && (
                    <div className="mt-3 w-full max-w-md bg-white border border-slate-200 rounded-xl p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-slate-900">
                            {docForPrompt.label}
                          </div>
                          <p className="text-xs text-slate-500 mt-0.5">
                            {docForPrompt.description}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => triggerFilePickerFor(docForPrompt.docType)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0F4C81] hover:bg-[#0c3d68] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>
                            {docForPrompt.status === 'not_uploaded'
                              ? 'Upload File'
                              : 'Replace File'}
                          </span>
                        </button>
                      </div>

                      {docForPrompt.status !== 'not_uploaded' && (
                        <div className="mt-3 pt-3 border-t border-slate-100">
                          <div className="flex items-center justify-between text-xs mb-1.5">
                            <span className="font-medium text-slate-700 truncate">
                              {docForPrompt.fileName}
                            </span>
                            <span
                              className={`font-medium shrink-0 ml-2 ${
                                docForPrompt.status === 'verified'
                                  ? 'text-[#16A34A]'
                                  : docForPrompt.status === 'needs_review'
                                  ? 'text-[#D97706]'
                                  : 'text-[#0F4C81]'
                              }`}
                            >
                              {docForPrompt.status === 'uploading' && 'Uploading...'}
                              {docForPrompt.status === 'scanning' && 'Scanning...'}
                              {docForPrompt.status === 'analyzing' && 'Analyzing...'}
                              {docForPrompt.status === 'verified' && 'Verified'}
                              {docForPrompt.status === 'needs_review' && 'Needs Review'}
                            </span>
                          </div>
                          <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                            <div
                              className={`h-full transition-all duration-300 ${
                                docForPrompt.status === 'verified'
                                  ? 'bg-[#16A34A]'
                                  : docForPrompt.status === 'needs_review'
                                  ? 'bg-[#D97706]'
                                  : 'bg-[#0F4C81]'
                              }`}
                              style={{ width: `${docForPrompt.progressPercent}%` }}
                            />
                          </div>
                          {docForPrompt.verificationNote && (
                            <p className="text-xs text-slate-600 mt-2">
                              {docForPrompt.verificationNote}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                {/* Ready to Submit inline prompt */}
                {!isUser &&
                  msg.actionPrompt?.type === 'ready_to_submit' &&
                  !isSubmittedApplication(application) && (
                    <div className="mt-3">
                      <button
                        type="button"
                        onClick={() => onSelectTab('submit')}
                        className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#16A34A] hover:bg-[#15803d] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <span>Review & Submit Application</span>
                        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  )}
              </div>
            );
          })}

          {isSending && (
            <div className="flex items-start">
              <div className="bg-white border border-slate-200 rounded-2xl rounded-bl-sm px-4 py-3 text-sm text-slate-600 flex items-center gap-2.5">
                <Loader2
                  className="w-4 h-4 text-[#0F4C81] animate-spin"
                  aria-hidden="true"
                />
                <span>Updating your application and preparing a response...</span>
              </div>
            </div>
          )}

          {chatError && (
            <div
              role="alert"
              className="bg-red-50 border border-red-200 text-red-800 rounded-xl px-4 py-3 text-sm flex items-start justify-between gap-3"
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <AlertTriangle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
                <div>{chatError}</div>
              </div>
              {onRetryLastMessage && (
                <button
                  type="button"
                  disabled={isSending}
                  onClick={onRetryLastMessage}
                  className="px-3 py-1 text-xs font-semibold text-[#DC2626] bg-white border border-red-200 hover:bg-red-100/50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                >
                  Retry
                </button>
              )}
            </div>
          )}

          <div ref={scrollEndRef} />
        </div>
      </div>

      {/* Hidden Shared File Picker */}
      <input
        ref={hiddenFileInputRef}
        type="file"
        accept={getAcceptForDocType(pendingAttachDocType)}
        onChange={handleFileChange}
        className="hidden"
        aria-label="Upload loan document"
      />

      {/* Composer */}
      <div className="bg-white border-t border-slate-200 px-4 sm:px-6 py-4 shrink-0">
        <form onSubmit={handleSubmit} className="max-w-3xl mx-auto relative">
          {attachMenuOpen && (
            <div className="absolute bottom-full left-0 mb-2 w-64 bg-white border border-slate-200 rounded-xl shadow-lg py-1.5 z-20">
              <div className="px-3 py-1.5 text-xs font-semibold text-slate-500 border-b border-slate-100">
                Select document type to upload
              </div>
              {DOC_OPTIONS.map((opt) => (
                <button
                  key={opt.docType}
                  type="button"
                  onClick={() => triggerFilePickerFor(opt.docType)}
                  className="w-full text-left px-3 py-2 text-sm text-slate-800 hover:bg-slate-50 flex items-center justify-between cursor-pointer"
                >
                  <span>{opt.label}</span>
                  <span className="text-xs text-slate-400">
                    {application.documents[opt.docType].status === 'verified'
                      ? 'Verified'
                      : 'Upload'}
                  </span>
                </button>
              ))}
            </div>
          )}

          <div className="flex items-end gap-2 bg-slate-50 border border-slate-200 focus-within:border-[#0F4C81] focus-within:bg-white rounded-xl p-2 transition-colors">
            <button
              type="button"
              onClick={() => setAttachMenuOpen((prev) => !prev)}
              title="Attach a supporting document"
              aria-label="Attach a supporting document"
              className="p-2.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors shrink-0 cursor-pointer"
            >
              <Paperclip className="w-4 h-4" aria-hidden="true" />
            </button>

            <textarea
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={
                isSubmittedApplication(application)
                  ? 'Ask any follow-up questions about your submitted application...'
                  : 'Share your details, upload a file, or ask any question...'
              }
              className="flex-1 bg-transparent resize-none border-0 focus:outline-none text-sm text-slate-900 placeholder:text-slate-400 py-2 px-1 max-h-36"
            />

            <button
              type="submit"
              disabled={!input.trim() || isSending}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0F4C81] hover:bg-[#0c3d68] disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Send</span>
              <Send className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </form>
      </div>
    </section>
  );
};
