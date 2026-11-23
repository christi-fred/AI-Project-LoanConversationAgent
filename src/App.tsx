/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import type { DocumentType, LoanApplication, StreamEvent } from './types/loan';
import { TopBar, type WorkspaceTab } from './components/TopBar';
import { ProgressSidebar } from './components/ProgressSidebar';
import { ChatWorkspace } from './components/ChatWorkspace';
import { ApplicationRecordTab } from './components/ApplicationRecordTab';
import { DocumentVaultTab } from './components/DocumentVaultTab';
import { SubmitReviewTab } from './components/SubmitReviewTab';
import { BorrowingGuideDrawer } from './components/BorrowingGuideDrawer';

const SESSION_STORAGE_KEY = 'meridian_loan_app_id';

function safeGetSessionId(): string | null {
  try {
    return window.sessionStorage.getItem(SESSION_STORAGE_KEY);
  } catch {
    return null;
  }
}

function safeSetSessionId(id: string): void {
  try {
    window.sessionStorage.setItem(SESSION_STORAGE_KEY, id);
  } catch {
    // Ignore storage restrictions in embedded iframes
  }
}

export default function App() {
  const [application, setApplication] = useState<LoanApplication | null>(null);
  const [loading, setLoading] = useState(true);
  const [initError, setInitError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('application');
  const [mobilePane, setMobilePane] = useState<'chat' | 'panel'>('chat');
  const [focusedSection, setFocusedSection] = useState<
    'personal' | 'employment' | 'income' | 'loan' | null
  >(null);
  const [focusedDoc, setFocusedDoc] = useState<DocumentType | null>(null);

  const [isSending, setIsSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isCreatingNew, setIsCreatingNew] = useState(false);
  const [isGuideOpen, setIsGuideOpen] = useState(false);

  const initSession = useCallback(async (forceNew = false) => {
    setLoading(true);
    setInitError(null);
    setChatError(null);
    setSubmitError(null);

    try {
      const existingId = !forceNew ? safeGetSessionId() : null;

      if (existingId) {
        const res = await fetch(`/api/applications/${existingId}`);
        if (res.ok) {
          const data = (await res.json()) as { application: LoanApplication };
          setApplication(data.application);
          setLoading(false);
          return;
        }
      }

      const createRes = await fetch('/api/applications', { method: 'POST' });
      if (!createRes.ok) {
        throw new Error('Could not start a new loan application session.');
      }
      const created = (await createRes.json()) as { application: LoanApplication };
      safeSetSessionId(created.application.id);
      setApplication(created.application);
    } catch (err) {
      setInitError(
        err instanceof Error ? err.message : 'Unable to connect to the server.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void initSession(false);
  }, [initSession]);

  // Real-time Server-Sent Events subscription
  const appId = application?.id;
  useEffect(() => {
    if (!appId) return;

    const source = new EventSource(`/api/applications/${appId}/events`);
    source.onmessage = (event) => {
      try {
        const parsed = JSON.parse(event.data) as StreamEvent;
        if (parsed.type === 'application_sync') {
          setApplication(parsed.application);
        } else if (parsed.type === 'document_progress') {
          setApplication((prev) => {
            if (!prev) return prev;
            const currentDoc = prev.documents[parsed.docType];
            if (!currentDoc) return prev;
            return {
              ...prev,
              documents: {
                ...prev.documents,
                [parsed.docType]: {
                  ...currentDoc,
                  status: parsed.status,
                  progressPercent: parsed.progressPercent,
                  verificationNote:
                    parsed.verificationNote ?? currentDoc.verificationNote,
                  extractedSummary:
                    parsed.extractedSummary ?? currentDoc.extractedSummary,
                  fileName: parsed.fileName ?? currentDoc.fileName,
                },
              },
            };
          });
        } else if (parsed.type === 'chat_message') {
          setApplication((prev) => {
            if (!prev) return prev;
            const exists = prev.messages.some((m) => m.id === parsed.message.id);
            if (exists) return prev;
            return {
              ...prev,
              messages: [...prev.messages, parsed.message],
            };
          });
        }
      } catch {
        // Ignore malformed heartbeat/event chunks
      }
    };

    return () => {
      source.close();
    };
  }, [appId]);

  const handleNewApplication = async () => {
    setIsCreatingNew(true);
    await initSession(true);
    setActiveTab('application');
    setMobilePane('chat');
    setIsCreatingNew(false);
  };

  const handleSendMessage = async (text: string) => {
    if (!application) return;
    setIsSending(true);
    setChatError(null);
    setMobilePane('chat');

    // Optimistic local user message for instant UI feedback
    const tempId = `temp-${Date.now()}`;
    setApplication((prev) =>
      prev
        ? {
            ...prev,
            messages: [
              ...prev.messages,
              {
                id: tempId,
                role: 'user',
                text,
                timestamp: new Date().toISOString(),
              },
            ],
          }
        : prev
    );

    try {
      const res = await fetch(`/api/applications/${application.id}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text }),
      });

      const data = (await res.json()) as {
        application?: LoanApplication;
        error?: string;
      };

      if (!res.ok || !data.application) {
        throw new Error(
          data.error || 'The loan specialist could not process that message.'
        );
      }

      setApplication(data.application);
    } catch (err) {
      setChatError(
        err instanceof Error ? err.message : 'Unable to send message.'
      );
      // Roll back optimistic message if request failed
      setApplication((prev) =>
        prev
          ? {
              ...prev,
              messages: prev.messages.filter((m) => m.id !== tempId),
            }
          : prev
      );
    } finally {
      setIsSending(false);
    }
  };

  const handleSavePatch = async (patch: {
    personal?: Partial<LoanApplication['personal']>;
    employment?: Partial<LoanApplication['employment']>;
    income?: Partial<LoanApplication['income']>;
    loan?: Partial<LoanApplication['loan']>;
  }) => {
    if (!application) return;
    const res = await fetch(`/api/applications/${application.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (res.ok) {
      const data = (await res.json()) as { application: LoanApplication };
      setApplication(data.application);
    }
  };

  const handleUploadDocument = async (docType: DocumentType, file: File) => {
    if (!application) return;
    setChatError(null);

    const formData = new FormData();
    formData.append('docType', docType);
    formData.append('file', file);

    try {
      const res = await fetch(`/api/applications/${application.id}/documents`, {
        method: 'POST',
        body: formData,
      });
      const data = (await res.json()) as {
        application?: LoanApplication;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Document upload failed.');
      }
      if (data.application) {
        setApplication(data.application);
      }
    } catch (err) {
      setChatError(
        err instanceof Error ? err.message : 'Document upload failed.'
      );
    }
  };

  const handleSubmitApplication = async (signatureName: string) => {
    if (!application) return;
    setIsSubmitting(true);
    setSubmitError(null);

    try {
      const res = await fetch(`/api/applications/${application.id}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ signatureName }),
      });
      const data = (await res.json()) as {
        application?: LoanApplication;
        error?: string;
      };
      if (!res.ok || !data.application) {
        throw new Error(data.error || 'Could not submit application.');
      }
      setApplication(data.application);
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Could not submit application.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSelectTab = (tab: WorkspaceTab) => {
    setActiveTab(tab);
    setMobilePane('panel');
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex flex-col">
        <div className="h-16 bg-white border-b border-slate-200 px-6 flex items-center justify-between">
          <div className="h-5 w-36 bg-slate-200 rounded animate-pulse" />
          <div className="h-8 w-28 bg-slate-200 rounded animate-pulse" />
        </div>
        <div className="flex-1 flex items-center justify-center p-6">
          <div className="text-sm text-slate-500">
            Initializing Vehicle Financing Personal Agent workspace...
          </div>
        </div>
      </div>
    );
  }

  if (initError || !application) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2 text-[#DC2626] font-display font-semibold">
            <AlertTriangle className="w-5 h-5" aria-hidden="true" />
            <span>Connection Error</span>
          </div>
          <p className="text-sm text-slate-600">
            {initError || 'Unable to load your loan application workspace.'}
          </p>
          <button
            type="button"
            onClick={() => void initSession(false)}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#0F4C81] hover:bg-[#0c3d68] rounded-lg cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen flex flex-col bg-[#F8FAFC] text-slate-900 overflow-hidden">
      <TopBar
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        onOpenGuide={() => setIsGuideOpen(true)}
        onNewApplication={() => void handleNewApplication()}
        isCreatingNew={isCreatingNew}
      />

      {/* Mobile / Tablet Pane Switcher */}
      <div className="lg:hidden bg-white border-b border-slate-200 px-4 py-2 flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={() => setMobilePane('chat')}
          className={`flex-1 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
            mobilePane === 'chat'
              ? 'bg-[#0F4C81] text-white'
              : 'bg-slate-100 text-slate-700'
          }`}
        >
          Specialist Chat
        </button>
        <button
          type="button"
          onClick={() => {
            setActiveTab('application');
            setMobilePane('panel');
          }}
          className={`flex-1 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
            mobilePane === 'panel' && activeTab === 'application'
              ? 'bg-[#0F4C81] text-white'
              : 'bg-slate-100 text-slate-700'
          }`}
        >
          Application ({application.metrics.completionPercent}%)
        </button>
        <button
          type="button"
          onClick={() => {
            setActiveTab('documents');
            setMobilePane('panel');
          }}
          className={`flex-1 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
            mobilePane === 'panel' && activeTab === 'documents'
              ? 'bg-[#0F4C81] text-white'
              : 'bg-slate-100 text-slate-700'
          }`}
        >
          Docs ({application.metrics.requiredDocsVerifiedCount}/
          {application.metrics.requiredDocsTotalCount})
        </button>
      </div>

      {/* Main 3-Column Desktop Workspace */}
      <main className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left Progress & Checklist Sidebar (Desktop) */}
        <div className="hidden lg:flex">
          <ProgressSidebar
            application={application}
            onSelectSection={(sec) => {
              setFocusedSection(sec);
              setActiveTab('application');
            }}
            onSelectDoc={(docType) => {
              setFocusedDoc(docType);
              setActiveTab('documents');
            }}
            onSelectTab={handleSelectTab}
          />
        </div>

        {/* Center Conversational Agent */}
        <div
          className={`flex-1 flex flex-col min-w-0 ${
            mobilePane === 'chat' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          <ChatWorkspace
            application={application}
            isSending={isSending}
            chatError={chatError}
            onSendMessage={(text) => void handleSendMessage(text)}
            onUploadDocument={(docType, file) =>
              void handleUploadDocument(docType, file)
            }
            onSelectTab={handleSelectTab}
          />
        </div>

        {/* Right Live Record / Document Vault / Submit Panel */}
        <aside
          aria-label="Application record and documents"
          className={`w-full lg:w-[420px] xl:w-[450px] bg-white border-l border-slate-200 flex-col shrink-0 overflow-hidden ${
            mobilePane === 'panel' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          {/* Segmented Tabs */}
          <div className="p-3 border-b border-slate-200 bg-slate-50/60 shrink-0">
            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setActiveTab('application')}
                className={`py-1.5 px-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap truncate cursor-pointer ${
                  activeTab === 'application'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Application
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('documents')}
                className={`py-1.5 px-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap truncate cursor-pointer ${
                  activeTab === 'documents'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Documents ({application.metrics.requiredDocsVerifiedCount}/
                {application.metrics.requiredDocsTotalCount})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('submit')}
                className={`py-1.5 px-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap truncate cursor-pointer ${
                  activeTab === 'submit'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {application.status === 'submitted' ? 'Receipt' : 'Submit'}
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto">
            {activeTab === 'application' && (
              <ApplicationRecordTab
                application={application}
                focusedSection={focusedSection}
                onSavePatch={handleSavePatch}
              />
            )}
            {activeTab === 'documents' && (
              <DocumentVaultTab
                application={application}
                focusedDoc={focusedDoc}
                onUploadDocument={(docType, file) =>
                  void handleUploadDocument(docType, file)
                }
                onAskAboutDoc={(question) => void handleSendMessage(question)}
              />
            )}
            {activeTab === 'submit' && (
              <SubmitReviewTab
                application={application}
                isSubmitting={isSubmitting}
                submitError={submitError}
                onSubmitApplication={handleSubmitApplication}
                onSelectTab={handleSelectTab}
              />
            )}
          </div>
        </aside>
      </main>

      <BorrowingGuideDrawer
        isOpen={isGuideOpen}
        onClose={() => setIsGuideOpen(false)}
        onAskAgent={(q) => void handleSendMessage(q)}
      />
    </div>
  );
}
