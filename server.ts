import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import {
  broadcastToAllClients,
  createApplication,
  deleteApplication,
  getApplication,
  listApplicationSummaries,
  markApplicationAbandoned,
  registerSseClient,
  restoreApplications,
  resumeApplication,
  saveApplication,
  unregisterSseClient,
  unsubmitApplication,
  updateDocumentStatus,
} from './server/store.ts';
import {
  GeminiUpstreamError,
  handleAgentTurn,
  processDocumentVerification,
} from './server/geminiAgent.ts';
import { runUnderwritingWorkflow } from './server/underwritingAgent.ts';
import { runCreditApprovalWorkflow } from './server/creditApprovalAgent.ts';
import { runComplianceWorkflow } from './server/complianceAgent.ts';
import { runFullDecisionWorkflow } from './server/decisionOrchestrator.ts';
import {
  getBorrowingGuide,
  getLoanFaqs,
  searchLoanKnowledge,
} from './server/knowledgeBase.ts';
import {
  getEvaluationSummary,
  recordUserManualPatch,
  resetEvaluationMetrics,
} from './server/evaluationTracker.ts';
import type { DocumentType, LoanApplication } from './src/types/loan.ts';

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
    res.json({ ok: true });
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
    if (application.status === 'submitted') {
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

    if (application.status !== 'submitted') {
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
    const summary = getEvaluationSummary();
    broadcastToAllClients({ type: 'evaluation_sync', summary });
    res.json({ application: updated, summary });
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

    if (application.status === 'submitted') {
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

    application.status = 'submitted';
    application.signatureName = signatureName;
    application.submittedAt = new Date().toISOString();
    application.submissionConfirmationCode = `CONF-${application.referenceCode.slice(-4)}-${Math.floor(
      100000 + Math.random() * 900000
    )}`;

    application.messages.push({
      id: crypto.randomUUID(),
      role: 'assistant',
      text: `Your loan application (${application.referenceCode}) has been formally submitted under confirmation code ${application.submissionConfirmationCode}. Our Underwriting, Conditions & Compliance (Title, Insurance, Appraisal, KYC, AML/AMC), and Credit Approval agents are now evaluating your verified file and streaming your results live.`,
      timestamp: new Date().toISOString(),
    });

    const updated = saveApplication(application);
    broadcastToAllClients({
      type: 'evaluation_sync',
      summary: getEvaluationSummary(),
    });
    res.json({ application: updated });

    void runFullDecisionWorkflow(application.id, 'submission', {
      emitChatFollowUp: true,
    }).catch((err) => {
      console.warn('Submission decision workflow failed:', err);
    });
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

  // Run full sequential decision pipeline: Underwriting -> Compliance -> Credit Approval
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
