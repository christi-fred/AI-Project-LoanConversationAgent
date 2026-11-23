import crypto from 'node:crypto';
import type { Response } from 'express';
import type {
  CalculatedMetrics,
  ChatMessage,
  DocumentStatus,
  DocumentType,
  LoanApplication,
  LoanDocument,
  StreamEvent,
} from '../src/types/loan.ts';

const applications = new Map<string, LoanApplication>();
const sseClients = new Map<string, Set<Response>>();

function createInitialDocuments(): Record<DocumentType, LoanDocument> {
  return {
    government_id: {
      id: crypto.randomUUID(),
      docType: 'government_id',
      label: "Driver's License or Photo ID",
      description: "Valid unexpired driver's license or state-issued photo ID.",
      required: true,
      status: 'not_uploaded',
      progressPercent: 0,
    },
    proof_of_income: {
      id: crypto.randomUUID(),
      docType: 'proof_of_income',
      label: 'Proof of Income',
      description: 'Most recent 30 days of pay stubs, W-2, or tax return.',
      required: true,
      status: 'not_uploaded',
      progressPercent: 0,
    },
    vehicle_purchase_agreement: {
      id: crypto.randomUUID(),
      docType: 'vehicle_purchase_agreement',
      label: 'Purchase Order or Payoff Quote',
      description:
        "Dealer buyer's order / bill of sale, or current registration & payoff quote for refinance.",
      required: true,
      status: 'not_uploaded',
      progressPercent: 0,
    },
    auto_insurance: {
      id: crypto.randomUUID(),
      docType: 'auto_insurance',
      label: 'Auto Insurance Binder',
      description:
        'Optional proof of active comprehensive and collision coverage.',
      required: false,
      status: 'not_uploaded',
      progressPercent: 0,
    },
  };
}

export function calculateLoanEstimate(
  requestedAmount: number | null,
  termMonths: number | null,
  dtiRatioPercent: number | null,
  loanPurpose: string,
  ltvRatioPercent: number | null = null
): { estimatedApr: number | null; estimatedMonthlyPayment: number | null } {
  if (!requestedAmount || requestedAmount <= 0 || !termMonths || termMonths <= 0) {
    return { estimatedApr: null, estimatedMonthlyPayment: null };
  }

  let baseApr = 6.29;
  const purposeLower = loanPurpose.toLowerCase();
  if (purposeLower.includes('new')) baseApr = 5.79;
  else if (purposeLower.includes('refinance')) baseApr = 6.19;
  else if (purposeLower.includes('lease')) baseApr = 6.49;
  else if (purposeLower.includes('used')) baseApr = 6.69;

  if (termMonths >= 72) baseApr += 0.65;
  else if (termMonths <= 36) baseApr -= 0.35;

  if (ltvRatioPercent !== null) {
    if (ltvRatioPercent <= 80) baseApr -= 0.25;
    else if (ltvRatioPercent > 105) baseApr += 0.75;
  }

  if (dtiRatioPercent !== null) {
    if (dtiRatioPercent <= 25) baseApr -= 0.35;
    else if (dtiRatioPercent <= 36) baseApr += 0.0;
    else if (dtiRatioPercent <= 45) baseApr += 1.1;
    else baseApr += 2.25;
  }

  const estimatedApr = Number(Math.max(4.99, Math.min(16.99, baseApr)).toFixed(2));
  const monthlyRate = estimatedApr / 100 / 12;
  const factor = Math.pow(1 + monthlyRate, termMonths);
  const payment = (requestedAmount * (monthlyRate * factor)) / (factor - 1);

  return {
    estimatedApr,
    estimatedMonthlyPayment: Number(payment.toFixed(2)),
  };
}

