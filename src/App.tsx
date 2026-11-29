/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import {
  isSubmittedApplication,
  type DocumentType,
  type EvaluationMetricsSummary,
  type LoanApplication,
  type LoanApplicationSummary,
  type StreamEvent,
} from './types/loan';
import { TopBar, type WorkspaceTab } from './components/TopBar';
import { ProgressSidebar } from './components/ProgressSidebar';
import { ChatWorkspace } from './components/ChatWorkspace';
import {
  ApplicationRecordTab,
  type ApplicationFormPatch,
} from './components/ApplicationRecordTab';
import { DocumentVaultTab } from './components/DocumentVaultTab';
import { SubmitReviewTab } from './components/SubmitReviewTab';
import { BorrowingGuideDrawer } from './components/BorrowingGuideDrawer';
import { EvaluationDrawer } from './components/EvaluationDrawer';
import { ApplicationsDrawer } from './components/ApplicationsDrawer';
import {
  clearSavedActiveAppId,
  getLocalApplicationById,
  getSavedActiveAppId,
  hasLocalApplicationActivity,
  loadLocalApplications,
  removeLocalApplication,
  saveLocalApplication,
  setSavedActiveAppId,
} from './utils/applicationStorage';

function mergeDraftIntoApplication(
  app: LoanApplication,
  draft: ApplicationFormPatch
): LoanApplication {
  const hasDraft = Boolean(
    (draft.personal && Object.keys(draft.personal).length > 0) ||
      (draft.employment && Object.keys(draft.employment).length > 0) ||
      (draft.income && Object.keys(draft.income).length > 0) ||
      (draft.loan && Object.keys(draft.loan).length > 0)
  );
  if (!hasDraft || isSubmittedApplication(app)) return app;

  return {
    ...app,
    updatedAt: new Date().toISOString(),
    personal: draft.personal ? { ...app.personal, ...draft.personal } : app.personal,
    employment: draft.employment
      ? { ...app.employment, ...draft.employment }
      : app.employment,
    income: draft.income ? { ...app.income, ...draft.income } : app.income,
    loan: draft.loan ? { ...app.loan, ...draft.loan } : app.loan,
  };
}

