import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import {
  GeminiUpstreamError,
  broadcastToAllClients,
  createApplication,
  customerExperienceAgent,
  deleteApplication,
  getApplication,
  getEvaluationSummary,
  handleAgentTurn,
  listApplicationSummaries,
  markApplicationAbandoned,
  processDocumentVerification,
  recordUserManualPatch,
  registerSseClient,
  resetEvaluationMetrics,
  restoreApplications,
  resumeApplication,
  runVehicleVerificationWorkflow,
  saveApplication,
  unregisterSseClient,
  unsubmitApplication,
  updateDocumentStatus,
} from './server/customerExperienceAgent.ts';
import {
  runComplianceWorkflow,
  runCreditApprovalWorkflow,
  runFullDecisionWorkflow,
  runUnderwritingWorkflow,
  underwritingCreditDecisioningAgent,
} from './server/underwritingCreditDecisioningAgent.ts';
import {
  closingProcessingAgent,
  runClosingProcessingWorkflow,
  signClosingDocuments,
} from './server/closingProcessingAgent.ts';
import {
  getBorrowingGuide,
  getLoanFaqs,
  searchLoanKnowledge,
} from './server/knowledgeBase.ts';
import {
  isSubmittedApplication,
  type DocumentType,
  type LoanApplication,
} from './src/types/loan.ts';

const PORT = Number(process.env.PORT || 3000);
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

const VALID_DOC_TYPES: DocumentType[] = [
  'government_id',
  'proof_of_income',
  'vehicle_purchase_agreement',
  'auto_insurance',
];