export function recalculateMetrics(app: LoanApplication): LoanApplication {
  const { personal, employment, income, loan, documents } = app;

  const personalComplete = Boolean(
    personal.fullName.trim() &&
      personal.email.trim() &&
      personal.phone.trim() &&
      personal.dateOfBirth.trim() &&
      personal.address.trim() &&
      personal.cityStateZip.trim()
  );

  const isRetiredOrUnemployed =
    employment.employmentStatus.toLowerCase().includes('retired') ||
    employment.employmentStatus.toLowerCase().includes('unemployed');

  const employmentComplete = Boolean(
    employment.employmentStatus.trim() &&
      (isRetiredOrUnemployed ||
        (employment.employerName.trim() &&
          employment.jobTitle.trim() &&
          employment.yearsAtEmployer !== null))
  );

  const incomeComplete = Boolean(
    income.annualGrossIncome !== null &&
      income.annualGrossIncome > 0 &&
      income.monthlyHousingPayment !== null &&
      income.monthlyDebtObligations !== null
  );

  const loanComplete = Boolean(
    loan.loanPurpose.trim() &&
      loan.vehicleYear !== null &&
      loan.vehicleYear >= 1990 &&
      loan.vehicleMake.trim() &&
      loan.vehicleModel.trim() &&
      loan.requestedAmount !== null &&
      loan.requestedAmount >= 2000 &&
      loan.termMonths !== null &&
      loan.termMonths >= 12
  );

  let dtiRatioPercent: number | null = null;
  let dtiAssessment: CalculatedMetrics['dtiAssessment'] = 'Pending';

  if (
    income.annualGrossIncome !== null &&
    income.annualGrossIncome > 0 &&
    (income.monthlyHousingPayment !== null || income.monthlyDebtObligations !== null)
  ) {
    const totalAnnual = income.annualGrossIncome + (income.additionalAnnualIncome ?? 0);
    const monthlyIncome = totalAnnual / 12;
    const monthlyObligations =
      (income.monthlyHousingPayment ?? 0) + (income.monthlyDebtObligations ?? 0);
    dtiRatioPercent = Number(((monthlyObligations / monthlyIncome) * 100).toFixed(1));
    if (dtiRatioPercent <= 30) dtiAssessment = 'Favorable';
    else if (dtiRatioPercent <= 43) dtiAssessment = 'Moderate';
    else dtiAssessment = 'Elevated';
  }

  let ltvRatioPercent: number | null = null;
  if (
    loan.requestedAmount !== null &&
    loan.requestedAmount > 0 &&
    loan.vehiclePrice !== null &&
    loan.vehiclePrice > 0
  ) {
    ltvRatioPercent = Number(
      ((loan.requestedAmount / loan.vehiclePrice) * 100).toFixed(1)
    );
  }

  const { estimatedApr, estimatedMonthlyPayment } = calculateLoanEstimate(
    loan.requestedAmount,
    loan.termMonths,
    dtiRatioPercent,
    loan.loanPurpose,
    ltvRatioPercent
  );

  const requiredDocs = Object.values(documents).filter((d) => d.required);
  const requiredDocsTotalCount = requiredDocs.length;
  const requiredDocsVerifiedCount = requiredDocs.filter((d) => d.status === 'verified').length;

  let fieldScore = 0;
  const personalChecks = [
    personal.fullName,
    personal.email,
    personal.phone,
    personal.dateOfBirth,
    personal.address,
    personal.cityStateZip,
  ];
  fieldScore += personalChecks.filter((v) => v.trim().length > 0).length;

  const employmentChecks = isRetiredOrUnemployed
    ? [employment.employmentStatus, 'ok', 'ok']
    : [
        employment.employmentStatus,
        employment.employerName,
        employment.jobTitle,
        employment.yearsAtEmployer !== null ? 'ok' : '',
      ];
  fieldScore += employmentChecks.filter((v) => String(v).trim().length > 0).length;

  const incomeChecks = [
    income.annualGrossIncome !== null && income.annualGrossIncome > 0 ? 'ok' : '',
    income.monthlyHousingPayment !== null ? 'ok' : '',
    income.monthlyDebtObligations !== null ? 'ok' : '',
  ];
  fieldScore += incomeChecks.filter((v) => v.length > 0).length;

  const loanChecks = [
    loan.loanPurpose,
    loan.vehicleYear !== null ? 'ok' : '',
    loan.vehicleMake,
    loan.vehicleModel,
    loan.requestedAmount !== null && loan.requestedAmount > 0 ? 'ok' : '',
    loan.termMonths !== null && loan.termMonths > 0 ? 'ok' : '',
  ];
  fieldScore += loanChecks.filter((v) => String(v).trim().length > 0).length;

  const totalFieldChecks =
    personalChecks.length + employmentChecks.length + incomeChecks.length + loanChecks.length;
  const dataProgress = (fieldScore / totalFieldChecks) * 65;

  const docWeightEach = 30 / requiredDocsTotalCount;
  let docProgress = 0;
  for (const doc of requiredDocs) {
    if (doc.status === 'verified') docProgress += docWeightEach;
    else if (
      doc.status === 'uploading' ||
      doc.status === 'scanning' ||
      doc.status === 'analyzing'
    ) {
      docProgress += docWeightEach * 0.5;
    } else if (doc.status === 'needs_review') {
      docProgress += docWeightEach * 0.65;
    }
  }

  const readyToSubmit =
    personalComplete &&
    employmentComplete &&
    incomeComplete &&
    loanComplete &&
    requiredDocsVerifiedCount === requiredDocsTotalCount;

  let completionPercent = Math.round(dataProgress + docProgress);
  if (app.status === 'submitted') {
    completionPercent = 100;
  } else if (readyToSubmit) {
    completionPercent = Math.max(completionPercent, 95);
  }

  let nextStatus = app.status;
  if (app.status !== 'submitted') {
    if (readyToSubmit) {
      nextStatus = 'ready_to_submit';
    } else if (personalComplete && employmentComplete && incomeComplete && loanComplete) {
      nextStatus = 'awaiting_documents';
    } else if (fieldScore > 0) {
      nextStatus = 'collecting_details';
    } else {
      nextStatus = 'draft';
    }
  }

  app.status = nextStatus;
  app.metrics = {
    completionPercent: Math.min(100, completionPercent),
    personalComplete,
    employmentComplete,
    incomeComplete,
    loanComplete,
    requiredDocsVerifiedCount,
    requiredDocsTotalCount,
    estimatedApr,
    estimatedMonthlyPayment,
    dtiRatioPercent,
    dtiAssessment,
    ltvRatioPercent,
    readyToSubmit,
  };
  app.updatedAt = new Date().toISOString();
  return app;
}