async function safeReadJson<T>(res: Response): Promise<T> {
  const raw = await res.text();
  const trimmed = raw.trim();
  if (!trimmed) {
    return {} as T;
  }
  if (trimmed.startsWith('<')) {
    if (res.status === 413) {
      throw new Error(
        'The uploaded file is too large for the server. Please upload a file under 10 MB.'
      );
    }
    throw new Error(
      `The server returned an unexpected non-JSON response (HTTP ${res.status}). Please refresh and try again.`
    );
  }
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    throw new Error(
      `Unable to parse server response (HTTP ${res.status}). Please try again.`
    );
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
  const [lastFailedMessage, setLastFailedMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isUnsubmitting, setIsUnsubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isUnderwriting, setIsUnderwriting] = useState(false);
  const [underwritingError, setUnderwritingError] = useState<string | null>(
    null
  );
  const [isCreditApproving, setIsCreditApproving] = useState(false);
  const [creditApprovalError, setCreditApprovalError] = useState<string | null>(
    null
  );
  const [isComplianceRunning, setIsComplianceRunning] = useState(false);
  const [complianceError, setComplianceError] = useState<string | null>(null);
  const [isVehicleVerifying, setIsVehicleVerifying] = useState(false);
  const [vehicleVerificationError, setVehicleVerificationError] = useState<
    string | null
  >(null);
  const [isClosingRunning, setIsClosingRunning] = useState(false);
  const [closingError, setClosingError] = useState<string | null>(null);
  const [isSigningClosing, setIsSigningClosing] = useState(false);
  const [closingSignError, setClosingSignError] = useState<string | null>(null);
  const [isRunningDecisionPipeline, setIsRunningDecisionPipeline] =
    useState(false);
  const [isCreatingNew, setIsCreatingNew] = useState(false);
  const [isGuideOpen, setIsGuideOpen] = useState(false);
  const [isEvalOpen, setIsEvalOpen] = useState(false);
  const [evalSummary, setEvalSummary] = useState<EvaluationMetricsSummary | null>(
    null
  );
  const [isEvalLoading, setIsEvalLoading] = useState(false);
  const [isAppsOpen, setIsAppsOpen] = useState(false);
  const [savedApplications, setSavedApplications] = useState<
    LoanApplicationSummary[]
  >([]);
  const [savedCounts, setSavedCounts] = useState({
    total: 0,
    complete: 0,
    incomplete: 0,
  });
  const [isAppsLoading, setIsAppsLoading] = useState(false);

  const latestApplicationRef = useRef<LoanApplication | null>(null);
  const pendingDraftRef = useRef<ApplicationFormPatch>({});

  useEffect(() => {
    latestApplicationRef.current = application;
    if (application) {
      setSavedActiveAppId(application.id);
      saveLocalApplication(application);
    }
  }, [application]);

  const flushSessionToStorageAndServer = useCallback((useKeepalive = false) => {
    const current = latestApplicationRef.current;
    if (!current) return;

    const draft = pendingDraftRef.current;
    const merged = mergeDraftIntoApplication(current, draft);
    if (!hasLocalApplicationActivity(merged)) return;

    setSavedActiveAppId(merged.id);
    saveLocalApplication(merged);

    if (useKeepalive) {
      try {
        void fetch(`/api/applications/${merged.id}/save`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...draft,
            application: merged,
          }),
          keepalive: true,
        });
      } catch {
        // Ignore network errors during page unload
      }
    }
  }, []);

  useEffect(() => {
    const handlePageHide = () => {
      flushSessionToStorageAndServer(true);
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushSessionToStorageAndServer(true);
      }
    };

    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handlePageHide);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handlePageHide);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [flushSessionToStorageAndServer]);

  const fetchApplications = useCallback(async () => {
    setIsAppsLoading(true);
    try {
      const res = await fetch('/api/applications');
      if (res.ok) {
        const data = await safeReadJson<{
          applications: LoanApplicationSummary[];
          counts: { total: number; complete: number; incomplete: number };
        }>(res);
        setSavedApplications(data.applications ?? []);
        if (data.counts) {
          setSavedCounts(data.counts);
        }
      }
    } catch {
      // Ignore transient network errors
    } finally {
      setIsAppsLoading(false);
    }
  }, []);

  const fetchEvaluations = useCallback(async () => {
    setIsEvalLoading(true);
    try {
      const res = await fetch('/api/evaluations');
      if (res.ok) {
        const data = await safeReadJson<{
          summary: EvaluationMetricsSummary;
        }>(res);
        setEvalSummary(data.summary);
      }
    } catch {
      // Ignore transient network errors
    } finally {
      setIsEvalLoading(false);
    }
  }, []);

  const handleResetEvaluations = useCallback(async () => {
    setIsEvalLoading(true);
    try {
      const res = await fetch('/api/evaluations/reset', { method: 'POST' });
      if (res.ok) {
        const data = await safeReadJson<{
          summary: EvaluationMetricsSummary;
        }>(res);
        setEvalSummary(data.summary);
      }
    } catch {
      // Ignore transient network errors
    } finally {
      setIsEvalLoading(false);
    }
  }, []);

  const syncLocalAppsToServer = useCallback(async () => {
    const localApps = loadLocalApplications();
    if (localApps.length === 0) return;
    try {
      const res = await fetch('/api/applications/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ applications: localApps }),
      });
      if (res.ok) {
        const data = await safeReadJson<{
          applications?: LoanApplicationSummary[];
          counts?: { total: number; complete: number; incomplete: number };
        }>(res);
        if (data.applications) {
          setSavedApplications(data.applications);
        }
        if (data.counts) {
          setSavedCounts(data.counts);
        }
      }
    } catch {
      // Ignore restore network errors and continue
    }
  }, []);

  const initSession = useCallback(
    async (forceNew = false) => {
      setLoading(true);
      setInitError(null);
      setChatError(null);
      setLastFailedMessage(null);
      setSubmitError(null);
      setUnderwritingError(null);
      setCreditApprovalError(null);
      setComplianceError(null);
      setVehicleVerificationError(null);
      setClosingError(null);
      setClosingSignError(null);
      pendingDraftRef.current = {};

      try {
        await syncLocalAppsToServer();
        const existingId = !forceNew ? getSavedActiveAppId() : null;

        if (existingId) {
          const res = await fetch(`/api/applications/${existingId}`);
          if (res.ok) {
            const data = await safeReadJson<{ application: LoanApplication }>(res);
            setApplication(data.application);
            setSavedActiveAppId(data.application.id);
            saveLocalApplication(data.application);
            setLoading(false);
            return;
          }

          const localFallback = getLocalApplicationById(existingId);
          if (localFallback) {
            const restoreRes = await fetch(`/api/applications/${existingId}/save`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ application: localFallback }),
            });
            if (restoreRes.ok) {
              const restored = await safeReadJson<{ application: LoanApplication }>(
                restoreRes
              );
              setApplication(restored.application);
              setSavedActiveAppId(restored.application.id);
              saveLocalApplication(restored.application);
              setLoading(false);
              return;
            }
          }
        }

        const createRes = await fetch('/api/applications', { method: 'POST' });
        const created = await safeReadJson<{
          application?: LoanApplication;
          error?: string;
        }>(createRes);
        if (!createRes.ok || !created.application) {
          throw new Error(
            created.error || 'Could not start a new loan application session.'
          );
        }
        setSavedActiveAppId(created.application.id);
        setApplication(created.application);
      } catch (err) {
        setInitError(
          err instanceof Error ? err.message : 'Unable to connect to the server.'
        );
      } finally {
        setLoading(false);
      }
    },
    [syncLocalAppsToServer]
  );

  useEffect(() => {
    void initSession(false).then(() => {
      void fetchApplications();
      void fetchEvaluations();
    });
  }, [initSession, fetchEvaluations, fetchApplications]);

  useEffect(() => {
    if (isEvalOpen) {
      void fetchEvaluations();
    }
  }, [isEvalOpen, fetchEvaluations]);

  useEffect(() => {
    if (isAppsOpen) {
      void syncLocalAppsToServer().then(() => fetchApplications());
    }
  }, [isAppsOpen, fetchApplications, syncLocalAppsToServer]);

  // Real-time Server-Sent Events subscription
  const appId = application?.id;
  useEffect(() => {
    if (!appId) return;

    const source = new EventSource(`/api/applications/${appId}/events`);
    source.onmessage = (event) => {
      try {
        const parsed = JSON.parse(event.data) as StreamEvent;
        if (parsed.type === 'application_sync') {
          const currentApp = latestApplicationRef.current;
          const prevWasSubmitted = isSubmittedApplication(currentApp);
          const nextIsSubmitted = isSubmittedApplication(parsed.application);
          if (
            currentApp &&
            currentApp.updatedAt === parsed.application.updatedAt &&
            currentApp.status === parsed.application.status &&
            currentApp.metrics.completionPercent ===
              parsed.application.metrics.completionPercent
          ) {
            return;
          }
          setApplication(parsed.application);
          if (currentApp && !prevWasSubmitted && nextIsSubmitted) {
            setActiveTab('submit');
          }
          void fetchApplications();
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
        } else if (parsed.type === 'vehicle_verification_sync') {
          setApplication((prev) =>
            prev ? { ...prev, vehicleVerification: parsed.vehicleVerification } : prev
          );
        } else if (parsed.type === 'underwriting_sync') {
          setApplication((prev) =>
            prev ? { ...prev, underwriting: parsed.underwriting } : prev
          );
        } else if (parsed.type === 'credit_approval_sync') {
          setApplication((prev) =>
            prev ? { ...prev, creditApproval: parsed.creditApproval } : prev
          );
        } else if (parsed.type === 'compliance_sync') {
          setApplication((prev) =>
            prev ? { ...prev, compliance: parsed.compliance } : prev
          );
        } else if (parsed.type === 'closing_sync') {
          setApplication((prev) =>
            prev ? { ...prev, closing: parsed.closing } : prev
          );
        } else if (parsed.type === 'evaluation_sync') {
          setEvalSummary(parsed.summary);
        }
      } catch {
        // Ignore malformed heartbeat/event chunks
      }
    };

    return () => {
      source.close();
    };
  }, [appId]);

  const flushCurrentDraftToServer = async () => {
    const current = latestApplicationRef.current;
    const draft = pendingDraftRef.current;
    if (!current) return current;
    const hasDraft = Boolean(
      (draft.personal && Object.keys(draft.personal).length > 0) ||
        (draft.employment && Object.keys(draft.employment).length > 0) ||
        (draft.income && Object.keys(draft.income).length > 0) ||
        (draft.loan && Object.keys(draft.loan).length > 0)
    );
    if (!hasDraft) return current;

    const merged = mergeDraftIntoApplication(current, draft);
    pendingDraftRef.current = {};
    saveLocalApplication(merged);
    try {
      const res = await fetch(`/api/applications/${current.id}/save`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...draft, application: merged }),
      });
      if (res.ok) {
        const data = await safeReadJson<{ application: LoanApplication }>(res);
        saveLocalApplication(data.application);
        return data.application;
      }
    } catch {
      // Keep local snapshot saved even if network fails
    }
    return merged;
  };

  const handleNewApplication = async () => {
    setIsCreatingNew(true);
    const latestCurrent = await flushCurrentDraftToServer();
    if (
      latestCurrent &&
      !isSubmittedApplication(latestCurrent) &&
      latestCurrent.status !== 'abandoned' &&
      hasLocalApplicationActivity(latestCurrent)
    ) {
      try {
        const res = await fetch(`/api/applications/${latestCurrent.id}/abandon`, {
          method: 'POST',
        });
        if (res.ok) {
          const data = await safeReadJson<{
            application?: LoanApplication;
            summary?: EvaluationMetricsSummary;
          }>(res);
          if (data.application) {
            saveLocalApplication(data.application);
          }
          if (data.summary) {
            setEvalSummary(data.summary);
          }
        }
      } catch {
        // Proceed with creating a new session even if abandon beacon fails
      }
    }
    await initSession(true);
    await fetchApplications();
    setActiveTab('application');
    setMobilePane('chat');
    setIsCreatingNew(false);
  };

  const handleSelectSavedApplication = async (
    summary: LoanApplicationSummary
  ) => {
    setChatError(null);
    setLastFailedMessage(null);
    setSubmitError(null);
    setUnderwritingError(null);
    setCreditApprovalError(null);
    setComplianceError(null);
    setVehicleVerificationError(null);
    setClosingError(null);
    setClosingSignError(null);

    if (application && summary.id === application.id) {
      setActiveTab(summary.isComplete ? 'submit' : 'application');
      setIsAppsOpen(false);
      return;
    }

    await flushCurrentDraftToServer();

    try {
      const endpoint =
        summary.status === 'abandoned'
          ? `/api/applications/${summary.id}/resume`
          : `/api/applications/${summary.id}`;
      const method = summary.status === 'abandoned' ? 'POST' : 'GET';
      const res = await fetch(endpoint, { method });
      if (!res.ok) {
        throw new Error('Could not load the selected application.');
      }
      const data = await safeReadJson<{
        application: LoanApplication;
        summary?: EvaluationMetricsSummary;
      }>(res);
      pendingDraftRef.current = {};
      setSavedActiveAppId(data.application.id);
      saveLocalApplication(data.application);
      setApplication(data.application);
      if (data.summary) {
        setEvalSummary(data.summary);
      }
      setActiveTab(
        isSubmittedApplication(data.application)
          ? 'submit'
          : data.application.status === 'awaiting_documents'
          ? 'documents'
          : 'application'
      );
      setMobilePane('chat');
      setIsAppsOpen(false);
      void fetchApplications();
    } catch {
      // Keep drawer open if load fails
    }
  };

  const handleDeleteSavedApplication = async (id: string) => {
    removeLocalApplication(id);
    if (application?.id === id) {
      clearSavedActiveAppId();
    }
    try {
      const res = await fetch(`/api/applications/${id}`, { method: 'DELETE' });
      if (res.ok) {
        const data = await safeReadJson<{
          summary?: EvaluationMetricsSummary;
        }>(res);
        if (data.summary) {
          setEvalSummary(data.summary);
        }
      }
      if (application?.id === id) {
        await initSession(true);
        setActiveTab('application');
      }
      await fetchApplications();
    } catch {
      // Ignore transient delete errors
    }
  };

  const handleSendMessage = async (text: string) => {
    if (!application) return;
    setIsSending(true);
    setChatError(null);
    setLastFailedMessage(null);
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

      const data = await safeReadJson<{
        application?: LoanApplication;
        error?: string;
        retryable?: boolean;
      }>(res);

      if (!res.ok || !data.application) {
        let message =
          data.error || 'The loan specialist could not process that message.';
        if (message.trim().startsWith('{')) {
          try {
            const parsed = JSON.parse(message) as {
              error?: { message?: string };
            };
            if (parsed?.error?.message) {
              message = parsed.error.message;
            }
          } catch {
            // Keep original message
          }
        }
        throw new Error(message);
      }

      const prevApp = latestApplicationRef.current;
      const prevWasSubmitted = isSubmittedApplication(prevApp);
      setApplication(data.application);
      if (prevApp && !prevWasSubmitted && isSubmittedApplication(data.application)) {
        setActiveTab('submit');
      }
    } catch (err) {
      setChatError(
        err instanceof Error ? err.message : 'Unable to send message.'
      );
      setLastFailedMessage(text);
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

  const handleRetryLastMessage = () => {
    if (!lastFailedMessage || isSending) return;
    void handleSendMessage(lastFailedMessage);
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
      const data = await safeReadJson<{ application: LoanApplication }>(res);
      setApplication(data.application);
    }
  };

  const handleUploadDocument = async (docType: DocumentType, file: File) => {
    if (!application) return;
    setChatError(null);

    if (file.size > 10 * 1024 * 1024) {
      setChatError(
        'The selected file exceeds the 10 MB upload limit. Please upload a smaller file.'
      );
      return;
    }

    const formData = new FormData();
    formData.append('docType', docType);
    formData.append('file', file);

    try {
      const res = await fetch(`/api/applications/${application.id}/documents`, {
        method: 'POST',
        body: formData,
      });
      const data = await safeReadJson<{
        application?: LoanApplication;
        error?: string;
      }>(res);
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
      const data = await safeReadJson<{
        application?: LoanApplication;
        error?: string;
      }>(res);
      if (!res.ok || !data.application) {
        throw new Error(data.error || 'Could not submit application.');
      }
      saveLocalApplication(data.application);
      setApplication(data.application);
      void fetchApplications();
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Could not submit application.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUnsubmitApplication = async () => {
    if (!application || isUnsubmitting) return;
    setIsUnsubmitting(true);
    setSubmitError(null);

    try {
      const res = await fetch(`/api/applications/${application.id}/unsubmit`, {
        method: 'POST',
      });
      const data = await safeReadJson<{
        application?: LoanApplication;
        summary?: EvaluationMetricsSummary;
        error?: string;
      }>(res);
      if (!res.ok || !data.application) {
        throw new Error(data.error || 'Could not reopen application.');
      }
      saveLocalApplication(data.application);
      setApplication(data.application);
      if (data.summary) {
        setEvalSummary(data.summary);
      }
      void fetchApplications();
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Could not reopen application.'
      );
    } finally {
      setIsUnsubmitting(false);
    }
  };

  const handleRunUnderwriting = async () => {
    if (!application || isUnderwriting) return;
    setIsUnderwriting(true);
    setUnderwritingError(null);

    try {
      const res = await fetch(`/api/applications/${application.id}/underwrite`, {
        method: 'POST',
      });
      const data = await safeReadJson<{
        application?: LoanApplication;
        error?: string;
      }>(res);
      if (!res.ok || !data.application) {
        throw new Error(data.error || 'Unable to run underwriting review.');
      }
      saveLocalApplication(data.application);
      setApplication(data.application);
      void fetchApplications();
      void fetchEvaluations();
    } catch (err) {
      setUnderwritingError(
        err instanceof Error
          ? err.message
          : 'Unable to run underwriting review.'
      );
    } finally {
      setIsUnderwriting(false);
    }
  };

  const handleRunCompliance = async () => {
    if (!application || isComplianceRunning || isRunningDecisionPipeline) return;
    setIsComplianceRunning(true);
    setComplianceError(null);

    try {
      const res = await fetch(`/api/applications/${application.id}/compliance`, {
        method: 'POST',
      });
      const data = await safeReadJson<{
        application?: LoanApplication;
        error?: string;
      }>(res);
      if (!res.ok || !data.application) {
        throw new Error(
          data.error || 'Unable to run conditions and compliance check.'
        );
      }
      saveLocalApplication(data.application);
      setApplication(data.application);
      void fetchApplications();
      void fetchEvaluations();
    } catch (err) {
      setComplianceError(
        err instanceof Error
          ? err.message
          : 'Unable to run conditions and compliance check.'
      );
    } finally {
      setIsComplianceRunning(false);
    }
  };

  const handleRunCreditApproval = async () => {
    if (!application || isCreditApproving || isRunningDecisionPipeline) return;
    setIsCreditApproving(true);
    setCreditApprovalError(null);

    try {
      const res = await fetch(
        `/api/applications/${application.id}/credit-approval`,
        {
          method: 'POST',
        }
      );
      const data = await safeReadJson<{
        application?: LoanApplication;
        error?: string;
      }>(res);
      if (!res.ok || !data.application) {
        throw new Error(data.error || 'Unable to run credit approval.');
      }
      saveLocalApplication(data.application);
      setApplication(data.application);
      void fetchApplications();
      void fetchEvaluations();
    } catch (err) {
      setCreditApprovalError(
        err instanceof Error ? err.message : 'Unable to run credit approval.'
      );
    } finally {
      setIsCreditApproving(false);
    }
  };

  const handleRunVehicleVerification = async () => {
    if (!application || isVehicleVerifying || isRunningDecisionPipeline) return;
    setIsVehicleVerifying(true);
    setVehicleVerificationError(null);

    try {
      const res = await fetch(
        `/api/applications/${application.id}/vehicle-verification`,
        {
          method: 'POST',
        }
      );
      const data = await safeReadJson<{
        application?: LoanApplication;
        error?: string;
      }>(res);
      if (!res.ok || !data.application) {
        throw new Error(
          data.error || 'Unable to run vehicle and collateral verification.'
        );
      }
      saveLocalApplication(data.application);
      setApplication(data.application);
      void fetchApplications();
      void fetchEvaluations();
    } catch (err) {
      setVehicleVerificationError(
        err instanceof Error
          ? err.message
          : 'Unable to run vehicle and collateral verification.'
      );
    } finally {
      setIsVehicleVerifying(false);
    }
  };

  const handleRunClosingProcessing = async () => {
    if (!application || isClosingRunning || isRunningDecisionPipeline) return;
    setIsClosingRunning(true);
    setClosingError(null);

    try {
      const res = await fetch(`/api/applications/${application.id}/closing`, {
        method: 'POST',
      });
      const data = await safeReadJson<{
        application?: LoanApplication;
        error?: string;
      }>(res);
      if (!res.ok || !data.application) {
        throw new Error(
          data.error || 'Unable to run closing and processing workflow.'
        );
      }
      saveLocalApplication(data.application);
      setApplication(data.application);
      void fetchApplications();
      void fetchEvaluations();
    } catch (err) {
      setClosingError(
        err instanceof Error
          ? err.message
          : 'Unable to run closing and processing workflow.'
      );
    } finally {
      setIsClosingRunning(false);
    }
  };

  const handleSignClosingDocuments = async (signerName: string) => {
    if (!application || isSigningClosing) return;
    setIsSigningClosing(true);
    setClosingSignError(null);

    try {
      const res = await fetch(
        `/api/applications/${application.id}/closing/sign`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ signerName }),
        }
      );
      const data = await safeReadJson<{
        application?: LoanApplication;
        error?: string;
      }>(res);
      if (!res.ok || !data.application) {
        throw new Error(
          data.error || 'Unable to record closing document signature.'
        );
      }
      saveLocalApplication(data.application);
      setApplication(data.application);
      void fetchApplications();
    } catch (err) {
      setClosingSignError(
        err instanceof Error
          ? err.message
          : 'Unable to record closing document signature.'
      );
    } finally {
      setIsSigningClosing(false);
    }
  };

  const handleRunFullDecisionWorkflow = async () => {
    if (
      !application ||
      isRunningDecisionPipeline ||
      isVehicleVerifying ||
      isUnderwriting ||
      isComplianceRunning ||
      isCreditApproving ||
      isClosingRunning
    ) {
      return;
    }
    setIsRunningDecisionPipeline(true);
    setVehicleVerificationError(null);
    setUnderwritingError(null);
    setComplianceError(null);
    setCreditApprovalError(null);
    setClosingError(null);

    try {
      const res = await fetch(
        `/api/applications/${application.id}/decision-workflow`,
        {
          method: 'POST',
        }
      );
      const data = await safeReadJson<{
        application?: LoanApplication;
        error?: string;
      }>(res);
      if (!res.ok || !data.application) {
        throw new Error(data.error || 'Unable to run full decision pipeline.');
      }
      saveLocalApplication(data.application);
      setApplication(data.application);
      void fetchApplications();
      void fetchEvaluations();
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Unable to run full decision pipeline.';
      setUnderwritingError(message);
    } finally {
      setIsRunningDecisionPipeline(false);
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
        isSubmitted={isSubmittedApplication(application)}
        onSelectTab={handleSelectTab}
        onOpenApplications={() => setIsAppsOpen(true)}
        savedAppsCount={savedCounts.total}
        onOpenGuide={() => setIsGuideOpen(true)}
        onOpenEvaluations={() => setIsEvalOpen(true)}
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
          Chat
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
          Form ({application.metrics.completionPercent}%)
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
        <button
          type="button"
          onClick={() => setIsAppsOpen(true)}
          className="px-2.5 py-1.5 text-xs font-semibold rounded-md bg-slate-100 text-slate-700 hover:bg-slate-200 transition-colors shrink-0 cursor-pointer"
        >
          Saved ({savedCounts.total})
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
            onRetryLastMessage={
              lastFailedMessage ? handleRetryLastMessage : undefined
            }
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
            <div className="grid grid-cols-[0.82fr_1.03fr_1.35fr] gap-1 p-1 bg-slate-100 rounded-lg">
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
                {isSubmittedApplication(application)
                  ? `Decision Suite (${application.metrics.completionPercent}%)`
                  : `Review & Submit (${application.metrics.completionPercent}%)`}
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto">
            {activeTab === 'application' && (
              <ApplicationRecordTab
                application={application}
                focusedSection={focusedSection}
                onSavePatch={handleSavePatch}
                onDraftChange={(patch) => {
                  pendingDraftRef.current = patch;
                }}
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
                isUnsubmitting={isUnsubmitting}
                submitError={submitError}
                isUnderwriting={isUnderwriting}
                underwritingError={underwritingError}
                isVehicleVerifying={isVehicleVerifying}
                vehicleVerificationError={vehicleVerificationError}
                isCreditApproving={isCreditApproving}
                creditApprovalError={creditApprovalError}
                isComplianceRunning={isComplianceRunning}
                complianceError={complianceError}
                isClosingRunning={isClosingRunning}
                closingError={closingError}
                isSigningClosing={isSigningClosing}
                closingSignError={closingSignError}
                isRunningDecisionPipeline={isRunningDecisionPipeline}
                onRunVehicleVerification={handleRunVehicleVerification}
                onRunUnderwriting={handleRunUnderwriting}
                onRunCompliance={handleRunCompliance}
                onRunCreditApproval={handleRunCreditApproval}
                onRunClosingProcessing={handleRunClosingProcessing}
                onSignClosingDocuments={handleSignClosingDocuments}
                onRunFullDecisionWorkflow={handleRunFullDecisionWorkflow}
                onSubmitApplication={handleSubmitApplication}
                onUnsubmitApplication={handleUnsubmitApplication}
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

      <EvaluationDrawer
        isOpen={isEvalOpen}
        summary={evalSummary}
        isLoading={isEvalLoading}
        onRefresh={() => void fetchEvaluations()}
        onReset={() => void handleResetEvaluations()}
        onClose={() => setIsEvalOpen(false)}
      />

      <ApplicationsDrawer
        isOpen={isAppsOpen}
        currentApplicationId={application.id}
        applications={savedApplications}
        counts={savedCounts}
        isLoading={isAppsLoading}
        onRefresh={() => void fetchApplications()}
        onSelectApplication={(item) => void handleSelectSavedApplication(item)}
        onDeleteApplication={(id) => void handleDeleteSavedApplication(id)}
        onClose={() => setIsAppsOpen(false)}
      />
    </div>
  );
}
