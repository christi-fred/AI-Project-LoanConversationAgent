import React, { useEffect, useState } from 'react';
import {
  Upload,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  FileText,
  MessageSquare,
} from 'lucide-react';
import {
  isSubmittedApplication,
  type DocumentType,
  type LoanApplication,
} from '../types/loan';

interface DocumentVaultTabProps {
  application: LoanApplication;
  focusedDoc: DocumentType | null;
  onUploadDocument: (docType: DocumentType, file: File) => void;
  onAskAboutDoc: (question: string) => void;
}

function formatBytes(bytes?: number): string {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const DocumentVaultTab: React.FC<DocumentVaultTabProps> = ({
  application,
  focusedDoc,
  onUploadDocument,
  onAskAboutDoc,
}) => {
  const [dragOverDoc, setDragOverDoc] = useState<DocumentType | null>(null);

  useEffect(() => {
    if (focusedDoc) {
      const el = document.getElementById(`doc-slot-${focusedDoc}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [focusedDoc]);

  const docs = Object.values(application.documents);
  const isLocked = isSubmittedApplication(application);

  const handleDrop = (e: React.DragEvent, docType: DocumentType) => {
    e.preventDefault();
    setDragOverDoc(null);
    if (isLocked) return;
    const file = e.dataTransfer.files?.[0];
    if (file) {
      onUploadDocument(docType, file);
    }
  };

  return (
    <div className="p-5 space-y-5">
      <div>
        <h2 className="font-display text-sm font-semibold text-slate-900">
          Document Vault & Real-Time Verification
        </h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Upload PDF, DOC/DOCX, TXT, PNG, JPG, or WEBP files (Proof of Income accepts TXT, DOC, DOCX, or PDF). Verified documents automatically populate matching application form fields.
        </p>
      </div>

      <div className="divide-y divide-slate-200 border-t border-slate-200">
        {docs.map((doc) => {
          const isInProgress =
            doc.status === 'uploading' ||
            doc.status === 'scanning' ||
            doc.status === 'analyzing';

          const isDragOver = dragOverDoc === doc.docType;

          return (
            <div
              key={doc.docType}
              id={`doc-slot-${doc.docType}`}
              onDragOver={(e) => {
                e.preventDefault();
                if (!isLocked) setDragOverDoc(doc.docType);
              }}
              onDragLeave={() => setDragOverDoc(null)}
              onDrop={(e) => handleDrop(e, doc.docType)}
              className={`py-4 transition-colors ${
                isDragOver ? 'bg-blue-50/60' : ''
              } ${focusedDoc === doc.docType ? 'bg-slate-50/60' : ''}`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <span>{doc.label}</span>
                    <span className="text-xs font-normal text-slate-500">
                      {doc.required ? '· Required' : '· Optional'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">{doc.description}</p>
                </div>

                {!isLocked && (
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-200 hover:border-[#0F4C81] hover:text-[#0F4C81] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {doc.status === 'not_uploaded' ? 'Choose File' : 'Replace'}
                    </span>
                    <input
                      type="file"
                      accept={
                        doc.docType === 'proof_of_income'
                          ? '.txt,.doc,.docx,.pdf,text/plain,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/pdf'
                          : '.pdf,.doc,.docx,.png,.jpg,.jpeg,.webp,.txt,.csv'
                      }
                      disabled={isInProgress}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) onUploadDocument(doc.docType, file);
                        e.target.value = '';
                      }}
                      className="hidden"
                    />
                  </label>
                )}
              </div>

              {doc.status !== 'not_uploaded' ? (
                <div className="mt-3 space-y-2">
                  <div className="flex items-center justify-between text-xs gap-2">
                    <div className="flex items-center gap-1.5 min-w-0 text-slate-700">
                      <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="truncate font-medium">{doc.fileName}</span>
                      {doc.fileSize && (
                        <span className="text-slate-400 font-mono-tabular shrink-0">
                          ({formatBytes(doc.fileSize)})
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1 shrink-0 font-medium">
                      {doc.status === 'verified' && (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5 text-[#16A34A]" />
                          <span className="text-[#16A34A]">Verified</span>
                        </>
                      )}
                      {doc.status === 'needs_review' && (
                        <>
                          <AlertTriangle className="w-3.5 h-3.5 text-[#D97706]" />
                          <span className="text-[#D97706]">Needs Review</span>
                        </>
                      )}
                      {isInProgress && (
                        <>
                          <Loader2 className="w-3.5 h-3.5 text-[#0F4C81] animate-spin" />
                          <span className="text-[#0F4C81] capitalize">
                            {doc.status}... {doc.progressPercent}%
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all duration-300 ${
                        doc.status === 'verified'
                          ? 'bg-[#16A34A]'
                          : doc.status === 'needs_review'
                          ? 'bg-[#D97706]'
                          : 'bg-[#0F4C81]'
                      }`}
                      style={{ width: `${doc.progressPercent}%` }}
                    />
                  </div>

                  {doc.extractedSummary && (
                    <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                      <span className="font-medium text-slate-900">Extracted: </span>
                      {doc.extractedSummary}
                    </p>
                  )}

                  {doc.verificationNote && (
                    <p
                      className={`text-xs ${
                        doc.status === 'needs_review'
                          ? 'text-[#B45309]'
                          : 'text-slate-600'
                      }`}
                    >
                      {doc.verificationNote}
                    </p>
                  )}

                  {doc.status === 'needs_review' && (
                    <button
                      type="button"
                      onClick={() =>
                        onAskAboutDoc(
                          `My ${doc.label} (${doc.fileName}) was flagged as "Needs Review". What should I upload instead?`
                        )
                      }
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0F4C81] hover:underline cursor-pointer"
                    >
                      <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Ask specialist how to resolve</span>
                    </button>
                  )}
                </div>
              ) : (
                <p className="mt-2 text-xs text-slate-400">
                  Drag and drop a file here or click Choose File to start verification
                </p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