export function createApplication(): LoanApplication {
  const id = crypto.randomUUID();
  const suffix = Math.floor(1000 + Math.random() * 9000);
  const now = new Date().toISOString();

  const welcomeMessage: ChatMessage = {
    id: crypto.randomUUID(),
    role: 'assistant',
    text:
      'Welcome to Vehicle Financing Personal Agent. I can walk you through your auto loan application step by step, answer any questions about vehicle financing rates, terms, or required documents, and verify your paperwork in real time.\n\nTo begin, are you financing a new vehicle, purchasing a used car, refinancing an existing auto loan, or buying out a lease? Feel free to share the vehicle details and amount you want to finance—or start with your contact information.',
    timestamp: now,
    actionPrompt: {
      type: 'quick_replies',
      suggestions: [
        'New vehicle purchase for $38,000 over 60 months',
        'Used vehicle purchase for $24,000 over 48 months',
        'Refinance my current auto loan',
        'What documents do I need for an auto loan?',
      ],
    },
  };

  const app: LoanApplication = {
    id,
    referenceCode: `AL-2026-${suffix}`,
    status: 'draft',
    createdAt: now,
    updatedAt: now,
    personal: {
      fullName: '',
      email: '',
      phone: '',
      dateOfBirth: '',
      address: '',
      cityStateZip: '',
      citizenshipStatus: 'U.S. Citizen',
      ssnLast4: '',
    },
    employment: {
      employmentStatus: '',
      employerName: '',
      jobTitle: '',
      industry: '',
      yearsAtEmployer: null,
      workEmail: '',
    },
    income: {
      annualGrossIncome: null,
      additionalAnnualIncome: null,
      monthlyHousingPayment: null,
      monthlyDebtObligations: null,
      housingStatus: '',
    },
    loan: {
      loanPurpose: '',
      vehicleYear: null,
      vehicleMake: '',
      vehicleModel: '',
      vehicleMileage: null,
      vehiclePrice: null,
      downPayment: null,
      requestedAmount: null,
      termMonths: null,
      preferredPaymentDay: 1,
    },
    documents: createInitialDocuments(),
    messages: [welcomeMessage],
    metrics: {
      completionPercent: 0,
      personalComplete: false,
      employmentComplete: false,
      incomeComplete: false,
      loanComplete: false,
      requiredDocsVerifiedCount: 0,
      requiredDocsTotalCount: 3,
      estimatedApr: null,
      estimatedMonthlyPayment: null,
      dtiRatioPercent: null,
      dtiAssessment: 'Pending',
      ltvRatioPercent: null,
      readyToSubmit: false,
    },
  };

  recalculateMetrics(app);
  applications.set(id, app);
  return app;
}