async function startServer() {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      customerExperienceAgent: customerExperienceAgent.meta,
      underwritingCreditDecisioningAgent:
        underwritingCreditDecisioningAgent.meta,
      closingProcessingAgent: closingProcessingAgent.meta,
    });
  });

  // Knowledge base JSON retrieval endpoints
  app.get('/api/knowledge/borrowing-guide', (_req, res) => {
    res.json(getBorrowingGuide());
  });

  app.get('/api/knowledge/faq', (req, res) => {
    const query = String(req.query?.q ?? '').trim();
    if (query) {
      res.json(searchLoanKnowledge(query));
      return;
    }
    res.json(getLoanFaqs());
  });

  // LLM quality & performance evaluation endpoints
  app.get('/api/evaluations', (_req, res) => {
    res.json({ summary: getEvaluationSummary() });
  });

  app.post('/api/evaluations/reset', (_req, res) => {
    const summary = resetEvaluationMetrics();
    res.json({ summary });
  });

  // List stored complete and incomplete loan applications
  app.get('/api/applications', (req, res) => {
    const rawStatus = String(req.query?.status ?? 'all').toLowerCase();
    const filter =
      rawStatus === 'complete' || rawStatus === 'incomplete'
        ? rawStatus
        : 'all';
    const query = String(req.query?.q ?? '').trim();
    const result = listApplicationSummaries({ filter, query });
    res.json(result);
  });

  // Create a new loan application session
  app.post('/api/applications', (_req, res) => {
    const application = createApplication();
    res.status(201).json({ application });
  });

  // Restore locally cached applications (submitted and unsubmitted) after server restarts
  app.post('/api/applications/restore', (req, res) => {
    const incoming = Array.isArray(req.body?.applications)
      ? (req.body.applications as LoanApplication[])
      : [];
    const restoredCount = restoreApplications(incoming);
    for (const appRecord of incoming) {
      if (appRecord?.id) {
        const stored = getApplication(appRecord.id);
        if (stored && !isSubmittedApplication(stored) && stored.status !== 'abandoned') {
          const detFields =
            customerExperienceAgent.origination.applyDeterministicChatBackfill(stored);
          if (detFields.length > 0) {
            customerExperienceAgent.loanApplication.saveApplication(stored);
          }
          customerExperienceAgent.origination.scheduleBackgroundChatBackfill(stored.id);
        }
      }
    }
    const result = listApplicationSummaries({ filter: 'all', query: '' });
    if (restoredCount > 0) {
      broadcastToAllClients({
        type: 'evaluation_sync',
        summary: getEvaluationSummary(),
      });
    }
    res.json({ restoredCount, ...result });
  });

  // Get an existing loan application
  app.get('/api/applications/:id', (req, res) => {
    const application = getApplication(req.params.id);
    if (!application) {
      res.status(404).json({ error: 'Loan application session not found.' });
      return;
    }
    if (!isSubmittedApplication(application) && application.status !== 'abandoned') {
      const detFields =
        customerExperienceAgent.origination.applyDeterministicChatBackfill(application);
      if (detFields.length > 0) {
        customerExperienceAgent.loanApplication.saveApplication(application);
      }
      customerExperienceAgent.origination.scheduleBackgroundChatBackfill(application.id);
    }
    res.json({ application });
  });

  // Delete a stored loan application
  app.delete('/api/applications/:id', (req, res) => {
    const removed = deleteApplication(req.params.id);
    if (!removed) {
      res.status(404).json({ error: 'Loan application session not found.' });
      return;
    }
    const summary = getEvaluationSummary();
    broadcastToAllClients({ type: 'evaluation_sync', summary });
    res.json({ ok: true, summary });
  });

  // Direct inline form edits from the Application Record panel
  app.patch('/api/applications/:id', (req, res) => {
    const application = getApplication(req.params.id);
    if (!application) {
      res.status(404).json({ error: 'Loan application session not found.' });
      return;
    }
    if (isSubmittedApplication(application)) {
      res.status(400).json({ error: 'Submitted applications cannot be edited.' });
      return;
    }

    const body = req.body as {
      personal?: Partial<typeof application.personal>;
      employment?: Partial<typeof application.employment>;
      income?: Partial<typeof application.income>;
      loan?: Partial<typeof application.loan>;
    };

    if (body.personal) {
      recordUserManualPatch(
        application.id,
        'personal',
        body.personal as Record<string, unknown>
      );
      application.personal = { ...application.personal, ...body.personal };
    }
    if (body.employment) {
      recordUserManualPatch(
        application.id,
        'employment',
        body.employment as Record<string, unknown>
      );
      application.employment = { ...application.employment, ...body.employment };
    }
    if (body.income) {
      recordUserManualPatch(
        application.id,
        'income',
        body.income as Record<string, unknown>
      );
      application.income = { ...application.income, ...body.income };
    }
    if (body.loan) {
      recordUserManualPatch(
        application.id,
        'loan',
        body.loan as Record<string, unknown>
      );
      application.loan = { ...application.loan, ...body.loan };
    }

    const updated = saveApplication(application);
    if (
      updated.metrics.readyToSubmit &&
      !isSubmittedApplication(updated) &&
      !updated.autoSubmitSuppressed
    ) {
      void customerExperienceAgent.origination
        .reviewAndAutoSubmitApplication(updated.id, {
          triggerSource: 'form_update',
          emitSubmissionChatMessage: true,
        })
        .catch((err) => {
          console.warn('Auto review & submission failed after PATCH:', err);
        });
    }
    res.json({ application: updated });
  });

  // Persist latest pending draft edits or fallback snapshot (supports keepalive/pagehide)
  app.post('/api/applications/:id/save', (req, res) => {
    let application = getApplication(req.params.id);
    const body = (req.body ?? {}) as {
      application?: LoanApplication;
      personal?: Partial<LoanApplication['personal']>;
      employment?: Partial<LoanApplication['employment']>;
      income?: Partial<LoanApplication['income']>;
      loan?: Partial<LoanApplication['loan']>;
    };

    if (!application && body.application && body.application.id === req.params.id) {
      restoreApplications([body.application]);
      application = getApplication(req.params.id);
    }

    if (!application) {
      res.status(404).json({ error: 'Loan application session not found.' });
      return;
    }

    if (!isSubmittedApplication(application)) {
      if (body.personal) {
        application.personal = { ...application.personal, ...body.personal };
      }
      if (body.employment) {
        application.employment = { ...application.employment, ...body.employment };
      }
      if (body.income) {
        application.income = { ...application.income, ...body.income };
      }
      if (body.loan) {
        application.loan = { ...application.loan, ...body.loan };
      }
    }

    const updated = saveApplication(application);
    if (
      updated.metrics.readyToSubmit &&
      !isSubmittedApplication(updated) &&
      !updated.autoSubmitSuppressed
    ) {
      void customerExperienceAgent.origination
        .reviewAndAutoSubmitApplication(updated.id, {
          triggerSource: 'form_update',
          emitSubmissionChatMessage: true,
        })
        .catch((err) => {
          console.warn('Auto review & submission failed after save:', err);
        });
    }
    res.json({ application: updated });
  });

  // Reopen a submitted application back into an editable unsubmitted draft
  app.post('/api/applications/:id/unsubmit', (req, res) => {
    const application = getApplication(req.params.id);
    if (!application) {
      res.status(404).json({ error: 'Loan application session not found.' });
      return;
    }
    const updated = unsubmitApplication(application.id) ?? application;
    const summary = getEvaluationSummary();
    broadcastToAllClients({ type: 'evaluation_sync', summary });
    res.json({ application: updated, summary });
  });

  // Explicitly mark an unsubmitted session as abandoned
  app.post('/api/applications/:id/abandon', (req, res) => {
    const application = getApplication(req.params.id);
    if (!application) {
      res.status(404).json({ error: 'Loan application session not found.' });
      return;
    }
    const updated = markApplicationAbandoned(application.id) ?? application;
    const summary = getEvaluationSummary();
    broadcastToAllClients({ type: 'evaluation_sync', summary });
    res.json({ application: updated, summary });
  });

  // Resume a previously abandoned or incomplete application
  app.post('/api/applications/:id/resume', (req, res) => {
    const application = getApplication(req.params.id);
    if (!application) {
      res.status(404).json({ error: 'Loan application session not found.' });
      return;
    }
    const updated = resumeApplication(application.id) ?? application;
    if (!isSubmittedApplication(updated) && updated.status !== 'abandoned') {
      const detFields =
        customerExperienceAgent.origination.applyDeterministicChatBackfill(updated);
      if (detFields.length > 0) {
        customerExperienceAgent.loanApplication.saveApplication(updated);
      }
      customerExperienceAgent.origination.scheduleBackgroundChatBackfill(updated.id);
    }
    const summary = getEvaluationSummary();
    broadcastToAllClients({ type: 'evaluation_sync', summary });
    res.json({ application: updated, summary });
  });

  // Reconcile any missing application fields from past chat responses
  app.post('/api/applications/:id/sync-from-chat', async (req, res) => {
    const application = getApplication(req.params.id);
    if (!application) {
      res.status(404).json({ error: 'Loan application session not found.' });
      return;
    }
    try {
      const updatedFields =
        await customerExperienceAgent.origination.backfillApplicationDetailsFromChatHistory(
          application,
          { force: true }
        );
      let latest = getApplication(application.id) ?? application;
      if (
        latest.metrics.readyToSubmit &&
        !isSubmittedApplication(latest) &&
        !latest.autoSubmitSuppressed
      ) {
        const autoResult =
          await customerExperienceAgent.origination.reviewAndAutoSubmitApplication(
            latest.id,
            {
              triggerSource: 'chat_update',
              emitSubmissionChatMessage: true,
            }
          );
        if (autoResult) {
          latest = autoResult.application;
        }
      }
      res.json({ application: latest, updatedFields });
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Unable to sync application details from chat history.';
      res.status(500).json({ error: message });
    }
  });

  // Real-time Server-Sent Events stream for document status & application sync
  app.get('/api/applications/:id/events', (req, res) => {
    const application = getApplication(req.params.id);
    if (!application) {
      res.status(404).json({ error: 'Loan application session not found.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    registerSseClient(application.id, res);
    res.write(
      `data: ${JSON.stringify({ type: 'application_sync', application })}\n\n`
    );
    res.write(
      `data: ${JSON.stringify({
        type: 'evaluation_sync',
        summary: getEvaluationSummary(),
      })}\n\n`
    );

    const heartbeat = setInterval(() => {
      try {
        res.write(': heartbeat\n\n');
      } catch {
        clearInterval(heartbeat);
      }
    }, 20000);

    req.on('close', () => {
      clearInterval(heartbeat);
      unregisterSseClient(application.id, res);
    });
  });

  // Send a message to the Gemini loan application agent
  app.post('/api/applications/:id/chat', async (req, res) => {
    const application = getApplication(req.params.id);
    if (!application) {
      res.status(404).json({ error: 'Loan application session not found.' });
      return;
    }

    const messageText = String(req.body?.message ?? '').trim();
    if (!messageText) {
      res.status(400).json({ error: 'Message text is required.' });
      return;
    }

    try {
      const result = await handleAgentTurn(application, messageText);
      res.json(result);
    } catch (err) {
      if (err instanceof GeminiUpstreamError) {
        res.status(err.httpStatus).json({
          error: err.message,
          code: err.code,
          retryable: err.retryable,
        });
        return;
      }
      const errorMessage =
        err instanceof Error ? err.message : 'Unable to reach the loan assistant.';
      res.status(500).json({ error: errorMessage, retryable: false });
    }
  });

  // Upload a document with real-time SSE verification status pipeline
  app.post('/api/applications/:id/documents', (req, res) => {
    upload.single('file')(req, res, (uploadErr) => {
      if (uploadErr) {
        if (
          uploadErr instanceof multer.MulterError &&
          uploadErr.code === 'LIMIT_FILE_SIZE'
        ) {
          res.status(413).json({
            error:
              'File exceeds the 10 MB upload limit. Please upload a smaller file.',
          });
          return;
        }
        res.status(400).json({
          error:
            uploadErr instanceof Error
              ? uploadErr.message
              : 'Unable to process uploaded file.',
        });
        return;
      }

      const application = getApplication(req.params.id);
      if (!application) {
        res.status(404).json({ error: 'Loan application session not found.' });
        return;
      }

      const docType = String(req.body?.docType ?? '') as DocumentType;
      if (!VALID_DOC_TYPES.includes(docType)) {
        res.status(400).json({ error: 'Invalid document type specified.' });
        return;
      }

      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Please select a file to upload.' });
        return;
      }

      const updated = updateDocumentStatus(application.id, docType, 'uploading', 15, {
        fileName: file.originalname,
        fileSize: file.size,
        mimeType: file.mimetype,
        uploadedAt: new Date().toISOString(),
        verificationNote: 'Uploading encrypted document to the Document Vault...',
      });

      res.status(202).json({ application: updated });

      // Run multi-stage multimodal verification asynchronously, streaming updates over SSE
      void processDocumentVerification(application, docType, {
        buffer: file.buffer,
        originalname: file.originalname,
        mimetype: file.mimetype,
        size: file.size,
      });
    });
  });

  // Final submission endpoint
  app.post('/api/applications/:id/submit', (req, res) => {
    const application = getApplication(req.params.id);
    if (!application) {
      res.status(404).json({ error: 'Loan application session not found.' });
      return;
    }

    if (isSubmittedApplication(application)) {
      res.json({ application });
      return;
    }

    if (!application.metrics.readyToSubmit) {
      res.status(400).json({
        error:
          'Please complete all 4 application sections and verify all 3 required documents before submitting.',
      });
      return;
    }

    const signatureName = String(req.body?.signatureName ?? '').trim();
    if (signatureName.length < 2) {
      res.status(400).json({
        error: 'Please enter your full legal name as your electronic signature.',
      });
      return;
    }

    const updated = customerExperienceAgent.origination.submitLoanApplication(
      application,
      signatureName,
      { appendConfirmationChatMessage: true }
    );
    res.json({ application: updated });
  });

  // Run or re-run the Vehicle & Collateral Verification Agent (VIN, History, Valuation, Title/Ownership, Odometer, Branded Title)
  app.post('/api/applications/:id/vehicle-verification', async (req, res) => {
    const application = getApplication(req.params.id);
    if (!application) {
      res.status(404).json({ error: 'Loan application session not found.' });
      return;
    }

    try {
      const vehicleVerification = await runVehicleVerificationWorkflow(
        application.id,
        'manual_request',
        { emitChatFollowUp: true }
      );
      const latest = getApplication(application.id) ?? application;
      res.json({ application: latest, vehicleVerification });
    } catch (err) {
      if (err instanceof GeminiUpstreamError) {
        res.status(err.httpStatus).json({
          error: err.message,
          code: err.code,
          retryable: err.retryable,
        });
        return;
      }
      const message =
        err instanceof Error
          ? err.message
          : 'Unable to run vehicle and collateral verification.';
      res.status(500).json({ error: message, retryable: false });
    }
  });

  // Run or re-run the Underwriting Agent workflow (pre-check or post-submission)
  app.post('/api/applications/:id/underwrite', async (req, res) => {
    const application = getApplication(req.params.id);
    if (!application) {
      res.status(404).json({ error: 'Loan application session not found.' });
      return;
    }

    try {
      const underwriting = await runUnderwritingWorkflow(
        application.id,
        'manual_request',
        { emitChatFollowUp: true }
      );
      const latest = getApplication(application.id) ?? application;
      res.json({ application: latest, underwriting });
    } catch (err) {
      if (err instanceof GeminiUpstreamError) {
        res.status(err.httpStatus).json({
          error: err.message,
          code: err.code,
          retryable: err.retryable,
        });
        return;
      }
      const message =
        err instanceof Error ? err.message : 'Unable to run underwriting review.';
      res.status(500).json({ error: message, retryable: false });
    }
  });

  // Run or re-run the Credit Approval Agent workflow
  app.post('/api/applications/:id/credit-approval', async (req, res) => {
    const application = getApplication(req.params.id);
    if (!application) {
      res.status(404).json({ error: 'Loan application session not found.' });
      return;
    }

    try {
      const creditApproval = await runCreditApprovalWorkflow(
        application.id,
        'manual_request',
        { emitChatFollowUp: true }
      );
      const latest = getApplication(application.id) ?? application;
      res.json({ application: latest, creditApproval });
    } catch (err) {
      if (err instanceof GeminiUpstreamError) {
        res.status(err.httpStatus).json({
          error: err.message,
          code: err.code,
          retryable: err.retryable,
        });
        return;
      }
      const message =
        err instanceof Error ? err.message : 'Unable to run credit approval.';
      res.status(500).json({ error: message, retryable: false });
    }
  });

  // Run or re-run the Conditions & Compliance Management Agent (Title, Insurance, Appraisal, KYC, AML/AMC)
  app.post('/api/applications/:id/compliance', async (req, res) => {
    const application = getApplication(req.params.id);
    if (!application) {
      res.status(404).json({ error: 'Loan application session not found.' });
      return;
    }

    try {
      const compliance = await runComplianceWorkflow(
        application.id,
        'manual_request',
        { emitChatFollowUp: true }
      );
      const latest = getApplication(application.id) ?? application;
      res.json({ application: latest, compliance });
    } catch (err) {
      if (err instanceof GeminiUpstreamError) {
        res.status(err.httpStatus).json({
          error: err.message,
          code: err.code,
          retryable: err.retryable,
        });
        return;
      }
      const message =
        err instanceof Error
          ? err.message
          : 'Unable to run conditions and compliance check.';
      res.status(500).json({ error: message, retryable: false });
    }
  });

  // Run or re-run Closing & Processing Agent workflow
  app.post('/api/applications/:id/closing', async (req, res) => {
    const application = getApplication(req.params.id);
    if (!application) {
      res.status(404).json({ error: 'Loan application session not found.' });
      return;
    }

    try {
      const closing = await runClosingProcessingWorkflow(
        application.id,
        'manual_request',
        { emitChatFollowUp: true }
      );
      const latest = getApplication(application.id) ?? application;
      res.json({ application: latest, closing });
    } catch (err) {
      if (err instanceof GeminiUpstreamError) {
        res.status(err.httpStatus).json({
          error: err.message,
          code: err.code,
          retryable: err.retryable,
        });
        return;
      }
      const message =
        err instanceof Error
          ? err.message
          : 'Unable to run closing and processing workflow.';
      res.status(500).json({ error: message, retryable: false });
    }
  });

  // Customer electronic signature on generated Closing Contract & Loan Agreement
  app.post('/api/applications/:id/closing/sign', async (req, res) => {
    const application = getApplication(req.params.id);
    if (!application) {
      res.status(404).json({ error: 'Loan application session not found.' });
      return;
    }

    const signerName = String(req.body?.signerName ?? '').trim();
    if (signerName.length < 2) {
      res.status(400).json({
        error: 'Please enter your full legal name to sign the closing documents.',
      });
      return;
    }

    try {
      const closing = await signClosingDocuments(application.id, signerName, {
        emitChatFollowUp: true,
      });
      const latest = getApplication(application.id) ?? application;
      res.json({ application: latest, closing });
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Unable to record closing document signature.';
      res.status(400).json({ error: message });
    }
  });

  // Run full sequential decision & closing pipeline
  app.post('/api/applications/:id/decision-workflow', async (req, res) => {
    const application = getApplication(req.params.id);
    if (!application) {
      res.status(404).json({ error: 'Loan application session not found.' });
      return;
    }

    try {
      const result = await runFullDecisionWorkflow(
        application.id,
        'manual_request',
        { emitChatFollowUp: true }
      );
      const latest = getApplication(application.id) ?? application;
      res.json({ application: latest, ...result });
    } catch (err) {
      if (err instanceof GeminiUpstreamError) {
        res.status(err.httpStatus).json({
          error: err.message,
          code: err.code,
          retryable: err.retryable,
        });
        return;
      }
      const message =
        err instanceof Error
          ? err.message
          : 'Unable to run full decision workflow.';
      res.status(500).json({ error: message, retryable: false });
    }
  });

  // Never let unmatched /api/* requests fall through to Vite/static SPA HTML
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Return JSON instead of Express's default HTML error page for API errors
  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (req.path.startsWith('/api') || req.originalUrl.startsWith('/api')) {
        const status =
          typeof (err as { status?: number })?.status === 'number'
            ? (err as { status: number }).status
            : typeof (err as { statusCode?: number })?.statusCode === 'number'
            ? (err as { statusCode: number }).statusCode
            : 500;
        const message =
          err instanceof Error ? err.message : 'Unexpected server error.';
        res.status(status).json({ error: message });
        return;
      }
      next(err);
    }
  );

  // Serve built dist in production if present, otherwise mount Vite middleware
  const isProd = process.env.NODE_ENV === 'production';
  const distCandidates = [
    path.resolve(process.cwd(), 'dist'),
    path.resolve(import.meta.dirname, 'dist'),
  ];
  const distDir = distCandidates.find((dir) =>
    fs.existsSync(path.join(dir, 'index.html'))
  );

  if (isProd && distDir) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Vehicle Financing Personal Agent server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Vehicle Financing Personal Agent server:', err);
  process.exit(1);
});
