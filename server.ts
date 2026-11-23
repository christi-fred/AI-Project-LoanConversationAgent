import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import {
  createApplication,
  getApplication,
  registerSseClient,
  saveApplication,
  unregisterSseClient,
  updateDocumentStatus,
} from './server/store.ts';
import {
  handleAgentTurn,
  processDocumentVerification,
} from './server/geminiAgent.ts';
import {
  getBorrowingGuide,
  getLoanFaqs,
  searchLoanKnowledge,
} from './server/knowledgeBase.ts';
import type { DocumentType } from './src/types/loan.ts';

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

  // Create a new loan application session
  app.post('/api/applications', (_req, res) => {
    const application = createApplication();
    res.status(201).json({ application });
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

    const updated = saveApplication(application);
    res.json({ application: updated });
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
      const errorMessage =
        err instanceof Error ? err.message : 'Unable to reach the loan assistant.';
      res.status(500).json({ error: errorMessage });
    }
  });

  // Upload a document with real-time SSE verification status pipeline
  app.post(
    '/api/applications/:id/documents',
    upload.single('file'),
    (req, res) => {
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
    }
  );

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
      text: `Your loan application (${application.referenceCode}) has been formally submitted under confirmation code ${application.submissionConfirmationCode}. Our underwriting team will review your verified file and send a decision update to ${application.personal.email} within 1 business day. Feel free to ask any post-submission questions here.`,
      timestamp: new Date().toISOString(),
    });

    const updated = saveApplication(application);
    res.json({ application: updated });
  });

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