export function getApplication(id: string): LoanApplication | undefined {
  return applications.get(id);
}

export function saveApplication(app: LoanApplication): LoanApplication {
  recalculateMetrics(app);
  applications.set(app.id, app);
  emitEvent(app.id, { type: 'application_sync', application: app });
  return app;
}

export function registerSseClient(appId: string, res: Response): void {
  let set = sseClients.get(appId);
  if (!set) {
    set = new Set<Response>();
    sseClients.set(appId, set);
  }
  set.add(res);
}

export function unregisterSseClient(appId: string, res: Response): void {
  const set = sseClients.get(appId);
  if (!set) return;
  set.delete(res);
  if (set.size === 0) {
    sseClients.delete(appId);
  }
}

export function emitEvent(appId: string, event: StreamEvent): void {
  const set = sseClients.get(appId);
  if (!set || set.size === 0) return;
  const payload = `data: ${JSON.stringify(event)}\n\n`;
  for (const res of set) {
    try {
      res.write(payload);
    } catch {
      set.delete(res);
    }
  }
}

export function updateDocumentStatus(
  appId: string,
  docType: DocumentType,
  status: DocumentStatus,
  progressPercent: number,
  extra?: {
    fileName?: string;
    fileSize?: number;
    mimeType?: string;
    uploadedAt?: string;
    verifiedAt?: string;
    extractedSummary?: string;
    verificationNote?: string;
  }
): LoanApplication | undefined {
  const app = applications.get(appId);
  if (!app) return undefined;

  const doc = app.documents[docType];
  if (!doc) return undefined;

  doc.status = status;
  doc.progressPercent = progressPercent;
  if (extra?.fileName !== undefined) doc.fileName = extra.fileName;
  if (extra?.fileSize !== undefined) doc.fileSize = extra.fileSize;
  if (extra?.mimeType !== undefined) doc.mimeType = extra.mimeType;
  if (extra?.uploadedAt !== undefined) doc.uploadedAt = extra.uploadedAt;
  if (extra?.verifiedAt !== undefined) doc.verifiedAt = extra.verifiedAt;
  if (extra?.extractedSummary !== undefined) doc.extractedSummary = extra.extractedSummary;
  if (extra?.verificationNote !== undefined) doc.verificationNote = extra.verificationNote;

  recalculateMetrics(app);
  applications.set(appId, app);

  emitEvent(appId, {
    type: 'document_progress',
    docType,
    status,
    progressPercent,
    verificationNote: doc.verificationNote,
    extractedSummary: doc.extractedSummary,
    fileName: doc.fileName,
  });
  emitEvent(appId, { type: 'application_sync', application: app });

  return app;
}
