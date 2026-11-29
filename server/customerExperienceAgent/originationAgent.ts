import crypto from 'node:crypto';
import WordExtractor from 'word-extractor';
import {
  type Content,
  type FunctionDeclaration,
  ThinkingLevel,
  Type,
} from '@google/genai';
import {
  isSubmittedApplication,
  type ChatActionPrompt,
  type ChatMessage,
  type DocumentType,
  type LoanApplication,
  type VehicleVerificationReport,
} from '../../src/types/loan.ts';
import {
  broadcastToAllClients,
  calculateLoanEstimate,
  emitEvent,
  getApplication,
  recalculateMetrics,
  saveApplication,
  updateDocumentStatus,
} from './applicationStore.ts';
import {
  getBorrowingGuideSection,
  searchLoanKnowledge,
} from '../knowledgeBase.ts';
import {
  auditAssistantResponseForHallucination,
  getEvaluationSummary,
  recordExtractedField,
  recordRejectedExtraction,
  recordTurnEvaluation,
} from './evaluationTracker.ts';
import {
  FAST_MODEL,
  GeminiUpstreamError,
  generateContentWithRetry,
  getGeminiClient,
  parseGeminiError,
} from '../geminiClient.ts';
import { runVehicleVerificationWorkflow } from './vehicleVerification.ts';
import {
  runComplianceWorkflow,
  runCreditApprovalWorkflow,
  runFullDecisionWorkflow,
  runUnderwritingCreditDecisionWorkflow,
  runUnderwritingWorkflow,
} from '../underwritingCreditDecisioningAgent.ts';
import {
  runClosingProcessingWorkflow,
  signClosingDocuments,
} from '../closingProcessingAgent.ts';

export { GeminiUpstreamError };

const updatePersonalDeclaration: FunctionDeclaration = {
  name: 'update_personal_details',
  description: 'Update applicant personal/contact fields.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      fullName: { type: Type.STRING, description: 'Full legal name' },
      email: { type: Type.STRING, description: 'Email address' },
      phone: { type: Type.STRING, description: 'Phone number' },
      dateOfBirth: { type: Type.STRING, description: 'DOB (YYYY-MM-DD)' },
      address: { type: Type.STRING, description: 'Street address' },
      cityStateZip: { type: Type.STRING, description: 'City, state, ZIP' },
      citizenshipStatus: { type: Type.STRING, description: 'Citizenship status' },
      ssnLast4: { type: Type.STRING, description: 'Last 4 of SSN' },
    },
  },
};

const updateEmploymentDeclaration: FunctionDeclaration = {
  name: 'update_employment_details',
  description: 'Update applicant employment fields.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      employmentStatus: {
        type: Type.STRING,
        description: 'Full-Time, Part-Time, Self-Employed, Contractor, Retired, or Unemployed',
      },
      employerName: { type: Type.STRING, description: 'Employer name' },
      jobTitle: { type: Type.STRING, description: 'Job title' },
      industry: { type: Type.STRING, description: 'Industry' },
      yearsAtEmployer: { type: Type.NUMBER, description: 'Years at employer' },
      workEmail: { type: Type.STRING, description: 'Work email' },
    },
  },
};

const updateIncomeDeclaration: FunctionDeclaration = {
  name: 'update_income_details',
  description: 'Update income, housing, and debt fields in USD.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      annualGrossIncome: { type: Type.NUMBER, description: 'Annual pre-tax income' },
      additionalAnnualIncome: { type: Type.NUMBER, description: 'Secondary annual income' },
      monthlyHousingPayment: { type: Type.NUMBER, description: 'Monthly rent/mortgage' },
      monthlyDebtObligations: { type: Type.NUMBER, description: 'Other monthly debt payments' },
      housingStatus: {
        type: Type.STRING,
        description: 'Own with Mortgage, Own Free & Clear, Rent, or Living with Family',
      },
    },
  },
};

const updateLoanDeclaration: FunctionDeclaration = {
  name: 'update_loan_details',
  description: 'Update auto loan purpose, vehicle details, price, down payment, amount, and term.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      loanPurpose: {
        type: Type.STRING,
        description: 'New Vehicle Purchase | Used Vehicle Purchase | Auto Loan Refinance | Lease Buyout',
      },
      vehicleVin: { type: Type.STRING, description: '17-char VIN' },
      vehicleYear: { type: Type.INTEGER, description: 'Model year' },
      vehicleMake: { type: Type.STRING, description: 'Vehicle make' },
      vehicleModel: { type: Type.STRING, description: 'Vehicle model' },
      vehicleMileage: { type: Type.INTEGER, description: 'Odometer mileage' },
      vehiclePrice: { type: Type.NUMBER, description: 'Vehicle price/value USD' },
      downPayment: { type: Type.NUMBER, description: 'Down payment USD' },
      requestedAmount: { type: Type.NUMBER, description: 'Financed loan amount USD' },
      termMonths: { type: Type.INTEGER, description: 'Term in months (36-84)' },
      preferredPaymentDay: { type: Type.INTEGER, description: 'Autopay day (1-28)' },
    },
  },
};

const requestDocumentUploadDeclaration: FunctionDeclaration = {
  name: 'request_document_upload',
  description: 'Show an inline document upload widget in chat.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      docType: {
        type: Type.STRING,
        description: 'government_id | proof_of_income | vehicle_purchase_agreement | auto_insurance',
      },
      reason: { type: Type.STRING, description: 'Brief upload reason' },
    },
    required: ['docType'],
  },
};

const calculateLoanScenarioDeclaration: FunctionDeclaration = {
  name: 'calculate_loan_scenario',
  description: 'Calculate indicative auto loan APR and monthly payment.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      requestedAmount: { type: Type.NUMBER },
      termMonths: { type: Type.INTEGER },
      loanPurpose: { type: Type.STRING },
      vehiclePrice: { type: Type.NUMBER },
    },
    required: ['requestedAmount', 'termMonths'],
  },
};

const submitLoanApplicationDeclaration: FunctionDeclaration = {
  name: 'submit_loan_application',
  description: 'Submit completed application once readyToSubmit=true and customer confirms with legal name.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      signatureName: { type: Type.STRING, description: 'Full legal name e-signature' },
    },
    required: ['signatureName'],
  },
};

const getBorrowingGuideDeclaration: FunctionDeclaration = {
  name: 'get_borrowing_guide',
  description: 'Read auto loan rates, eligibility, DTI/LTV, documents, or policies from borrowing-guide.json.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      section: {
        type: Type.STRING,
        description: 'rates | eligibility | dti_ltv | documents | policies | all',
      },
      loanType: { type: Type.STRING },
    },
  },
};

const searchLoanFaqDeclaration: FunctionDeclaration = {
  name: 'search_loan_faq',
  description: 'Search loan-faq.json and borrowing-guide.json for auto loan Q&A.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      query: { type: Type.STRING },
      category: { type: Type.STRING },
    },
    required: ['query'],
  },
};

const runUnderwritingReviewDeclaration: FunctionDeclaration = {
  name: 'run_underwriting_review',
  description: 'Run automated Underwriting review (DTI, LTV, collateral, docs).',
  parameters: {
    type: Type.OBJECT,
    properties: { reason: { type: Type.STRING } },
  },
};

const runCreditApprovalDeclaration: FunctionDeclaration = {
  name: 'run_credit_approval',
  description: 'Run Credit Approval Agent to evaluate authority and lock terms.',
  parameters: {
    type: Type.OBJECT,
    properties: { reason: { type: Type.STRING } },
  },
};

const runComplianceCheckDeclaration: FunctionDeclaration = {
  name: 'run_compliance_check',
  description: 'Run Conditions & Compliance check (Title, Insurance, Appraisal, KYC, AML/AMC).',
  parameters: {
    type: Type.OBJECT,
    properties: { reason: { type: Type.STRING } },
  },
};

const runVehicleVerificationDeclaration: FunctionDeclaration = {
  name: 'run_vehicle_verification',
  description: 'Run Vehicle & Collateral Verification (VIN, history, valuation, title/odometer/brands).',
  parameters: {
    type: Type.OBJECT,
    properties: { reason: { type: Type.STRING } },
  },
};

const runClosingProcessingDeclaration: FunctionDeclaration = {
  name: 'run_closing_processing',
  description:
    'Run Closing & Processing Agent (borrower/vehicle verification, final conditions, fees & taxes, lienholder ELT verification, contract & loan agreement generation, funding package prep).',
  parameters: {
    type: Type.OBJECT,
    properties: { reason: { type: Type.STRING } },
  },
};

const signClosingDocumentsDeclaration: FunctionDeclaration = {
  name: 'sign_closing_documents',
  description:
    'Record customer electronic e-signature on the generated closing contract, loan agreement, and disclosures.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      signerName: { type: Type.STRING, description: 'Full legal name for closing e-signature' },
    },
    required: ['signerName'],
  },
};

const agentTools = [
  {
    functionDeclarations: [
      updatePersonalDeclaration,
      updateEmploymentDeclaration,
      updateIncomeDeclaration,
      updateLoanDeclaration,
      requestDocumentUploadDeclaration,
      calculateLoanScenarioDeclaration,
      getBorrowingGuideDeclaration,
      searchLoanFaqDeclaration,
      runVehicleVerificationDeclaration,
      runUnderwritingReviewDeclaration,
      runCreditApprovalDeclaration,
      runComplianceCheckDeclaration,
      runClosingProcessingDeclaration,
      signClosingDocumentsDeclaration,
      submitLoanApplicationDeclaration,
    ],
  },
];

function compactRecord(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== null && v !== undefined && v !== '') {
      out[k] = v;
    }
  }
  return out;
}

function buildSystemInstruction(app: LoanApplication): string {
  const missingPersonal: string[] = [];
  if (!app.personal.fullName) missingPersonal.push('fullName');
  if (!app.personal.email) missingPersonal.push('email');
  if (!app.personal.phone) missingPersonal.push('phone');
  if (!app.personal.dateOfBirth) missingPersonal.push('dateOfBirth');
  if (!app.personal.address) missingPersonal.push('address');
  if (!app.personal.cityStateZip) missingPersonal.push('cityStateZip');

  const isRetiredOrUnemployed =
    app.employment.employmentStatus.toLowerCase().includes('retired') ||
    app.employment.employmentStatus.toLowerCase().includes('unemployed');

  const missingEmployment: string[] = [];
  if (!app.employment.employmentStatus) missingEmployment.push('employmentStatus');
  if (!isRetiredOrUnemployed) {
    if (!app.employment.employerName) missingEmployment.push('employerName');
    if (!app.employment.jobTitle) missingEmployment.push('jobTitle');
    if (app.employment.yearsAtEmployer === null) missingEmployment.push('yearsAtEmployer');
  }

  const missingIncome: string[] = [];
  if (app.income.annualGrossIncome === null) missingIncome.push('annualGrossIncome');
  if (app.income.monthlyHousingPayment === null) missingIncome.push('monthlyHousingPayment');
  if (app.income.monthlyDebtObligations === null) missingIncome.push('monthlyDebtObligations');

  const missingLoan: string[] = [];
  if (!app.loan.loanPurpose) missingLoan.push('loanPurpose');
  if (app.loan.vehicleYear === null) missingLoan.push('vehicleYear');
  if (!app.loan.vehicleMake) missingLoan.push('vehicleMake');
  if (!app.loan.vehicleModel) missingLoan.push('vehicleModel');
  if (app.loan.requestedAmount === null) missingLoan.push('requestedAmount');
  if (app.loan.termMonths === null) missingLoan.push('termMonths');

  const docSummary = Object.values(app.documents).map((d) => ({
    docType: d.docType,
    status: d.status,
    ...(d.required ? { required: true } : {}),
    ...(d.fileName ? { fileName: d.fileName } : {}),
  }));

  const decisionSummary = {
    ...(app.vehicleVerification
      ? {
          vehicleVerification: {
            status: app.vehicleVerification.statusLabel,
            vin: app.vehicleVerification.vinValidated,
            titleBrand: app.vehicleVerification.titleBrandStatus,
            conditions: app.vehicleVerification.conditions,
          },
        }
      : {}),
    ...(app.underwriting
      ? {
          underwriting: {
            decision: app.underwriting.decisionLabel,
            riskTier: app.underwriting.riskTier,
            apr: app.underwriting.recommendedApr,
            stipulations: app.underwriting.stipulations,
          },
        }
      : {}),
    ...(app.creditApproval
      ? {
          creditApproval: {
            decision: app.creditApproval.decisionLabel,
            authority: app.creditApproval.authorityLevel,
            amount: app.creditApproval.approvedAmount,
            apr: app.creditApproval.approvedApr,
            conditions: app.creditApproval.creditConditions,
          },
        }
      : {}),
    ...(app.compliance
      ? {
          compliance: {
            status: app.compliance.statusLabel,
            readiness: app.compliance.overallReadiness,
            openConditions: app.compliance.openConditions,
          },
        }
      : {}),
    ...(app.closing
      ? {
          closing: {
            status: app.closing.statusLabel,
            contractNumber: app.closing.contractSummary.contractNumber,
            agreementId: app.closing.loanAgreement.agreementId,
            fundingPackageId: app.closing.fundingPackage.packageId,
            totalFeesAndTaxes: app.closing.feeAndTaxBreakdown.totalFeesAndTaxes,
            signed: app.closing.customerSignature.signed,
            signerName: app.closing.customerSignature.signerName,
          },
        }
      : {}),
  };

  const chatMessages = app.messages.filter(
    (m) => m.role === 'user' || m.role === 'assistant'
  );
  const olderUserResponses =
    chatMessages.length > 16
      ? chatMessages
          .slice(0, -16)
          .filter((m) => m.role === 'user' && m.text.trim().length > 0)
          .map((m) => m.text.trim())
      : [];

  let earlierUserDigest = '';
  if (olderUserResponses.length > 0) {
    const joined = olderUserResponses.join(' | ');
    earlierUserDigest = `\nEARLIER_USER_RESPONSES (older than last 16 messages): ${
      joined.length > 1400 ? `${joined.slice(0, 1400)}...` : joined
    }`;
  }

  return `You are the Customer Experience Agent for Vehicle Financing Personal Agent (auto loan intake, origination, document check, vehicle verification, and live evaluation).

SCOPE — AUTO LOANS ONLY:
- Allowed loan purposes ONLY: New Vehicle Purchase, Used Vehicle Purchase, Auto Loan Refinance, Lease Buyout.
- Never process non-auto loans (mortgage, personal, debt consolidation, student, business); politely clarify auto-only scope and do not call update_loan_details.

RESPONSIBILITIES & TOOLS:
1. Collect application fields immediately using update_personal_details, update_employment_details, update_income_details, and update_loan_details whenever the customer shares them. If vehiclePrice and downPayment are provided without requestedAmount, compute requestedAmount = vehiclePrice - downPayment.
2. Answer policy, rate, eligibility, fee, and document questions using search_loan_faq / get_borrowing_guide (data/loan-faq.json & data/borrowing-guide.json), and payment/APR math using calculate_loan_scenario.
3. Surface inline upload cards via request_document_upload for required docs (government_id, proof_of_income, vehicle_purchase_agreement) or optional auto_insurance once core details are collected or when asked.
4. Run workflows on request: run_vehicle_verification (VIN, Carfax/AutoCheck, NADA/KBB/Black Book, title/odometer/branded check), run_underwriting_review, run_credit_approval, run_compliance_check (Title, Insurance, Appraisal, KYC, AML/AMC), run_closing_processing (fees/taxes, lienholder, contract, loan agreement, funding package), and sign_closing_documents (customer e-signature when customer explicitly authorizes closing signature with full legal name).
5. Automatic Submission Flow: Once all 4 application sections AND all 3 required documents are verified, the Customer Experience Agent automatically reviews the details, runs Vehicle & Collateral Verification, submits the application, and launches the Underwriting & Credit Decisioning Agent and Closing & Processing Agent workflows. Manual submit_loan_application is still available for reopened unsubmitted drafts when the customer confirms with their full legal name.
6. PAST CHAT RECONCILIATION & NO RE-ASKING: Before asking for any field in Missing=[...], check the entire conversation history and EARLIER_USER_RESPONSES. If the customer ALREADY provided a missing field in a past message, extract and save it immediately by calling the appropriate update_* tool(s) in this turn and DO NOT ask for it again. If the customer previously asked to skip or defer a detail, acknowledge and move to the next missing item instead of re-asking.

RESPONSE STYLE:
- Never re-ask already filled fields or questions already answered in chat unless fixing an explicit discrepancy. Ask 2-4 related fields at a time.
- Keep replies crisp (2-4 short paragraphs or brief list max), warm, jargon-free, plain text only (no emojis, ### headings, **bold**, or code blocks).

LIVE RECORD (${app.referenceCode}):
Status=${app.status} | Completion=${app.metrics.completionPercent}% | ReadyToSubmit=${app.metrics.readyToSubmit}
Personal=${JSON.stringify(compactRecord(app.personal as unknown as Record<string, unknown>))} Missing=[${missingPersonal.join(',') || 'None'}]
Employment=${JSON.stringify(compactRecord(app.employment as unknown as Record<string, unknown>))} Missing=[${missingEmployment.join(',') || 'None'}]
Income=${JSON.stringify(compactRecord(app.income as unknown as Record<string, unknown>))} Missing=[${missingIncome.join(',') || 'None'}]
Loan=${JSON.stringify(compactRecord(app.loan as unknown as Record<string, unknown>))} Missing=[${missingLoan.join(',') || 'None'}]
Metrics=DTI:${app.metrics.dtiRatioPercent ?? 'Pending'}%(${app.metrics.dtiAssessment}),LTV:${app.metrics.ltvRatioPercent ?? 'Pending'}%,EstAPR:${app.metrics.estimatedApr ?? 'Pending'}%,EstPmt:${app.metrics.estimatedMonthlyPayment ?? 'Pending'}
Docs=${JSON.stringify(docSummary)}${
    Object.keys(decisionSummary).length > 0
      ? `\nDecisions=${JSON.stringify(decisionSummary)}`
      : ''
  }${earlierUserDigest}`;
}

const ALLOWED_AUTO_PURPOSES = [
  'New Vehicle Purchase',
  'Used Vehicle Purchase',
  'Auto Loan Refinance',
  'Lease Buyout',
] as const;

function normalizeAutoPurpose(raw: string): string | null {
  const lower = raw.toLowerCase();
  if (lower.includes('new')) return 'New Vehicle Purchase';
  if (lower.includes('used') || lower.includes('pre-owned') || lower.includes('preowned'))
    return 'Used Vehicle Purchase';
  if (lower.includes('refi')) return 'Auto Loan Refinance';
  if (lower.includes('lease') || lower.includes('buyout')) return 'Lease Buyout';
  const exact = ALLOWED_AUTO_PURPOSES.find((p) => p.toLowerCase() === lower.trim());
  return exact ?? null;
}

const PURE_INTAKE_TOOLS = new Set([
  'update_personal_details',
  'update_employment_details',
  'update_income_details',
  'update_loan_details',
  'request_document_upload',
]);

const NON_INTAKE_INTENT_REGEX =
  /\?|\b(what|how|why|when|where|which|explain|tell me|can i|could i|would i|should i|do i need|rate|apr|monthly|payment|calculate|estimate|eligible|qualify|pre-?approve|pre-?check|underwrit|compliance|credit approval|vin|carfax|autocheck|valuation|nada|kbb|kelley|black book|title|odometer|salvage|submit|sign|fee|penalty|penalties|dti|ltv|faq|guide|compare|if i)\b/i;

function canFastFinalizeIntakeTurn(
  userMessageText: string,
  calledNames: string[],
  updatedFields: string[],
  hasUploadPrompt: boolean
): boolean {
  if (calledNames.length === 0) return false;
  if (!calledNames.every((n) => PURE_INTAKE_TOOLS.has(n))) return false;
  if (updatedFields.length === 0 && !hasUploadPrompt) return false;
  if (NON_INTAKE_INTENT_REGEX.test(userMessageText)) return false;
  return true;
}

function buildDirectIntakeReply(
  app: LoanApplication,
  updatedFields: string[],
  currentActionPrompt: ChatActionPrompt | undefined
): { replyText: string; nextActionPrompt: ChatActionPrompt | undefined } {
  let nextActionPrompt = currentActionPrompt;

  const missingPersonal: string[] = [];
  if (!app.personal.fullName) missingPersonal.push('full legal name');
  if (!app.personal.email) missingPersonal.push('email address');
  if (!app.personal.phone) missingPersonal.push('phone number');
  if (!app.personal.dateOfBirth) missingPersonal.push('date of birth');
  if (!app.personal.address) missingPersonal.push('street address');
  if (!app.personal.cityStateZip) missingPersonal.push('city, state, and ZIP');

  const isRetiredOrUnemployed =
    app.employment.employmentStatus.toLowerCase().includes('retired') ||
    app.employment.employmentStatus.toLowerCase().includes('unemployed');

  const missingEmployment: string[] = [];
  if (!app.employment.employmentStatus) missingEmployment.push('employment status');
  if (!isRetiredOrUnemployed) {
    if (!app.employment.employerName) missingEmployment.push('employer name');
    if (!app.employment.jobTitle) missingEmployment.push('job title');
    if (app.employment.yearsAtEmployer === null) missingEmployment.push('years at employer');
  }

  const missingIncome: string[] = [];
  if (app.income.annualGrossIncome === null) missingIncome.push('annual gross income');
  if (app.income.monthlyHousingPayment === null) missingIncome.push('monthly housing payment');
  if (app.income.monthlyDebtObligations === null) missingIncome.push('other monthly debt obligations');

  const missingLoan: string[] = [];
  if (!app.loan.loanPurpose) missingLoan.push('auto loan type');
  if (app.loan.vehicleYear === null) missingLoan.push('vehicle year');
  if (!app.loan.vehicleMake) missingLoan.push('vehicle make');
  if (!app.loan.vehicleModel) missingLoan.push('vehicle model');
  if (app.loan.requestedAmount === null) missingLoan.push('requested loan amount');
  if (app.loan.termMonths === null) missingLoan.push('repayment term in months');

  const sectionLabels = new Set<string>();
  for (const item of updatedFields) {
    if (item.startsWith('Personal:')) sectionLabels.add('personal details');
    else if (item.startsWith('Employment:')) sectionLabels.add('employment details');
    else if (item.startsWith('Income:')) sectionLabels.add('income and obligation details');
    else if (item.startsWith('Vehicle:') || item.startsWith('Auto Loan:'))
      sectionLabels.add('vehicle and auto loan details');
  }

  const summaryPrefix =
    sectionLabels.size > 0
      ? `I have updated your ${Array.from(sectionLabels).join(', ')} (${updatedFields.length} field${
          updatedFields.length === 1 ? '' : 's'
        } saved).`
      : 'Your application record is up to date.';

  if (app.metrics.readyToSubmit && !isSubmittedApplication(app)) {
    if (app.autoSubmitSuppressed) {
      if (!nextActionPrompt) {
        nextActionPrompt = { type: 'ready_to_submit' };
      }
      return {
        replyText: `${summaryPrefix}\n\nAll required sections and documents are complete (${app.metrics.completionPercent}%). Whenever you are ready to resubmit, reply with your full legal name to sign and submit, or open the Submit & Review tab.`,
        nextActionPrompt,
      };
    }
    return {
      replyText: summaryPrefix,
      nextActionPrompt: undefined,
    };
  }

  if (missingPersonal.length > 0) {
    const askList = missingPersonal.slice(0, 4).join(', ');
    return {
      replyText: `${summaryPrefix}\n\nTo finish your personal information, please share your ${askList}.`,
      nextActionPrompt,
    };
  }

  if (missingEmployment.length > 0) {
    const askList = missingEmployment.slice(0, 4).join(', ');
    return {
      replyText: `${summaryPrefix}\n\nYour personal details are complete. Next, please share your ${askList}.`,
      nextActionPrompt,
    };
  }

  if (missingIncome.length > 0) {
    const askList = missingIncome.slice(0, 4).join(', ');
    return {
      replyText: `${summaryPrefix}\n\nNext, please provide your ${askList} so I can calculate your debt-to-income ratio and estimated APR.`,
      nextActionPrompt,
    };
  }

  if (missingLoan.length > 0) {
    const askList = missingLoan.slice(0, 4).join(', ');
    return {
      replyText: `${summaryPrefix}\n\nNext, please share your ${askList}.`,
      nextActionPrompt,
    };
  }

  const nextRequiredDoc = Object.values(app.documents).find(
    (d) => d.required && d.status !== 'verified'
  );
  if (nextRequiredDoc) {
    if (!nextActionPrompt) {
      nextActionPrompt = {
        type: 'upload_request',
        docType: nextRequiredDoc.docType,
        docLabel: nextRequiredDoc.label,
      };
    }
    return {
      replyText: `${summaryPrefix}\n\nAll 4 application data sections are complete. Next, please upload your ${nextRequiredDoc.label} using the upload card below.`,
      nextActionPrompt,
    };
  }

  return {
    replyText: `${summaryPrefix}\n\nLet me know what you would like to update or review next.`,
    nextActionPrompt,
  };
}

export function hasIncompleteCoreSections(app: LoanApplication): boolean {
  return !(
    app.metrics.personalComplete &&
    app.metrics.employmentComplete &&
    app.metrics.incomeComplete &&
    app.metrics.loanComplete
  );
}

function parseFormattedMoneyAmount(rawNum: string, kSuffix?: string): number | null {
  const cleaned = rawNum.replace(/,/g, '').trim();
  const base = Number(cleaned);
  if (!Number.isFinite(base) || base < 0) return null;
  const multiplier = kSuffix && kSuffix.toLowerCase() === 'k' ? 1000 : 1;
  return Math.round(base * multiplier);
}

/**
 * Deterministic <1ms pass over past chat messages to capture unambiguous, high-confidence
 * details (email, phone, VIN, DOB, SSN last 4, City/State/ZIP, explicit labeled values, and
 * contextual zero-debt / tenure replies) into empty fields before asking or calling Gemini.
 */
export function applyDeterministicChatBackfill(app: LoanApplication): string[] {
  if (isSubmittedApplication(app) || app.status === 'abandoned') {
    return [];
  }

  const updatedFields: string[] = [];

  for (let i = 0; i < app.messages.length; i++) {
    const msg = app.messages[i];
    if (msg.role !== 'user') continue;
    const text = msg.text.trim();
    if (!text) continue;

    let prevAssistantText = '';
    for (let j = i - 1; j >= 0; j--) {
      if (app.messages[j].role === 'assistant') {
        prevAssistantText = app.messages[j].text.toLowerCase();
        break;
      }
    }

    // 1. Emails
    const emailMatches = text.match(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g);
    if (emailMatches && emailMatches.length > 0) {
      const workEmailMatch = text.match(
        /\bwork\s*email\s*[:\-is]*\s*([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/i
      );
      if (workEmailMatch && !app.employment.workEmail.trim()) {
        app.employment.workEmail = workEmailMatch[1].trim();
        updatedFields.push('Employment: workEmail');
        recordExtractedField(app.id, 'employment.workEmail', app.employment.workEmail);
      }
      if (!app.personal.email.trim()) {
        const personalCandidate = emailMatches.find(
          (em) => !workEmailMatch || em.toLowerCase() !== workEmailMatch[1].toLowerCase()
        );
        if (personalCandidate) {
          app.personal.email = personalCandidate.trim();
          updatedFields.push('Personal: email');
          recordExtractedField(app.id, 'personal.email', app.personal.email);
        }
      }
    }

    // 2. Phone
    if (!app.personal.phone.trim()) {
      const phoneMatch = text.match(
        /(?<!\$)(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\b\d{3})[-.\s]\d{3}[-.\s]\d{4}\b|\(\d{3}\)\s*\d{3}[-.\s]?\d{4}/
      );
      if (phoneMatch) {
        app.personal.phone = phoneMatch[0].trim();
        updatedFields.push('Personal: phone');
        recordExtractedField(app.id, 'personal.phone', app.personal.phone);
      }
    }

    // 3. 17-character VIN
    if (!(app.loan.vehicleVin ?? '').trim()) {
      const vinMatch = text.match(/\b([A-HJ-NPR-Z0-9]{17})\b/i);
      if (vinMatch && /[A-HJ-NPR-Z]/i.test(vinMatch[1]) && /\d/.test(vinMatch[1])) {
        app.loan.vehicleVin = vinMatch[1].toUpperCase();
        updatedFields.push('Vehicle: VIN');
        recordExtractedField(app.id, 'loan.vehicleVin', app.loan.vehicleVin);
      }
    }

    // 4. Date of Birth
    if (!app.personal.dateOfBirth.trim()) {
      const labeledDob = text.match(
        /\b(?:dob|date\s+of\s+birth|birth\s*date|born(?:\s+on)?)\s*[:\-is]*\s*(\d{4}-\d{2}-\d{2}|\d{1,2}[\/\-]\d{1,2}[\/\-]\d{4}|[A-Za-z]+\s+\d{1,2},?\s+\d{4})\b/i
      );
      const contextualDob =
        !labeledDob && /\b(date of birth|dob|birth\s*date)\b/.test(prevAssistantText)
          ? text.match(/\b(\d{4}-\d{2}-\d{2}|\d{1,2}[\/\-]\d{1,2}[\/\-]\d{4})\b/)
          : null;
      const dobRaw = labeledDob?.[1] ?? contextualDob?.[1];
      const normalizedDob = dobRaw ? normalizeDateOfBirth(dobRaw) : null;
      if (normalizedDob) {
        app.personal.dateOfBirth = normalizedDob;
        updatedFields.push('Personal: dateOfBirth');
        recordExtractedField(app.id, 'personal.dateOfBirth', normalizedDob);
      }
    }

    // 5. SSN Last 4
    if (!app.personal.ssnLast4.trim()) {
      const ssnMatch = text.match(
        /\b(?:ssn(?:\s*last\s*4)?|last\s*(?:4|four)\s*(?:digits\s*)?(?:of\s*)?(?:ssn|social))\s*[:\-is]*\s*(\d{4})\b/i
      );
      if (ssnMatch) {
        app.personal.ssnLast4 = ssnMatch[1];
        updatedFields.push('Personal: ssnLast4');
        recordExtractedField(app.id, 'personal.ssnLast4', ssnMatch[1]);
      }
    }

    // 6. City, State ZIP
    if (!app.personal.cityStateZip.trim()) {
      const cszMatch = text.match(
        /\b([A-Za-z][A-Za-z\s.'-]{1,30},\s*(?:AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC)\s+\d{5}(?:-\d{4})?)\b/
      );
      if (cszMatch) {
        app.personal.cityStateZip = cszMatch[1].replace(/\s+/g, ' ').trim();
        updatedFields.push('Personal: cityStateZip');
        recordExtractedField(app.id, 'personal.cityStateZip', app.personal.cityStateZip);
      }
    }

    // 7. Full Legal Name (explicit labels or "my name is First Last")
    if (!app.personal.fullName.trim()) {
      const labeledName = text.match(
        /\b(?:full\s*(?:legal\s*)?name|legal\s*name|applicant\s*name)\s*[:\-is]+\s*([A-Za-z][A-Za-z'.-]*(?:\s+[A-Za-z][A-Za-z'.-]*){1,3})(?=[,;\n.]|$)/i
      );
      const introName =
        !labeledName &&
        text.match(
          /\bmy\s+name\s+is\s+([A-Z][a-z'.-]+(?:\s+[A-Z][a-z'.-]+){1,3})(?=[,;\n.]|$)/
        );
      const candidate = (labeledName?.[1] ?? (introName ? introName[1] : '')).trim();
      if (candidate && candidate.length >= 3 && candidate.length <= 60) {
        app.personal.fullName = candidate;
        updatedFields.push('Personal: fullName');
        recordExtractedField(app.id, 'personal.fullName', candidate);
      }
    }

    // 8. Street Address (explicitly labeled or "live at 123 Main St")
    if (!app.personal.address.trim()) {
      const addrMatch =
        text.match(
          /\b(?:street\s*address|home\s*address|address)\s*[:\-is]+\s*(\d+\s+[^,\n;]{3,65}?)(?=,|\n|;|$)/i
        ) ??
        text.match(
          /\b(?:i\s+live\s+at|reside\s+at|located\s+at)\s+(\d+\s+[^,\n;]{3,65}?)(?=,|\bin\b|\n|;|$)/i
        );
      if (addrMatch) {
        app.personal.address = addrMatch[1].trim();
        updatedFields.push('Personal: address');
        recordExtractedField(app.id, 'personal.address', app.personal.address);
      }
    }

    // 9. Employment status & employer / job title / tenure
    if (!app.employment.employmentStatus.trim()) {
      const statusMatch = text.match(
        /\b(full[-\s]?time|part[-\s]?time|self[-\s]?employed|contractor|retired|unemployed)\b/i
      );
      if (statusMatch) {
        const normalized = normalizeEmploymentStatus(statusMatch[1]);
        if (normalized) {
          app.employment.employmentStatus = normalized;
          updatedFields.push('Employment: employmentStatus');
          recordExtractedField(app.id, 'employment.employmentStatus', normalized);
        }
      }
    }

    if (!app.employment.employerName.trim()) {
      const empMatch = text.match(
        /\b(?:employer(?:\s*name)?|company|i\s+work\s+(?:for|at)|work\s+(?:for|at))\s*[:\-is]*\s*([A-Za-z0-9&.,'()\-\s]{2,55}?)(?=\s+(?:as\s+(?:a|an)?|making|earning|for\s+\d)|[,;\n]|$)/i
      );
      if (empMatch) {
        const candidate = empMatch[1].trim();
        if (candidate && !/^(home|myself|a\s+company|an\s+office)$/i.test(candidate)) {
          app.employment.employerName = candidate;
          updatedFields.push('Employment: employerName');
          recordExtractedField(app.id, 'employment.employerName', candidate);
        }
      }
    }

    if (!app.employment.jobTitle.trim()) {
      const titleMatch = text.match(
        /\b(?:job\s*title|position|role|work\s+as\s+(?:a|an)?)\s*[:\-is]*\s*([A-Za-z0-9\/&.,'\-\s]{2,50}?)(?=\s+(?:at\s+|for\s+\d|making|earning)|[,;\n]|$)/i
      );
      if (titleMatch) {
        app.employment.jobTitle = titleMatch[1].trim();
        updatedFields.push('Employment: jobTitle');
        recordExtractedField(app.id, 'employment.jobTitle', app.employment.jobTitle);
      }
    }

    if (app.employment.yearsAtEmployer === null) {
      const yearsMatch =
        text.match(
          /\b(\d+(?:\.\d+)?)\s*(?:years?|yrs?)\s+(?:at\b|with\b|there\b|tenure\b)/i
        ) ??
        text.match(
          /\b(?:years\s+at\s+employer|tenure)\s*[:\-is]*\s*(\d+(?:\.\d+)?)\b/i
        );
      const contextualYears =
        !yearsMatch &&
        /\byears\s+at\s+(?:your\s+)?employer\b/.test(prevAssistantText) &&
        !/\b(income|housing|debt|loan|term)\b/.test(prevAssistantText)
          ? text.match(/^\s*(\d+(?:\.\d+)?)\s*(?:years?|yrs?)?\s*$/i)
          : null;
      const rawYears = yearsMatch?.[1] ?? contextualYears?.[1];
      if (rawYears) {
        const yrs = Number(rawYears);
        if (Number.isFinite(yrs) && yrs >= 0 && yrs <= 70) {
          app.employment.yearsAtEmployer = Number(yrs.toFixed(1));
          updatedFields.push('Employment: yearsAtEmployer');
          recordExtractedField(
            app.id,
            'employment.yearsAtEmployer',
            app.employment.yearsAtEmployer
          );
        }
      }
    }

    // 10. Income, housing & debt
    if (!app.income.housingStatus.trim()) {
      if (/\bown\s+with\s+mortgage\b/i.test(text)) {
        app.income.housingStatus = 'Own with Mortgage';
        updatedFields.push('Income: housingStatus');
        recordExtractedField(app.id, 'income.housingStatus', app.income.housingStatus);
      } else if (/\bown\s+free\s*(?:&|and)\s*clear\b/i.test(text)) {
        app.income.housingStatus = 'Own Free & Clear';
        updatedFields.push('Income: housingStatus');
        recordExtractedField(app.id, 'income.housingStatus', app.income.housingStatus);
      } else if (/\bliving\s+with\s+family\b/i.test(text)) {
        app.income.housingStatus = 'Living with Family';
        updatedFields.push('Income: housingStatus');
        recordExtractedField(app.id, 'income.housingStatus', app.income.housingStatus);
      } else if (/\b(?:i\s+rent|renting|housing\s*status\s*[:\-]\s*rent)\b/i.test(text)) {
        app.income.housingStatus = 'Rent';
        updatedFields.push('Income: housingStatus');
        recordExtractedField(app.id, 'income.housingStatus', app.income.housingStatus);
      }
    }

    if (app.income.annualGrossIncome === null) {
      const incMatch = text.match(
        /\b(?:annual\s*(?:gross\s*)?(?:income|salary)|gross\s*income|salary|i\s+make|i\s+earn|earning|making)\s*[:\-is]*\s*\$?\s*([\d,]+(?:\.\d+)?)\s*(k)?\b/i
      );
      if (incMatch) {
        const val = parseFormattedMoneyAmount(incMatch[1], incMatch[2]);
        if (val !== null && val >= 1000) {
          app.income.annualGrossIncome = val;
          updatedFields.push('Income: annualGrossIncome');
          recordExtractedField(app.id, 'income.annualGrossIncome', val);
        }
      }
    }

    if (app.income.monthlyHousingPayment === null) {
      const housingMatch = text.match(
        /\b(?:monthly\s*(?:housing|rent|mortgage)(?:\s*payment)?|rent|mortgage(?:\s*payment)?)\s*(?:is|of|:|-)?\s*\$?\s*([\d,]+(?:\.\d+)?)\b/i
      );
      if (housingMatch) {
        const val = parseFormattedMoneyAmount(housingMatch[1]);
        if (val !== null && val <= 100000) {
          app.income.monthlyHousingPayment = val;
          updatedFields.push('Income: monthlyHousingPayment');
          recordExtractedField(app.id, 'income.monthlyHousingPayment', val);
        }
      }
    }

    if (app.income.monthlyDebtObligations === null) {
      const debtMatch = text.match(
        /\b(?:(?:other\s+)?monthly\s*debt(?:\s*obligations?)?|debt\s*payments?)\s*(?:is|are|of|:|-)?\s*\$?\s*([\d,]+(?:\.\d+)?)\b/i
      );
      if (debtMatch) {
        const val = parseFormattedMoneyAmount(debtMatch[1]);
        if (val !== null && val <= 100000) {
          app.income.monthlyDebtObligations = val;
          updatedFields.push('Income: monthlyDebtObligations');
          recordExtractedField(app.id, 'income.monthlyDebtObligations', val);
        }
      } else if (
        /\b(?:no\s+(?:other\s+)?(?:monthly\s+)?debts?|zero\s+debt|debt[-\s]*free)\b/i.test(
          text
        ) ||
        (/\bother monthly debt\b/.test(prevAssistantText) &&
          !/\b(income|housing|rent)\b/.test(prevAssistantText) &&
          /^(?:none|no|0|\$0|zero|na|n\/a)\.?$/i.test(text))
      ) {
        app.income.monthlyDebtObligations = 0;
        updatedFields.push('Income: monthlyDebtObligations');
        recordExtractedField(app.id, 'income.monthlyDebtObligations', 0);
      }
    }

    // 11. Auto loan terms & vehicle details
    if (!app.loan.loanPurpose.trim()) {
      if (/\b(?:new\s+(?:vehicle|car)|auto\s+loan\s+for\s+a?\s*new)\b/i.test(text)) {
        app.loan.loanPurpose = 'New Vehicle Purchase';
        updatedFields.push('Auto Loan: loanPurpose');
        recordExtractedField(app.id, 'loan.loanPurpose', app.loan.loanPurpose);
      } else if (/\b(?:used\s+(?:vehicle|car)|pre-?owned)\b/i.test(text)) {
        app.loan.loanPurpose = 'Used Vehicle Purchase';
        updatedFields.push('Auto Loan: loanPurpose');
        recordExtractedField(app.id, 'loan.loanPurpose', app.loan.loanPurpose);
      } else if (/\brefinanc(?:e|ing)\b/i.test(text)) {
        app.loan.loanPurpose = 'Auto Loan Refinance';
        updatedFields.push('Auto Loan: loanPurpose');
        recordExtractedField(app.id, 'loan.loanPurpose', app.loan.loanPurpose);
      } else if (/\blease\s*buyout\b/i.test(text)) {
        app.loan.loanPurpose = 'Lease Buyout';
        updatedFields.push('Auto Loan: loanPurpose');
        recordExtractedField(app.id, 'loan.loanPurpose', app.loan.loanPurpose);
      }
    }

    if (app.loan.termMonths === null) {
      const termMatch = text.match(/\b(36|48|60|72|84)\s*[-\s]?(?:months?|mos?)\b/i);
      if (termMatch) {
        app.loan.termMonths = Number(termMatch[1]);
        updatedFields.push('Auto Loan: termMonths');
        recordExtractedField(app.id, 'loan.termMonths', app.loan.termMonths);
      }
    }

    if (app.loan.vehiclePrice === null) {
      const priceMatch = text.match(
        /\b(?:vehicle\s*price|car\s*price|purchase\s*price)\s*[:\-is]*\s*\$?\s*([\d,]+)\b/i
      );
      if (priceMatch) {
        const val = parseFormattedMoneyAmount(priceMatch[1]);
        if (val !== null && val >= 2000 && val <= 500000) {
          app.loan.vehiclePrice = val;
          updatedFields.push('Vehicle: price');
          recordExtractedField(app.id, 'loan.vehiclePrice', val);
        }
      }
    }

    if (app.loan.downPayment === null) {
      const downMatch =
        text.match(/\bdown\s*payment\s*(?:of\s*)?[:\-is]*\s*\$?\s*([\d,]+)\b/i) ??
        text.match(/\$\s*([\d,]+)\s+down\b/i);
      if (downMatch) {
        const val = parseFormattedMoneyAmount(downMatch[1]);
        if (val !== null && val <= 500000) {
          app.loan.downPayment = val;
          updatedFields.push('Auto Loan: downPayment');
          recordExtractedField(app.id, 'loan.downPayment', val);
        }
      }
    }

    if (app.loan.requestedAmount === null) {
      const reqMatch = text.match(
        /\b(?:loan\s*amount|requested\s*amount|amount\s*to\s*finance|finance\s*amount)\s*[:\-is]*\s*\$?\s*([\d,]+)\b/i
      );
      if (reqMatch) {
        const val = parseFormattedMoneyAmount(reqMatch[1]);
        if (val !== null && val >= 2000 && val <= 500000) {
          app.loan.requestedAmount = val;
          updatedFields.push('Auto Loan: requestedAmount');
          recordExtractedField(app.id, 'loan.requestedAmount', val);
        }
      }
    }
  }

  if (
    app.loan.requestedAmount === null &&
    app.loan.vehiclePrice !== null &&
    app.loan.vehiclePrice > 0 &&
    app.loan.downPayment !== null
  ) {
    const derived = Math.max(0, Math.round(app.loan.vehiclePrice - app.loan.downPayment));
    if (derived >= 2000) {
      app.loan.requestedAmount = derived;
      updatedFields.push('Auto Loan: requestedAmount');
      recordExtractedField(app.id, 'loan.requestedAmount', derived);
    }
  }

  if (updatedFields.length > 0) {
    saveApplication(app, { persist: false, emitSync: false });
  }

  return Array.from(new Set(updatedFields));
}

const CHAT_BACKFILL_SCHEMA = {
  type: Type.OBJECT,
  description:
    'Auto loan application fields explicitly stated by the user across past chat responses. Use null if not stated in chat.',
  properties: {
    fullName: { type: Type.STRING, nullable: true },
    email: { type: Type.STRING, nullable: true },
    phone: { type: Type.STRING, nullable: true },
    dateOfBirth: {
      type: Type.STRING,
      nullable: true,
      description: 'YYYY-MM-DD format.',
    },
    address: { type: Type.STRING, nullable: true },
    cityStateZip: { type: Type.STRING, nullable: true },
    citizenshipStatus: { type: Type.STRING, nullable: true },
    ssnLast4: { type: Type.STRING, nullable: true },
    employmentStatus: {
      type: Type.STRING,
      nullable: true,
      description:
        'Full-Time, Part-Time, Self-Employed, Contractor, Retired, or Unemployed.',
    },
    employerName: { type: Type.STRING, nullable: true },
    jobTitle: { type: Type.STRING, nullable: true },
    industry: { type: Type.STRING, nullable: true },
    yearsAtEmployer: { type: Type.NUMBER, nullable: true },
    workEmail: { type: Type.STRING, nullable: true },
    annualGrossIncome: { type: Type.NUMBER, nullable: true },
    additionalAnnualIncome: { type: Type.NUMBER, nullable: true },
    monthlyHousingPayment: { type: Type.NUMBER, nullable: true },
    monthlyDebtObligations: { type: Type.NUMBER, nullable: true },
    housingStatus: {
      type: Type.STRING,
      nullable: true,
      description:
        'Own with Mortgage, Own Free & Clear, Rent, or Living with Family.',
    },
    loanPurpose: {
      type: Type.STRING,
      nullable: true,
      description:
        'New Vehicle Purchase, Used Vehicle Purchase, Auto Loan Refinance, or Lease Buyout.',
    },
    vehicleVin: { type: Type.STRING, nullable: true },
    vehicleYear: { type: Type.INTEGER, nullable: true },
    vehicleMake: { type: Type.STRING, nullable: true },
    vehicleModel: { type: Type.STRING, nullable: true },
    vehicleMileage: { type: Type.INTEGER, nullable: true },
    vehiclePrice: { type: Type.NUMBER, nullable: true },
    downPayment: { type: Type.NUMBER, nullable: true },
    requestedAmount: { type: Type.NUMBER, nullable: true },
    termMonths: { type: Type.INTEGER, nullable: true },
  },
};

const inFlightChatBackfills = new Map<string, Promise<string[]>>();

/**
 * Reconciles past chat messages into empty application record fields using deterministic extraction
 * followed by a fast structured Gemini extraction when un-audited past user messages remain
 * alongside incomplete core application sections.
 */
export async function backfillApplicationDetailsFromChatHistory(
  app: LoanApplication,
  options: { force?: boolean } = {}
): Promise<string[]> {
  if (isSubmittedApplication(app) || app.status === 'abandoned') {
    return [];
  }

  const existingPromise = inFlightChatBackfills.get(app.id);
  if (existingPromise) {
    return existingPromise;
  }

  const run = async (): Promise<string[]> => {
    const detFields = applyDeterministicChatBackfill(app);
    const userMessages = app.messages.filter(
      (m) => m.role === 'user' && m.text.trim().length > 0
    );
    if (userMessages.length === 0) {
      return detFields;
    }

    const lastUserMsgId = userMessages[userMessages.length - 1].id;
    const stillIncomplete = hasIncompleteCoreSections(app);

    if (
      !options.force &&
      (!stillIncomplete || app.lastSyncedChatMessageId === lastUserMsgId)
    ) {
      if (app.lastSyncedChatMessageId !== lastUserMsgId) {
        app.lastSyncedChatMessageId = lastUserMsgId;
        saveApplication(app, { persist: detFields.length > 0, emitSync: detFields.length > 0 });
      } else if (detFields.length > 0) {
        saveApplication(app);
      }
      return detFields;
    }

    const missingKeys: string[] = [];
    if (!app.personal.fullName) missingKeys.push('fullName');
    if (!app.personal.email) missingKeys.push('email');
    if (!app.personal.phone) missingKeys.push('phone');
    if (!app.personal.dateOfBirth) missingKeys.push('dateOfBirth');
    if (!app.personal.address) missingKeys.push('address');
    if (!app.personal.cityStateZip) missingKeys.push('cityStateZip');
    if (!app.personal.ssnLast4) missingKeys.push('ssnLast4');
    if (!app.employment.employmentStatus) missingKeys.push('employmentStatus');
    if (!app.employment.employerName) missingKeys.push('employerName');
    if (!app.employment.jobTitle) missingKeys.push('jobTitle');
    if (app.employment.yearsAtEmployer === null) missingKeys.push('yearsAtEmployer');
    if (app.income.annualGrossIncome === null) missingKeys.push('annualGrossIncome');
    if (app.income.monthlyHousingPayment === null) missingKeys.push('monthlyHousingPayment');
    if (app.income.monthlyDebtObligations === null) missingKeys.push('monthlyDebtObligations');
    if (!app.income.housingStatus) missingKeys.push('housingStatus');
    if (!app.loan.loanPurpose) missingKeys.push('loanPurpose');
    if (!app.loan.vehicleVin) missingKeys.push('vehicleVin');
    if (app.loan.vehicleYear === null) missingKeys.push('vehicleYear');
    if (!app.loan.vehicleMake) missingKeys.push('vehicleMake');
    if (!app.loan.vehicleModel) missingKeys.push('vehicleModel');
    if (app.loan.vehicleMileage === null) missingKeys.push('vehicleMileage');
    if (app.loan.vehiclePrice === null) missingKeys.push('vehiclePrice');
    if (app.loan.downPayment === null) missingKeys.push('downPayment');
    if (app.loan.requestedAmount === null) missingKeys.push('requestedAmount');
    if (app.loan.termMonths === null) missingKeys.push('termMonths');

    if (missingKeys.length === 0) {
      app.lastSyncedChatMessageId = lastUserMsgId;
      if (detFields.length > 0) saveApplication(app);
      return detFields;
    }

    const transcript = app.messages
      .filter((m) => (m.role === 'user' || m.role === 'assistant') && m.text.trim())
      .slice(-30)
      .map((m) => `${m.role === 'user' ? 'User' : 'Agent'}: ${m.text.trim()}`)
      .join('\n');

    const llmFields: string[] = [];
    try {
      const ai = getGeminiClient();
      const prompt = `Extract any auto loan application details explicitly stated by the User in this chat transcript for fields that are still missing.
Only extract values explicitly provided by the User (use preceding Agent questions to interpret short answers like "$0" or "None" or "4 years"). Never guess or fabricate unstated fields. Return null for anything not provided by the User.

Still-missing fields: ${missingKeys.join(', ')}

Already recorded summary:
Personal=${JSON.stringify(compactRecord(app.personal as unknown as Record<string, unknown>))}
Employment=${JSON.stringify(compactRecord(app.employment as unknown as Record<string, unknown>))}
Income=${JSON.stringify(compactRecord(app.income as unknown as Record<string, unknown>))}
Loan=${JSON.stringify(compactRecord(app.loan as unknown as Record<string, unknown>))}

Chat transcript:
${transcript}`;

      const response = await generateContentWithRetry(
        ai,
        {
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
            responseMimeType: 'application/json',
            responseSchema: CHAT_BACKFILL_SCHEMA,
          },
        },
        { model: FAST_MODEL }
      );

      const rawJson = (response.text ?? '{}')
        .trim()
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/```$/i, '')
        .trim();
      const parsed = JSON.parse(rawJson) as Record<string, unknown>;

      const applyStr = (
        target: Record<string, unknown>,
        key: string,
        prefix: string,
        path: string,
        normalize?: (v: string) => string | null
      ) => {
        const cur = String(target[key] ?? '').trim();
        if (cur) return;
        const raw = parsed[key];
        if (typeof raw !== 'string' || !raw.trim()) return;
        const val = normalize ? normalize(raw.trim()) : raw.trim();
        if (!val) return;
        target[key] = val;
        llmFields.push(`${prefix}: ${key}`);
        recordExtractedField(app.id, path, val);
      };

      const applyNum = (
        target: Record<string, unknown>,
        key: string,
        prefix: string,
        path: string,
        min: number,
        max: number,
        roundInt = false
      ) => {
        if (target[key] !== null && target[key] !== undefined) return;
        const raw = toFinitePositiveNumber(parsed[key]);
        if (raw === null || raw < min || raw > max) return;
        const val = roundInt ? Math.round(raw) : raw;
        target[key] = val;
        llmFields.push(`${prefix}: ${key}`);
        recordExtractedField(app.id, path, val);
      };

      const personalTarget = app.personal as unknown as Record<string, unknown>;
      applyStr(personalTarget, 'fullName', 'Personal', 'personal.fullName');
      applyStr(personalTarget, 'email', 'Personal', 'personal.email');
      applyStr(personalTarget, 'phone', 'Personal', 'personal.phone');
      applyStr(personalTarget, 'dateOfBirth', 'Personal', 'personal.dateOfBirth', normalizeDateOfBirth);
      applyStr(personalTarget, 'address', 'Personal', 'personal.address');
      applyStr(personalTarget, 'cityStateZip', 'Personal', 'personal.cityStateZip');
      applyStr(personalTarget, 'citizenshipStatus', 'Personal', 'personal.citizenshipStatus');
      applyStr(personalTarget, 'ssnLast4', 'Personal', 'personal.ssnLast4', (v) => {
        const digits = v.replace(/\D/g, '');
        return digits.length === 4 ? digits : null;
      });

      const empTarget = app.employment as unknown as Record<string, unknown>;
      applyStr(
        empTarget,
        'employmentStatus',
        'Employment',
        'employment.employmentStatus',
        normalizeEmploymentStatus
      );
      applyStr(empTarget, 'employerName', 'Employment', 'employment.employerName');
      applyStr(empTarget, 'jobTitle', 'Employment', 'employment.jobTitle');
      applyStr(empTarget, 'industry', 'Employment', 'employment.industry');
      applyStr(empTarget, 'workEmail', 'Employment', 'employment.workEmail');
      applyNum(empTarget, 'yearsAtEmployer', 'Employment', 'employment.yearsAtEmployer', 0, 70);

      const incTarget = app.income as unknown as Record<string, unknown>;
      applyNum(incTarget, 'annualGrossIncome', 'Income', 'income.annualGrossIncome', 1, 10000000, true);
      applyNum(
        incTarget,
        'additionalAnnualIncome',
        'Income',
        'income.additionalAnnualIncome',
        0,
        10000000,
        true
      );
      applyNum(
        incTarget,
        'monthlyHousingPayment',
        'Income',
        'income.monthlyHousingPayment',
        0,
        200000,
        true
      );
      applyNum(
        incTarget,
        'monthlyDebtObligations',
        'Income',
        'income.monthlyDebtObligations',
        0,
        200000,
        true
      );
      applyStr(incTarget, 'housingStatus', 'Income', 'income.housingStatus');

      const loanTarget = app.loan as unknown as Record<string, unknown>;
      applyStr(loanTarget, 'loanPurpose', 'Auto Loan', 'loan.loanPurpose', normalizeAutoPurpose);
      applyStr(loanTarget, 'vehicleVin', 'Vehicle', 'loan.vehicleVin', (v) => {
        const up = v.replace(/\s+/g, '').toUpperCase();
        return /^[A-HJ-NPR-Z0-9]{17}$/.test(up) ? up : null;
      });
      applyNum(loanTarget, 'vehicleYear', 'Vehicle', 'loan.vehicleYear', 1990, 2027, true);
      applyStr(loanTarget, 'vehicleMake', 'Vehicle', 'loan.vehicleMake');
      applyStr(loanTarget, 'vehicleModel', 'Vehicle', 'loan.vehicleModel');
      applyNum(loanTarget, 'vehicleMileage', 'Vehicle', 'loan.vehicleMileage', 0, 500000, true);
      applyNum(loanTarget, 'vehiclePrice', 'Vehicle', 'loan.vehiclePrice', 2000, 500000, true);
      applyNum(loanTarget, 'downPayment', 'Auto Loan', 'loan.downPayment', 0, 500000, true);
      applyNum(loanTarget, 'requestedAmount', 'Auto Loan', 'loan.requestedAmount', 2000, 500000, true);
      applyNum(loanTarget, 'termMonths', 'Auto Loan', 'loan.termMonths', 12, 84, true);

      if (
        app.loan.requestedAmount === null &&
        app.loan.vehiclePrice !== null &&
        app.loan.vehiclePrice > 0 &&
        app.loan.downPayment !== null
      ) {
        const derived = Math.max(0, Math.round(app.loan.vehiclePrice - app.loan.downPayment));
        if (derived >= 2000) {
          app.loan.requestedAmount = derived;
          llmFields.push('Auto Loan: requestedAmount');
          recordExtractedField(app.id, 'loan.requestedAmount', derived);
        }
      }

      app.lastSyncedChatMessageId = lastUserMsgId;
    } catch {
      // Fall back gracefully to deterministic extraction if LLM backfill hits a transient issue
    }

    const combined = Array.from(new Set([...detFields, ...llmFields]));
    if (combined.length > 0) {
      saveApplication(app);
    } else if (app.lastSyncedChatMessageId === lastUserMsgId) {
      saveApplication(app, { persist: true, emitSync: false });
    }
    return combined;
  };

  const promise = run().finally(() => {
    inFlightChatBackfills.delete(app.id);
  });
  inFlightChatBackfills.set(app.id, promise);
  return promise;
}

export function scheduleBackgroundChatBackfill(appId: string): void {
  const app = getApplication(appId);
  if (!app || isSubmittedApplication(app) || app.status === 'abandoned') return;
  const userMessages = app.messages.filter(
    (m) => m.role === 'user' && m.text.trim().length > 0
  );
  if (userMessages.length === 0) return;

  const lastUserMsgId = userMessages[userMessages.length - 1].id;
  if (!hasIncompleteCoreSections(app) || app.lastSyncedChatMessageId === lastUserMsgId) {
    return;
  }

  void backfillApplicationDetailsFromChatHistory(app)
    .then(async (fields) => {
      if (fields.length > 0) {
        const latest = getApplication(appId);
        if (
          latest &&
          latest.metrics.readyToSubmit &&
          !isSubmittedApplication(latest) &&
          !latest.autoSubmitSuppressed
        ) {
          await reviewAndAutoSubmitApplication(latest.id, {
            triggerSource: 'chat_update',
            emitSubmissionChatMessage: true,
          });
        }
      }
    })
    .catch((err) => {
      console.warn('Background chat backfill failed:', err);
    });
}

export async function handleAgentTurn(
  app: LoanApplication,
  userMessageText: string
): Promise<{ assistantMessage: ChatMessage; application: LoanApplication }> {
  const ai = getGeminiClient();

  // Wait for any in-flight background chat reconciliation before building context
  const pendingBackfill = inFlightChatBackfills.get(app.id);
  if (pendingBackfill) {
    await pendingBackfill.catch(() => []);
  }

  // Fast <1ms deterministic pass over prior chat responses before Gemini sees the record
  const preBackfilledFields = applyDeterministicChatBackfill(app);

  // If there are un-audited past user messages prior to this turn on an incomplete app
  // (or user refers to previously shared info), run structured chat-history backfill first
  // so missing fields are populated and not re-asked.
  const priorUserMessages = app.messages.filter(
    (m) => m.role === 'user' && m.text.trim().length > 0
  );
  const referencesPastChat =
    /\b(already|earlier|above|previous(?:ly)?|before|told you|gave you|shared|what else|what'?s missing|still need|past response)\b/i.test(
      userMessageText
    );
  const hasUnsyncedPriorChat =
    priorUserMessages.length > 0 &&
    hasIncompleteCoreSections(app) &&
    app.lastSyncedChatMessageId !== priorUserMessages[priorUserMessages.length - 1].id;

  if (
    !isSubmittedApplication(app) &&
    app.status !== 'abandoned' &&
    (hasUnsyncedPriorChat || (referencesPastChat && priorUserMessages.length > 0 && hasIncompleteCoreSections(app)))
  ) {
    const llmBackfilled = await backfillApplicationDetailsFromChatHistory(app, {
      force: referencesPastChat,
    });
    for (const f of llmBackfilled) {
      if (!preBackfilledFields.includes(f)) {
        preBackfilledFields.push(f);
      }
    }
  }

  const now = new Date().toISOString();
  const userMessage: ChatMessage = {
    id: crypto.randomUUID(),
    role: 'user',
    text: userMessageText,
    timestamp: now,
  };

  // Build history including the new user message without persisting it until the first model call succeeds,
  // so transient 503/429 failures do not leave duplicate/orphaned user messages on retry.
  let userMessagePersisted = false;
  const ensureUserMessagePersisted = () => {
    if (!userMessagePersisted) {
      app.messages.push(userMessage);
      saveApplication(app, { persist: false, emitSync: false });
      userMessagePersisted = true;
    }
  };

  const recentMessages = [...app.messages, userMessage]
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .slice(-16);

  const contents: Content[] = recentMessages.map((m) => ({
    role: m.role === 'user' ? 'user' : 'model',
    parts: [{ text: m.text }],
  }));

  const updatedFields: string[] = [...preBackfilledFields];
  let actionPrompt: ChatActionPrompt | undefined;

  let currentContents: Content[] = contents;
  let finalReplyText = '';

  const turnStart = performance.now();
  let promptTokens = 0;
  let outputTokens = 0;
  let totalTokens = 0;
  let toolCallsAttempted = 0;
  let toolCallsSucceeded = 0;
  const toolNames: string[] = [];
  let fieldsExtractedCount = preBackfilledFields.length;

  const ASYNC_WORKFLOW_TOOLS = new Set([
    'run_vehicle_verification',
    'run_underwriting_review',
    'run_credit_approval',
    'run_compliance_check',
    'run_closing_processing',
    'sign_closing_documents',
  ]);

  for (let step = 0; step < 5; step++) {
    const response = await generateContentWithRetry(
      ai,
      {
        contents: currentContents,
        config: {
          systemInstruction: buildSystemInstruction(app),
          tools: agentTools,
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
        },
      },
      { model: FAST_MODEL }
    );

    ensureUserMessagePersisted();

    const usage = response.usageMetadata;
    if (usage) {
      const pTok = usage.promptTokenCount ?? 0;
      const oTok =
        (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0);
      const tTok = usage.totalTokenCount ?? pTok + oTok;
      promptTokens += pTok;
      outputTokens += oTok;
      totalTokens += tTok;
    }

    const modelContent = response.candidates?.[0]?.content;
    const functionCalls = response.functionCalls;

    if (!functionCalls || functionCalls.length === 0) {
      finalReplyText = (response.text ?? '').trim();
      break;
    }

    if (modelContent) {
      currentContents = [...currentContents, modelContent];
    }

    let mutatedInStep = false;

    const executeToolCall = async (call: (typeof functionCalls)[number]) => {
      const args = (call.args ?? {}) as Record<string, unknown>;
      let toolResult: Record<string, unknown> = { ok: true };
      toolCallsAttempted += 1;
      if (call.name) {
        toolNames.push(call.name);
      }

      if (call.name === 'update_personal_details') {
        const fields = [
          'fullName',
          'email',
          'phone',
          'dateOfBirth',
          'address',
          'cityStateZip',
          'citizenshipStatus',
          'ssnLast4',
        ] as const;
        for (const key of fields) {
          if (typeof args[key] === 'string' && args[key].trim() !== '') {
            app.personal[key] = args[key].trim();
            updatedFields.push(`Personal: ${key}`);
            recordExtractedField(app.id, `personal.${key}`, app.personal[key]);
            fieldsExtractedCount += 1;
            mutatedInStep = true;
          }
        }
        if (mutatedInStep) {
          saveApplication(app, { persist: false, emitSync: false });
        }
        toolResult = { ok: true, personal: app.personal, metrics: app.metrics };
      } else if (call.name === 'update_employment_details') {
        const strFields = [
          'employmentStatus',
          'employerName',
          'jobTitle',
          'industry',
          'workEmail',
        ] as const;
        for (const key of strFields) {
          if (typeof args[key] === 'string' && args[key].trim() !== '') {
            app.employment[key] = args[key].trim();
            updatedFields.push(`Employment: ${key}`);
            recordExtractedField(app.id, `employment.${key}`, app.employment[key]);
            fieldsExtractedCount += 1;
            mutatedInStep = true;
          }
        }
        if (typeof args.yearsAtEmployer === 'number' && !Number.isNaN(args.yearsAtEmployer)) {
          app.employment.yearsAtEmployer = args.yearsAtEmployer;
          updatedFields.push('Employment: yearsAtEmployer');
          recordExtractedField(
            app.id,
            'employment.yearsAtEmployer',
            app.employment.yearsAtEmployer
          );
          fieldsExtractedCount += 1;
          mutatedInStep = true;
        }
        if (mutatedInStep) {
          saveApplication(app, { persist: false, emitSync: false });
        }
        toolResult = { ok: true, employment: app.employment, metrics: app.metrics };
      } else if (call.name === 'update_income_details') {
        const numFields = [
          'annualGrossIncome',
          'additionalAnnualIncome',
          'monthlyHousingPayment',
          'monthlyDebtObligations',
        ] as const;
        for (const key of numFields) {
          if (typeof args[key] === 'number' && !Number.isNaN(args[key])) {
            app.income[key] = args[key];
            updatedFields.push(`Income: ${key}`);
            recordExtractedField(app.id, `income.${key}`, app.income[key]);
            fieldsExtractedCount += 1;
            mutatedInStep = true;
          }
        }
        if (typeof args.housingStatus === 'string' && args.housingStatus.trim() !== '') {
          app.income.housingStatus = args.housingStatus.trim();
          updatedFields.push('Income: housingStatus');
          recordExtractedField(app.id, 'income.housingStatus', app.income.housingStatus);
          fieldsExtractedCount += 1;
          mutatedInStep = true;
        }
        if (mutatedInStep) {
          saveApplication(app, { persist: false, emitSync: false });
        }
        toolResult = { ok: true, income: app.income, metrics: app.metrics };
      } else if (call.name === 'update_loan_details') {
        if (typeof args.loanPurpose === 'string' && args.loanPurpose.trim() !== '') {
          const normalized = normalizeAutoPurpose(args.loanPurpose);
          if (!normalized) {
            recordRejectedExtraction();
            toolResult = {
              ok: false,
              error:
                'Only auto loan types are supported (New Vehicle Purchase, Used Vehicle Purchase, Auto Loan Refinance, Lease Buyout).',
            };
            return {
              functionResponse: {
                id: call.id,
                name: call.name,
                response: toolResult,
              },
            };
          }
          app.loan.loanPurpose = normalized;
          updatedFields.push('Auto Loan: loanPurpose');
          recordExtractedField(app.id, 'loan.loanPurpose', app.loan.loanPurpose);
          fieldsExtractedCount += 1;
          mutatedInStep = true;
        }
        if (typeof args.vehicleVin === 'string' && args.vehicleVin.trim() !== '') {
          app.loan.vehicleVin = args.vehicleVin.trim().toUpperCase();
          updatedFields.push('Vehicle: VIN');
          recordExtractedField(app.id, 'loan.vehicleVin', app.loan.vehicleVin);
          fieldsExtractedCount += 1;
          mutatedInStep = true;
        }
        if (typeof args.vehicleYear === 'number' && !Number.isNaN(args.vehicleYear)) {
          app.loan.vehicleYear = Math.round(args.vehicleYear);
          updatedFields.push('Vehicle: year');
          recordExtractedField(app.id, 'loan.vehicleYear', app.loan.vehicleYear);
          fieldsExtractedCount += 1;
          mutatedInStep = true;
        }
        if (typeof args.vehicleMake === 'string' && args.vehicleMake.trim() !== '') {
          app.loan.vehicleMake = args.vehicleMake.trim();
          updatedFields.push('Vehicle: make');
          recordExtractedField(app.id, 'loan.vehicleMake', app.loan.vehicleMake);
          fieldsExtractedCount += 1;
          mutatedInStep = true;
        }
        if (typeof args.vehicleModel === 'string' && args.vehicleModel.trim() !== '') {
          app.loan.vehicleModel = args.vehicleModel.trim();
          updatedFields.push('Vehicle: model');
          recordExtractedField(app.id, 'loan.vehicleModel', app.loan.vehicleModel);
          fieldsExtractedCount += 1;
          mutatedInStep = true;
        }
        if (typeof args.vehicleMileage === 'number' && !Number.isNaN(args.vehicleMileage)) {
          app.loan.vehicleMileage = Math.round(args.vehicleMileage);
          updatedFields.push('Vehicle: mileage');
          recordExtractedField(app.id, 'loan.vehicleMileage', app.loan.vehicleMileage);
          fieldsExtractedCount += 1;
          mutatedInStep = true;
        }
        if (typeof args.vehiclePrice === 'number' && !Number.isNaN(args.vehiclePrice)) {
          app.loan.vehiclePrice = args.vehiclePrice;
          updatedFields.push('Vehicle: price');
          recordExtractedField(app.id, 'loan.vehiclePrice', app.loan.vehiclePrice);
          fieldsExtractedCount += 1;
          mutatedInStep = true;
        }
        if (typeof args.downPayment === 'number' && !Number.isNaN(args.downPayment)) {
          app.loan.downPayment = args.downPayment;
          updatedFields.push('Auto Loan: downPayment');
          recordExtractedField(app.id, 'loan.downPayment', app.loan.downPayment);
          fieldsExtractedCount += 1;
          mutatedInStep = true;
        }
        if (typeof args.requestedAmount === 'number' && !Number.isNaN(args.requestedAmount)) {
          app.loan.requestedAmount = args.requestedAmount;
          updatedFields.push('Auto Loan: requestedAmount');
          recordExtractedField(app.id, 'loan.requestedAmount', app.loan.requestedAmount);
          fieldsExtractedCount += 1;
          mutatedInStep = true;
        } else if (
          app.loan.requestedAmount === null &&
          app.loan.vehiclePrice !== null &&
          app.loan.downPayment !== null
        ) {
          app.loan.requestedAmount = Math.max(
            0,
            app.loan.vehiclePrice - app.loan.downPayment
          );
          updatedFields.push('Auto Loan: requestedAmount');
          recordExtractedField(app.id, 'loan.requestedAmount', app.loan.requestedAmount);
          fieldsExtractedCount += 1;
          mutatedInStep = true;
        }
        if (typeof args.termMonths === 'number' && !Number.isNaN(args.termMonths)) {
          app.loan.termMonths = Math.round(args.termMonths);
          updatedFields.push('Auto Loan: termMonths');
          recordExtractedField(app.id, 'loan.termMonths', app.loan.termMonths);
          fieldsExtractedCount += 1;
          mutatedInStep = true;
        }
        if (
          typeof args.preferredPaymentDay === 'number' &&
          !Number.isNaN(args.preferredPaymentDay)
        ) {
          app.loan.preferredPaymentDay = Math.min(
            28,
            Math.max(1, Math.round(args.preferredPaymentDay))
          );
          updatedFields.push('Auto Loan: preferredPaymentDay');
          recordExtractedField(
            app.id,
            'loan.preferredPaymentDay',
            app.loan.preferredPaymentDay
          );
          fieldsExtractedCount += 1;
          mutatedInStep = true;
        }
        if (mutatedInStep) {
          saveApplication(app, { persist: false, emitSync: false });
        }
        toolResult = { ok: true, loan: app.loan, metrics: app.metrics };
      } else if (call.name === 'request_document_upload') {
        const docType = args.docType as DocumentType;
        if (app.documents[docType]) {
          actionPrompt = {
            type: 'upload_request',
            docType,
            docLabel: app.documents[docType].label,
          };
          toolResult = {
            ok: true,
            surfacedUploadCardFor: docType,
            currentStatus: app.documents[docType].status,
          };
        } else {
          toolResult = { ok: false, error: 'Unknown auto loan document type.' };
        }
      } else if (call.name === 'calculate_loan_scenario') {
        const amount = Number(args.requestedAmount ?? 0);
        const term = Number(args.termMonths ?? 60);
        const purpose = String(
          args.loanPurpose ?? app.loan.loanPurpose ?? 'New Vehicle Purchase'
        );
        const vehiclePrice =
          typeof args.vehiclePrice === 'number'
            ? args.vehiclePrice
            : app.loan.vehiclePrice;
        const ltv =
          vehiclePrice && vehiclePrice > 0
            ? Number(((amount / vehiclePrice) * 100).toFixed(1))
            : app.metrics.ltvRatioPercent;
        const est = calculateLoanEstimate(
          amount,
          term,
          app.metrics.dtiRatioPercent,
          purpose,
          ltv
        );
        toolResult = {
          ok: true,
          requestedAmount: amount,
          termMonths: term,
          loanPurpose: purpose,
          ltvRatioPercent: ltv,
          indicativeAprPercent: est.estimatedApr,
          estimatedMonthlyPaymentUsd: est.estimatedMonthlyPayment,
          totalEstimatedPaymentsUsd:
            est.estimatedMonthlyPayment !== null
              ? Number((est.estimatedMonthlyPayment * term).toFixed(2))
              : null,
        };
      } else if (call.name === 'get_borrowing_guide') {
        const section =
          typeof args.section === 'string' && args.section.trim()
            ? args.section.trim()
            : 'all';
        const loanType =
          typeof args.loanType === 'string' && args.loanType.trim()
            ? args.loanType.trim()
            : undefined;
        toolResult = getBorrowingGuideSection(section, loanType);
      } else if (call.name === 'search_loan_faq') {
        const query = String(args.query ?? '').trim();
        const category =
          typeof args.category === 'string' && args.category.trim()
            ? args.category.trim()
            : undefined;
        toolResult = searchLoanKnowledge(query, category);
      } else if (call.name === 'run_vehicle_verification') {
        try {
          const report = await runVehicleVerificationWorkflow(app.id, 'agent_tool', {
            emitChatFollowUp: false,
          });
          updatedFields.push(`Vehicle Verification: ${report.statusLabel}`);
          toolResult = {
            ok: true,
            status: report.status,
            statusLabel: report.statusLabel,
            vinValidated: report.vinValidated,
            titleBrandStatus: report.titleBrandStatus,
            valuation: report.valuation,
            summary: report.summary,
            checks: report.checks,
            conditions: report.conditions,
          };
        } catch (vehErr) {
          toolResult = {
            ok: false,
            error:
              vehErr instanceof Error
                ? vehErr.message
                : 'Vehicle and collateral verification could not complete.',
          };
        }
      } else if (call.name === 'run_underwriting_review') {
        try {
          const report = await runUnderwritingWorkflow(app.id, 'agent_tool', {
            emitChatFollowUp: false,
          });
          updatedFields.push(`Underwriting: ${report.decisionLabel}`);
          toolResult = {
            ok: true,
            status: report.status,
            decisionLabel: report.decisionLabel,
            riskTier: report.riskTier,
            recommendedApr: report.recommendedApr,
            recommendedMaxAmount: report.recommendedMaxAmount,
            recommendedTermMonths: report.recommendedTermMonths,
            estimatedMonthlyPayment: report.estimatedMonthlyPayment,
            executiveSummary: report.executiveSummary,
            strengths: report.strengths,
            riskFlags: report.riskFlags,
            stipulations: report.stipulations,
            policyChecks: report.policyChecks,
          };
        } catch (uwErr) {
          toolResult = {
            ok: false,
            error:
              uwErr instanceof Error
                ? uwErr.message
                : 'Underwriting review could not complete.',
          };
        }
      } else if (call.name === 'run_credit_approval') {
        try {
          const report = await runCreditApprovalWorkflow(app.id, 'agent_tool', {
            emitChatFollowUp: false,
          });
          updatedFields.push(`Credit Approval: ${report.decisionLabel}`);
          toolResult = {
            ok: true,
            status: report.status,
            decisionLabel: report.decisionLabel,
            authorityLevel: report.authorityLevel,
            approvedAmount: report.approvedAmount,
            approvedApr: report.approvedApr,
            approvedTermMonths: report.approvedTermMonths,
            estimatedMonthlyPayment: report.estimatedMonthlyPayment,
            approvalExpirationDate: report.approvalExpirationDate,
            decisionRationale: report.decisionRationale,
            creditConditions: report.creditConditions,
          };
        } catch (caErr) {
          toolResult = {
            ok: false,
            error:
              caErr instanceof Error
                ? caErr.message
                : 'Credit approval review could not complete.',
          };
        }
      } else if (call.name === 'run_compliance_check') {
        try {
          const report = await runComplianceWorkflow(app.id, 'agent_tool', {
            emitChatFollowUp: false,
          });
          updatedFields.push(`Compliance: ${report.statusLabel}`);
          toolResult = {
            ok: true,
            status: report.status,
            statusLabel: report.statusLabel,
            overallReadiness: report.overallReadiness,
            summary: report.summary,
            checks: report.checks,
            openConditions: report.openConditions,
          };
        } catch (compErr) {
          toolResult = {
            ok: false,
            error:
              compErr instanceof Error
                ? compErr.message
                : 'Conditions and compliance check could not complete.',
          };
        }
      } else if (call.name === 'run_closing_processing') {
        try {
          const report = await runClosingProcessingWorkflow(app.id, 'agent_tool', {
            emitChatFollowUp: false,
          });
          updatedFields.push(`Closing: ${report.statusLabel}`);
          toolResult = {
            ok: true,
            status: report.status,
            statusLabel: report.statusLabel,
            contractNumber: report.contractSummary.contractNumber,
            agreementId: report.loanAgreement.agreementId,
            fundingPackageId: report.fundingPackage.packageId,
            totalFeesAndTaxes: report.feeAndTaxBreakdown.totalFeesAndTaxes,
            lienholder: report.lienholder,
            customerSignature: report.customerSignature,
            summary: report.summary,
          };
        } catch (closeErr) {
          toolResult = {
            ok: false,
            error:
              closeErr instanceof Error
                ? closeErr.message
                : 'Closing and processing workflow could not complete.',
          };
        }
      } else if (call.name === 'sign_closing_documents') {
        try {
          const signerName = String(args.signerName ?? '').trim() || app.personal.fullName;
          const report = await signClosingDocuments(app.id, signerName, {
            emitChatFollowUp: false,
          });
          updatedFields.push(`Closing Signed: ${report.customerSignature.signerName}`);
          toolResult = {
            ok: true,
            status: report.status,
            statusLabel: report.statusLabel,
            signingAuditId: report.customerSignature.signingAuditId,
            signedAt: report.customerSignature.signedAt,
            fundingPackageId: report.fundingPackage.packageId,
          };
        } catch (signErr) {
          toolResult = {
            ok: false,
            error:
              signErr instanceof Error
                ? signErr.message
                : 'Unable to record closing signature.',
          };
        }
      } else if (call.name === 'submit_loan_application') {
        if (!app.metrics.readyToSubmit) {
          toolResult = {
            ok: false,
            error:
              'Auto loan application is not yet ready to submit. Verify all 4 sections (including vehicle details) and all 3 required documents are complete.',
            metrics: app.metrics,
          };
        } else {
          const sig = String(args.signatureName ?? '').trim();
          const submitted = submitLoanApplication(app, sig || app.personal.fullName, {
            appendConfirmationChatMessage: false,
          });
          updatedFields.push('Auto Loan Application Submitted');
          toolResult = {
            ok: true,
            submittedAt: submitted.submittedAt,
            confirmationCode: submitted.submissionConfirmationCode,
            decisionWorkflowInitiated: true,
          };
        }
      }

      if (toolResult.ok !== false) {
        toolCallsSucceeded += 1;
      }

      return {
        functionResponse: {
          id: call.id,
          name: call.name,
          response: toolResult,
        },
      };
    };

    // Execute synchronous field updates / lookups first so any async workflow calls in the same batch see updated state,
    // then run async workflow calls concurrently while preserving original functionCalls order.
    const indexedSyncCalls = functionCalls
      .map((call, idx) => ({ call, idx }))
      .filter(({ call }) => !ASYNC_WORKFLOW_TOOLS.has(call.name ?? ''));
    const indexedAsyncCalls = functionCalls
      .map((call, idx) => ({ call, idx }))
      .filter(({ call }) => ASYNC_WORKFLOW_TOOLS.has(call.name ?? ''));

    const orderedResponses = new Array<Awaited<ReturnType<typeof executeToolCall>>>(
      functionCalls.length
    );

    for (const { call, idx } of indexedSyncCalls) {
      orderedResponses[idx] = await executeToolCall(call);
    }

    if (mutatedInStep && indexedAsyncCalls.length > 0) {
      saveApplication(app, { persist: false, emitSync: true });
    }

    if (indexedAsyncCalls.length > 0) {
      const asyncResults = await Promise.all(
        indexedAsyncCalls.map(async ({ call, idx }) => ({
          idx,
          part: await executeToolCall(call),
        }))
      );
      for (const { idx, part } of asyncResults) {
        orderedResponses[idx] = part;
      }
    }

    const calledNamesInStep = functionCalls
      .map((c) => c.name ?? '')
      .filter(Boolean);
    if (
      canFastFinalizeIntakeTurn(
        userMessageText,
        calledNamesInStep,
        updatedFields,
        Boolean(actionPrompt)
      )
    ) {
      const fast = buildDirectIntakeReply(app, updatedFields, actionPrompt);
      finalReplyText = fast.replyText;
      actionPrompt = fast.nextActionPrompt;
      break;
    }

    currentContents = [
      ...currentContents,
      {
        role: 'user',
        parts: orderedResponses,
      },
    ];
  }

  if (!finalReplyText) {
    finalReplyText =
      'I have updated your auto loan application record. Let me know if you have any questions or would like to continue with the next detail.';
  }

  const responseTimeMs = Math.round(performance.now() - turnStart);
  const hallucinationAudit = auditAssistantResponseForHallucination(
    app,
    finalReplyText
  );

  recordTurnEvaluation({
    applicationId: app.id,
    referenceCode: app.referenceCode,
    operation: 'chat_turn',
    responseTimeMs,
    promptTokens,
    outputTokens,
    totalTokens,
    toolCallsAttempted,
    toolCallsSucceeded,
    toolNames: Array.from(new Set(toolNames)),
    fieldsExtracted: fieldsExtractedCount,
    hallucinationDetected: hallucinationAudit.hallucinationDetected,
    hallucinationReason: hallucinationAudit.reason,
  });

  let finalApp = app;

  if (
    finalApp.metrics.readyToSubmit &&
    !isSubmittedApplication(finalApp) &&
    !finalApp.autoSubmitSuppressed &&
    !toolNames.includes('submit_loan_application')
  ) {
    const autoResult = await reviewAndAutoSubmitApplication(finalApp.id, {
      triggerSource: 'chat_update',
      emitSubmissionChatMessage: false,
    });
    if (autoResult) {
      finalApp = autoResult.application;
      updatedFields.push(
        `Vehicle Verification: ${autoResult.vehicleVerification.statusLabel}`,
        'Auto Loan Application Submitted'
      );
      actionPrompt = undefined;
      const autoSummary = `All required sections and documents are now complete (${finalApp.metrics.completionPercent}%). Customer Experience Agent reviewed your application details, completed Vehicle & Collateral Verification (${autoResult.vehicleVerification.statusLabel} · ${autoResult.vehicleVerification.titleBrandStatus}), and automatically submitted application ${finalApp.referenceCode} under confirmation code ${finalApp.submissionConfirmationCode}.\n\nThe Underwriting & Credit Decisioning Agent workflow (Underwriting, Conditions & Compliance for Title/Insurance/Appraisal/KYC/AML, and Credit Approval) is now running automatically and streaming results in the Submit & Review tab.`;
      finalReplyText = finalReplyText
        ? `${finalReplyText}\n\n${autoSummary}`
        : autoSummary;
    }
  } else if (
    !actionPrompt &&
    finalApp.metrics.readyToSubmit &&
    !isSubmittedApplication(finalApp) &&
    finalApp.autoSubmitSuppressed
  ) {
    actionPrompt = { type: 'ready_to_submit' };
  }

  const assistantMessage: ChatMessage = {
    id: crypto.randomUUID(),
    role: 'assistant',
    text: finalReplyText,
    timestamp: new Date().toISOString(),
    updatedFields: updatedFields.length > 0 ? Array.from(new Set(updatedFields)) : undefined,
    actionPrompt,
  };

  // Mark this user message as reconciled when fields were extracted, sections are complete,
  // or the message had no uncaptured intake cues (numbers, email, address, status keywords).
  const hasIntakeCues =
    /\d|@|\b(street|ave|blvd|road|drive|lane|full[-\s]?time|part[-\s]?time|self[-\s]?employed|retired|contractor|income|salary|rent|mortgage|debt|employer|work|live|name|honda|toyota|ford|tesla|bmw|chevrolet|nissan|hyundai|kia|subaru|mazda|jeep|lexus|audi|mercedes)\b/i.test(
      userMessageText
    );
  if (
    fieldsExtractedCount > 0 ||
    !hasIncompleteCoreSections(finalApp) ||
    !hasIntakeCues
  ) {
    finalApp.lastSyncedChatMessageId = userMessage.id;
  }

  finalApp.messages.push(assistantMessage);
  saveApplication(finalApp);

  return { assistantMessage, application: finalApp };
}

function stripRtfText(rtf: string): string {
  return rtf
    .replace(/\{\*?\\[^{}]+;\}/g, ' ')
    .replace(/\\par[d]?/g, '\n')
    .replace(/\\tab/g, '\t')
    .replace(/\\'[0-9a-fA-F]{2}/g, ' ')
    .replace(/\\[a-zA-Z]+-?\d*\s?/g, '')
    .replace(/[{}]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function extractWordDocumentText(buffer: Buffer): Promise<string> {
  try {
    const extractor = new WordExtractor();
    const doc = await extractor.extract(buffer);
    const parts = [doc.getHeaders(), doc.getBody(), doc.getFooters()]
      .map((s) => (s ?? '').trim())
      .filter(Boolean);
    const combined = parts.join('\n\n').trim();
    if (combined) {
      return combined;
    }
  } catch {
    // Some .doc files created by external tools are RTF or plain text with a .doc extension
  }

  const rawText = buffer.toString('utf-8');
  if (rawText.trimStart().startsWith('{\\rtf')) {
    return stripRtfText(rawText);
  }

  // Fallback for plain text or simple HTML saved with a .doc extension
  const printableCount = (rawText.match(/[\x20-\x7E\r\n\t]/g) ?? []).length;
  if (rawText.length > 0 && printableCount / rawText.length > 0.85) {
    return rawText.replace(/<[^>]+>/g, ' ').replace(/\s+\n/g, '\n').trim();
  }

  return '';
}

function normalizeDateOfBirth(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const [y, m, d] = trimmed.split('-').map(Number);
    if (y >= 1900 && y <= new Date().getFullYear() && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return trimmed;
    }
  }

  const slashMatch = trimmed.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (slashMatch) {
    const month = Number(slashMatch[1]);
    const day = Number(slashMatch[2]);
    const year = Number(slashMatch[3]);
    if (
      year >= 1900 &&
      year <= new Date().getFullYear() &&
      month >= 1 &&
      month <= 12 &&
      day >= 1 &&
      day <= 31
    ) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    const year = parsed.getUTCFullYear();
    if (year >= 1900 && year <= new Date().getUTCFullYear()) {
      return parsed.toISOString().slice(0, 10);
    }
  }

  return null;
}

function normalizeEmploymentStatus(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const lower = raw.trim().toLowerCase();
  if (!lower) return null;
  if (lower.includes('full') || lower === 'ft' || lower.includes('salaried')) return 'Full-Time';
  if (lower.includes('part') || lower === 'pt') return 'Part-Time';
  if (lower.includes('self') || lower.includes('1099') || lower.includes('freelance'))
    return 'Self-Employed';
  if (lower.includes('contract')) return 'Contractor';
  if (lower.includes('retire')) return 'Retired';
  if (lower.includes('unemploy')) return 'Unemployed';
  return null;
}

function toFinitePositiveNumber(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
    return raw;
  }
  return null;
}

interface DocumentExtractedFields {
  fullName?: string | null;
  dateOfBirth?: string | null;
  address?: string | null;
  cityStateZip?: string | null;
  employmentStatus?: string | null;
  employerName?: string | null;
  jobTitle?: string | null;
  industry?: string | null;
  yearsAtEmployer?: number | null;
  workEmail?: string | null;
  annualGrossIncome?: number | null;
  additionalAnnualIncome?: number | null;
  loanPurpose?: string | null;
  vehicleVin?: string | null;
  vehicleYear?: number | null;
  vehicleMake?: string | null;
  vehicleModel?: string | null;
  vehicleMileage?: number | null;
  vehiclePrice?: number | null;
  downPayment?: number | null;
  requestedAmount?: number | null;
  termMonths?: number | null;
}

function buildDocumentVerificationSchema(docType: DocumentType) {
  let extractedFieldsSchema: Record<string, unknown>;

  if (docType === 'government_id') {
    extractedFieldsSchema = {
      type: Type.OBJECT,
      description: 'Fields read from the driver license or state ID. Use null if not shown.',
      properties: {
        fullName: { type: Type.STRING, nullable: true },
        dateOfBirth: {
          type: Type.STRING,
          nullable: true,
          description: 'Date of birth normalized to YYYY-MM-DD.',
        },
        address: {
          type: Type.STRING,
          nullable: true,
          description: 'Street address line.',
        },
        cityStateZip: {
          type: Type.STRING,
          nullable: true,
          description: 'City, State ZIP (e.g. Austin, TX 78701).',
        },
      },
      required: ['fullName', 'dateOfBirth', 'address', 'cityStateZip'],
    };
  } else if (docType === 'proof_of_income') {
    extractedFieldsSchema = {
      type: Type.OBJECT,
      description:
        'Employment, income, and holder fields read from the income document. Use null if not shown.',
      properties: {
        fullName: { type: Type.STRING, nullable: true },
        address: { type: Type.STRING, nullable: true },
        cityStateZip: { type: Type.STRING, nullable: true },
        employmentStatus: {
          type: Type.STRING,
          nullable: true,
          description:
            'Full-Time, Part-Time, Self-Employed, Contractor, Retired, or Unemployed.',
        },
        employerName: { type: Type.STRING, nullable: true },
        jobTitle: { type: Type.STRING, nullable: true },
        industry: { type: Type.STRING, nullable: true },
        yearsAtEmployer: { type: Type.NUMBER, nullable: true },
        workEmail: { type: Type.STRING, nullable: true },
        annualGrossIncome: {
          type: Type.NUMBER,
          nullable: true,
          description: 'Annualized gross income in USD.',
        },
        additionalAnnualIncome: {
          type: Type.NUMBER,
          nullable: true,
          description: 'Annual bonus, overtime, or secondary income in USD.',
        },
      },
      required: [
        'employmentStatus',
        'employerName',
        'jobTitle',
        'annualGrossIncome',
      ],
    };
  } else if (docType === 'vehicle_purchase_agreement') {
    extractedFieldsSchema = {
      type: Type.OBJECT,
      description:
        'Vehicle, pricing, loan terms, and buyer fields read from the purchase agreement or payoff quote. Use null if not shown.',
      properties: {
        fullName: { type: Type.STRING, nullable: true },
        address: { type: Type.STRING, nullable: true },
        cityStateZip: { type: Type.STRING, nullable: true },
        loanPurpose: {
          type: Type.STRING,
          nullable: true,
          description:
            'New Vehicle Purchase, Used Vehicle Purchase, Auto Loan Refinance, or Lease Buyout.',
        },
        vehicleVin: {
          type: Type.STRING,
          nullable: true,
          description: '17-character Vehicle Identification Number (VIN).',
        },
        vehicleYear: { type: Type.INTEGER, nullable: true },
        vehicleMake: { type: Type.STRING, nullable: true },
        vehicleModel: { type: Type.STRING, nullable: true },
        vehicleMileage: { type: Type.INTEGER, nullable: true },
        vehiclePrice: { type: Type.NUMBER, nullable: true },
        downPayment: { type: Type.NUMBER, nullable: true },
        requestedAmount: { type: Type.NUMBER, nullable: true },
        termMonths: { type: Type.INTEGER, nullable: true },
      },
      required: [
        'loanPurpose',
        'vehicleYear',
        'vehicleMake',
        'vehicleModel',
        'vehiclePrice',
        'downPayment',
        'requestedAmount',
        'termMonths',
      ],
    };
  } else {
    extractedFieldsSchema = {
      type: Type.OBJECT,
      properties: {
        fullName: { type: Type.STRING, nullable: true },
      },
    };
  }

  return {
    type: Type.OBJECT,
    properties: {
      status: {
        type: Type.STRING,
        description: 'Either "verified" or "needs_review".',
      },
      extractedSummary: {
        type: Type.STRING,
        description: 'Short factual summary of extracted fields from the document.',
      },
      verificationNote: {
        type: Type.STRING,
        description:
          'Clear 1-2 sentence explanation for the borrower about verification outcome.',
      },
      extractedFields: extractedFieldsSchema,
    },
    required: ['status', 'extractedSummary', 'verificationNote', 'extractedFields'],
  };
}

function applyExtractedDocumentFields(
  app: LoanApplication,
  docType: DocumentType,
  extracted: DocumentExtractedFields | undefined
): string[] {
  if (!extracted || isSubmittedApplication(app)) {
    return [];
  }

  const updatedFields: string[] = [];

  const applyPersonalField = (
    key: 'fullName' | 'dateOfBirth' | 'address' | 'cityStateZip',
    value: string | null | undefined,
    overwriteExisting: boolean
  ) => {
    if (!value) return;
    const trimmed = value.trim();
    if (!trimmed) return;
    const current = app.personal[key].trim();
    if (!overwriteExisting && current !== '') return;
    if (current === trimmed) return;
    app.personal[key] = trimmed;
    updatedFields.push(`Personal: ${key}`);
    recordExtractedField(app.id, `personal.${key}`, trimmed);
  };

  if (docType === 'government_id') {
    applyPersonalField('fullName', extracted.fullName, true);
    applyPersonalField(
      'dateOfBirth',
      normalizeDateOfBirth(extracted.dateOfBirth),
      true
    );
    applyPersonalField('address', extracted.address, true);
    applyPersonalField('cityStateZip', extracted.cityStateZip, true);
    return updatedFields;
  }

  if (docType === 'proof_of_income') {
    applyPersonalField('fullName', extracted.fullName, false);
    applyPersonalField('address', extracted.address, false);
    applyPersonalField('cityStateZip', extracted.cityStateZip, false);

    const normalizedStatus = normalizeEmploymentStatus(extracted.employmentStatus);
    if (normalizedStatus && app.employment.employmentStatus !== normalizedStatus) {
      app.employment.employmentStatus = normalizedStatus;
      updatedFields.push('Employment: employmentStatus');
      recordExtractedField(app.id, 'employment.employmentStatus', normalizedStatus);
    }

    const strKeys = ['employerName', 'jobTitle', 'industry', 'workEmail'] as const;
    for (const key of strKeys) {
      const val = extracted[key];
      if (typeof val === 'string' && val.trim() !== '') {
        const trimmed = val.trim();
        if (app.employment[key] !== trimmed) {
          app.employment[key] = trimmed;
          updatedFields.push(`Employment: ${key}`);
          recordExtractedField(app.id, `employment.${key}`, trimmed);
        }
      }
    }

    const years = toFinitePositiveNumber(extracted.yearsAtEmployer);
    if (years !== null && years <= 70) {
      const roundedYears = Number(years.toFixed(1));
      if (app.employment.yearsAtEmployer !== roundedYears) {
        app.employment.yearsAtEmployer = roundedYears;
        updatedFields.push('Employment: yearsAtEmployer');
        recordExtractedField(app.id, 'employment.yearsAtEmployer', roundedYears);
      }
    }

    const annual = toFinitePositiveNumber(extracted.annualGrossIncome);
    if (annual !== null && annual > 0) {
      const roundedAnnual = Math.round(annual);
      if (app.income.annualGrossIncome !== roundedAnnual) {
        app.income.annualGrossIncome = roundedAnnual;
        updatedFields.push('Income: annualGrossIncome');
        recordExtractedField(app.id, 'income.annualGrossIncome', roundedAnnual);
      }
    }

    const additional = toFinitePositiveNumber(extracted.additionalAnnualIncome);
    if (additional !== null) {
      const roundedAdditional = Math.round(additional);
      if (app.income.additionalAnnualIncome !== roundedAdditional) {
        app.income.additionalAnnualIncome = roundedAdditional;
        updatedFields.push('Income: additionalAnnualIncome');
        recordExtractedField(
          app.id,
          'income.additionalAnnualIncome',
          roundedAdditional
        );
      }
    }

    return updatedFields;
  }

  if (docType === 'vehicle_purchase_agreement') {
    applyPersonalField('fullName', extracted.fullName, false);
    applyPersonalField('address', extracted.address, false);
    applyPersonalField('cityStateZip', extracted.cityStateZip, false);

    if (typeof extracted.loanPurpose === 'string' && extracted.loanPurpose.trim()) {
      const normalizedPurpose = normalizeAutoPurpose(extracted.loanPurpose);
      if (normalizedPurpose && app.loan.loanPurpose !== normalizedPurpose) {
        app.loan.loanPurpose = normalizedPurpose;
        updatedFields.push('Auto Loan: loanPurpose');
        recordExtractedField(app.id, 'loan.loanPurpose', normalizedPurpose);
      }
    }

    if (typeof extracted.vehicleVin === 'string' && extracted.vehicleVin.trim()) {
      const normalizedVin = extracted.vehicleVin.trim().toUpperCase();
      if (app.loan.vehicleVin !== normalizedVin) {
        app.loan.vehicleVin = normalizedVin;
        updatedFields.push('Vehicle: VIN');
        recordExtractedField(app.id, 'loan.vehicleVin', normalizedVin);
      }
    }

    const year = toFinitePositiveNumber(extracted.vehicleYear);
    if (year !== null) {
      const roundedYear = Math.round(year);
      if (
        roundedYear >= 1990 &&
        roundedYear <= 2027 &&
        app.loan.vehicleYear !== roundedYear
      ) {
        app.loan.vehicleYear = roundedYear;
        updatedFields.push('Vehicle: year');
        recordExtractedField(app.id, 'loan.vehicleYear', roundedYear);
      }
    }

    if (typeof extracted.vehicleMake === 'string' && extracted.vehicleMake.trim()) {
      const trimmedMake = extracted.vehicleMake.trim();
      if (app.loan.vehicleMake !== trimmedMake) {
        app.loan.vehicleMake = trimmedMake;
        updatedFields.push('Vehicle: make');
        recordExtractedField(app.id, 'loan.vehicleMake', trimmedMake);
      }
    }

    if (typeof extracted.vehicleModel === 'string' && extracted.vehicleModel.trim()) {
      const trimmedModel = extracted.vehicleModel.trim();
      if (app.loan.vehicleModel !== trimmedModel) {
        app.loan.vehicleModel = trimmedModel;
        updatedFields.push('Vehicle: model');
        recordExtractedField(app.id, 'loan.vehicleModel', trimmedModel);
      }
    }

    const mileage = toFinitePositiveNumber(extracted.vehicleMileage);
    if (mileage !== null) {
      const roundedMileage = Math.round(mileage);
      if (app.loan.vehicleMileage !== roundedMileage) {
        app.loan.vehicleMileage = roundedMileage;
        updatedFields.push('Vehicle: mileage');
        recordExtractedField(app.id, 'loan.vehicleMileage', roundedMileage);
      }
    }

    const price = toFinitePositiveNumber(extracted.vehiclePrice);
    if (price !== null && price > 0) {
      const roundedPrice = Math.round(price);
      if (app.loan.vehiclePrice !== roundedPrice) {
        app.loan.vehiclePrice = roundedPrice;
        updatedFields.push('Vehicle: price');
        recordExtractedField(app.id, 'loan.vehiclePrice', roundedPrice);
      }
    }

    const downPayment = toFinitePositiveNumber(extracted.downPayment);
    if (downPayment !== null) {
      const roundedDown = Math.round(downPayment);
      if (app.loan.downPayment !== roundedDown) {
        app.loan.downPayment = roundedDown;
        updatedFields.push('Auto Loan: downPayment');
        recordExtractedField(app.id, 'loan.downPayment', roundedDown);
      }
    }

    const requested = toFinitePositiveNumber(extracted.requestedAmount);
    if (requested !== null && requested > 0) {
      const roundedReq = Math.round(requested);
      if (app.loan.requestedAmount !== roundedReq) {
        app.loan.requestedAmount = roundedReq;
        updatedFields.push('Auto Loan: requestedAmount');
        recordExtractedField(app.id, 'loan.requestedAmount', roundedReq);
      }
    } else if (
      app.loan.requestedAmount === null &&
      app.loan.vehiclePrice !== null &&
      app.loan.vehiclePrice > 0
    ) {
      const derivedAmount = Math.max(
        0,
        Math.round(app.loan.vehiclePrice - (app.loan.downPayment ?? 0))
      );
      if (derivedAmount > 0) {
        app.loan.requestedAmount = derivedAmount;
        updatedFields.push('Auto Loan: requestedAmount');
        recordExtractedField(app.id, 'loan.requestedAmount', derivedAmount);
      }
    }

    const term = toFinitePositiveNumber(extracted.termMonths);
    if (term !== null) {
      const roundedTerm = Math.round(term);
      const allowedTerms = [36, 48, 60, 72, 84];
      if (allowedTerms.includes(roundedTerm) && app.loan.termMonths !== roundedTerm) {
        app.loan.termMonths = roundedTerm;
        updatedFields.push('Auto Loan: termMonths');
        recordExtractedField(app.id, 'loan.termMonths', roundedTerm);
      }
    }
  }

  return updatedFields;
}

export async function processDocumentVerification(
  app: LoanApplication,
  docType: DocumentType,
  file: { buffer: Buffer; originalname: string; mimetype: string; size: number }
): Promise<void> {
  const uploadedAt = new Date().toISOString();

  updateDocumentStatus(app.id, docType, 'scanning', 35, {
    fileName: file.originalname,
    fileSize: file.size,
    mimeType: file.mimetype,
    uploadedAt,
    verificationNote: 'Checking file integrity and reading auto loan document layout...',
  });

  updateDocumentStatus(app.id, docType, 'analyzing', 70, {
    verificationNote: 'Extracting key fields and cross-checking against your auto loan application...',
  });

  try {
    const ai = getGeminiClient();
    const docMeta = app.documents[docType];

    const lowerName = file.originalname.toLowerCase();
    const lowerMime = file.mimetype.toLowerCase();

    const isPdf = lowerMime === 'application/pdf' || lowerName.endsWith('.pdf');
    const isImage = lowerMime.startsWith('image/');
    const isWordDoc =
      lowerName.endsWith('.doc') ||
      lowerName.endsWith('.docx') ||
      lowerMime === 'application/msword' ||
      lowerMime ===
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    const isTextLike =
      lowerMime.startsWith('text/') ||
      lowerName.endsWith('.txt') ||
      lowerName.endsWith('.csv') ||
      lowerName.endsWith('.md') ||
      lowerName.endsWith('.rtf');

    if (docType === 'proof_of_income' && !(isPdf || isWordDoc || isTextLike)) {
      updateDocumentStatus(app.id, docType, 'needs_review', 100, {
        verificationNote:
          'Proof of Income must be uploaded as a TXT, DOC, DOCX, or PDF document.',
        extractedSummary: `File received: ${file.originalname} (${file.mimetype})`,
      });
      return;
    }

    const vehicleLabel =
      [app.loan.vehicleYear, app.loan.vehicleMake, app.loan.vehicleModel]
        .filter(Boolean)
        .join(' ') || 'Not yet provided';

    const docSpecificGuidance =
      docType === 'government_id'
        ? `Extract every visible field into extractedFields: fullName, dateOfBirth (YYYY-MM-DD format), address (street line), and cityStateZip (e.g. "Austin, TX 78701"). Use null only if not printed on the document.`
        : docType === 'proof_of_income'
        ? `Extract every visible field into extractedFields: fullName, address, cityStateZip, employmentStatus (one of "Full-Time", "Part-Time", "Self-Employed", "Contractor", "Retired", "Unemployed"), employerName, jobTitle, industry, yearsAtEmployer, workEmail, annualGrossIncome (numeric USD; annualize pay-period gross if explicit frequency is shown), and additionalAnnualIncome (bonus/overtime/secondary annual income in USD). Use null only if not printed on the document.`
        : docType === 'vehicle_purchase_agreement'
        ? `Extract every visible field into extractedFields: fullName, address, cityStateZip, loanPurpose (one of "New Vehicle Purchase", "Used Vehicle Purchase", "Auto Loan Refinance", "Lease Buyout"), vehicleVin (17-character VIN if shown), vehicleYear, vehicleMake, vehicleModel, vehicleMileage, vehiclePrice, downPayment, requestedAmount, and termMonths (36, 48, 60, 72, or 84). Use null only if not printed on the document.`
        : `Extract only facts explicitly visible in the document.`;

    const promptText = `You are an auto loan document verification specialist reviewing an uploaded file for document slot "${docMeta.label}" (${docType}).
Expected document description: ${docMeta.description}
Current auto loan applicant details on file:
- Name: ${app.personal.fullName || 'Not yet provided'}
- Employer: ${app.employment.employerName || 'Not yet provided'}
- Stated Annual Gross Income: ${app.income.annualGrossIncome !== null ? `$${app.income.annualGrossIncome}` : 'Not yet provided'}
- Auto Loan Type: ${app.loan.loanPurpose || 'Not yet provided'}
- Vehicle: ${vehicleLabel}
- Vehicle Price / Financed Amount: ${app.loan.vehiclePrice ?? 'N/A'} / ${app.loan.requestedAmount ?? 'N/A'}

Inspect the uploaded document carefully:
1. Determine whether it is a legible, relevant document matching "${docMeta.label}" (or if it is illegible, blank, unrelated, or clearly mismatched).
2. Extract a concise factual summary of what appears on the document (e.g., holder name, VIN/vehicle make/model, dealer/lender name, income/payoff amount, dates). Never fabricate values that are not present in the file.
3. Return status "verified" if the document is legible and plausibly serves as ${docMeta.label} without a critical mismatch, or "needs_review" if it is unrelated, unreadable, or has a clear discrepancy with the applicant's or vehicle's details.
4. Populate \`extractedFields\` with EVERY structured field explicitly visible on this document (do not skip visible fields; use null if genuinely absent). ${docSpecificGuidance}`;

    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

    if (isPdf || isImage) {
      parts.push({
        inlineData: {
          mimeType: isPdf ? 'application/pdf' : file.mimetype,
          data: file.buffer.toString('base64'),
        },
      });
      parts.push({ text: promptText });
    } else if (isWordDoc) {
      const extractedText = await extractWordDocumentText(file.buffer);
      if (!extractedText) {
        updateDocumentStatus(app.id, docType, 'needs_review', 100, {
          verificationNote:
            'No readable text could be extracted from this Word document. Please upload a non-empty DOC/DOCX, PDF, or TXT file.',
          extractedSummary: `File received: ${file.originalname} (${file.mimetype})`,
        });
        return;
      }
      parts.push({
        text: `${promptText}\n\nUploaded file name: ${file.originalname}\nExtracted document contents:\n${extractedText.slice(0, 16000)}`,
      });
    } else if (isTextLike) {
      const rawText = file.buffer.toString('utf-8');
      const textBody = rawText.trimStart().startsWith('{\\rtf')
        ? stripRtfText(rawText)
        : rawText;
      parts.push({
        text: `${promptText}\n\nUploaded file name: ${file.originalname}\nFile contents:\n${textBody.slice(0, 16000)}`,
      });
    } else {
      updateDocumentStatus(app.id, docType, 'needs_review', 100, {
        verificationNote:
          'Unsupported file format for automated review. Please upload a PDF, DOC, DOCX, TXT, PNG, JPG, or WEBP document.',
        extractedSummary: `File received: ${file.originalname} (${file.mimetype})`,
      });
      return;
    }

    const docStart = performance.now();
    const response = await generateContentWithRetry(
      ai,
      {
        contents: [{ role: 'user', parts }],
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
          responseMimeType: 'application/json',
          responseSchema: buildDocumentVerificationSchema(docType),
        },
      },
      { model: FAST_MODEL }
    );

    const docLatencyMs = Math.round(performance.now() - docStart);
    const docUsage = response.usageMetadata;
    const docPromptTokens = docUsage?.promptTokenCount ?? 0;
    const docOutputTokens =
      (docUsage?.candidatesTokenCount ?? 0) +
      (docUsage?.thoughtsTokenCount ?? 0);
    const docTotalTokens =
      docUsage?.totalTokenCount ?? docPromptTokens + docOutputTokens;

    const rawVerificationJson = (response.text ?? '{}')
      .trim()
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```$/i, '')
      .trim();

    let parsed: {
      status?: string;
      extractedSummary?: string;
      verificationNote?: string;
      extractedFields?: DocumentExtractedFields;
    } = {};
    try {
      parsed = JSON.parse(rawVerificationJson) as typeof parsed;
    } catch {
      parsed = {
        status: 'needs_review',
        extractedSummary: `Reviewed ${file.originalname}`,
        verificationNote:
          'Automated verification returned an unexpected format. Please review or re-upload the document.',
      };
    }

    const finalStatus = parsed.status === 'verified' ? 'verified' : 'needs_review';
    const verifiedAt = finalStatus === 'verified' ? new Date().toISOString() : undefined;

    const updatedApp = updateDocumentStatus(app.id, docType, finalStatus, 100, {
      verifiedAt,
      extractedSummary:
        parsed.extractedSummary || `Reviewed ${file.originalname}`,
      verificationNote:
        parsed.verificationNote ||
        (finalStatus === 'verified'
          ? 'Document verified and attached to your auto loan file.'
          : 'Please check the uploaded file and re-upload a clearer matching document.'),
    });

    let docUpdatedFields: string[] = [];
    if (updatedApp && finalStatus === 'verified') {
      docUpdatedFields = applyExtractedDocumentFields(
        updatedApp,
        docType,
        parsed.extractedFields
      );
      recalculateMetrics(updatedApp);
    }

    recordTurnEvaluation({
      applicationId: app.id,
      referenceCode: app.referenceCode,
      operation: 'document_verification',
      responseTimeMs: docLatencyMs,
      promptTokens: docPromptTokens,
      outputTokens: docOutputTokens,
      totalTokens: docTotalTokens,
      toolCallsAttempted: 0,
      toolCallsSucceeded: 0,
      toolNames: [],
      fieldsExtracted: docUpdatedFields.length,
      hallucinationDetected: false,
    });

    if (updatedApp) {
      const nextRequiredMissing = Object.values(updatedApp.documents).find(
        (d) => d.required && d.status !== 'verified'
      );

      const willAutoSubmit =
        finalStatus === 'verified' &&
        updatedApp.metrics.readyToSubmit &&
        !isSubmittedApplication(updatedApp) &&
        !updatedApp.autoSubmitSuppressed;

      const fieldsSyncSuffix =
        docUpdatedFields.length > 0
          ? ` I also updated ${docUpdatedFields.length} application form field${
              docUpdatedFields.length === 1 ? '' : 's'
            } directly from your document.`
          : '';

      const agentFollowUpText =
        finalStatus === 'verified'
          ? willAutoSubmit
            ? `Your ${docMeta.label} (${file.originalname}) is now verified.${fieldsSyncSuffix} All required documents and application details are complete—the Customer Experience Agent is automatically reviewing your file, running Vehicle & Collateral Verification, and submitting your application.`
            : updatedApp.metrics.readyToSubmit
            ? `Your ${docMeta.label} (${file.originalname}) is now verified.${fieldsSyncSuffix} Every required section and auto loan document is complete—you can review your vehicle terms and sign to submit whenever you're ready.`
            : nextRequiredMissing
            ? `Your ${docMeta.label} (${file.originalname}) has been verified.${fieldsSyncSuffix} Next, please upload your ${nextRequiredMissing.label} (${nextRequiredMissing.description.toLowerCase()}) or ask any questions.`
            : `Your ${docMeta.label} (${file.originalname}) has been verified.${fieldsSyncSuffix} Let's finish any remaining details on your auto loan application.`
          : `I reviewed ${file.originalname} for ${docMeta.label}, and it needs a quick check: ${
              parsed.verificationNote ?? 'Please upload a clearer matching document.'
            }`;

      const followUpMessage: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'assistant',
        text: agentFollowUpText,
        timestamp: new Date().toISOString(),
        ...(docUpdatedFields.length > 0 ? { updatedFields: docUpdatedFields } : {}),
        ...(willAutoSubmit
          ? {}
          : {
              actionPrompt:
                finalStatus === 'verified' && updatedApp.metrics.readyToSubmit
                  ? { type: 'ready_to_submit' }
                  : finalStatus === 'verified' && nextRequiredMissing
                  ? {
                      type: 'upload_request',
                      docType: nextRequiredMissing.docType,
                      docLabel: nextRequiredMissing.label,
                    }
                  : {
                      type: 'upload_request',
                      docType,
                      docLabel: docMeta.label,
                    },
            }),
      };

      updatedApp.messages.push(followUpMessage);
      saveApplication(updatedApp);
      emitEvent(updatedApp.id, { type: 'chat_message', message: followUpMessage });

      if (willAutoSubmit) {
        await reviewAndAutoSubmitApplication(updatedApp.id, {
          triggerSource: 'document_verification',
          emitSubmissionChatMessage: true,
        });
      }
    }
  } catch (err) {
    const parsed =
      err instanceof GeminiUpstreamError
        ? { friendlyMessage: err.message }
        : parseGeminiError(err);
    updateDocumentStatus(app.id, docType, 'needs_review', 100, {
      verificationNote: `Verification could not complete: ${parsed.friendlyMessage}`,
      extractedSummary: `Uploaded: ${file.originalname}`,
    });
  }
}

const inFlightAutoReviewApps = new Set<string>();

export async function reviewAndAutoSubmitApplication(
  appId: string,
  options: {
    triggerSource?: 'document_verification' | 'chat_update' | 'form_update';
    emitSubmissionChatMessage?: boolean;
  } = {}
): Promise<{
  application: LoanApplication;
  vehicleVerification: VehicleVerificationReport;
} | null> {
  if (inFlightAutoReviewApps.has(appId)) {
    return null;
  }

  const initialApp = getApplication(appId);
  if (
    !initialApp ||
    isSubmittedApplication(initialApp) ||
    initialApp.status === 'abandoned' ||
    initialApp.autoSubmitSuppressed
  ) {
    return null;
  }

  if (
    initialApp.loan.requestedAmount === null &&
    initialApp.loan.vehiclePrice !== null &&
    initialApp.loan.vehiclePrice > 0
  ) {
    const derivedAmount = Math.max(
      0,
      Math.round(initialApp.loan.vehiclePrice - (initialApp.loan.downPayment ?? 0))
    );
    if (derivedAmount > 0) {
      initialApp.loan.requestedAmount = derivedAmount;
    }
  }

  recalculateMetrics(initialApp);
  if (!initialApp.metrics.readyToSubmit) {
    return null;
  }

  inFlightAutoReviewApps.add(appId);
  try {
    const vehicleVerification = await runVehicleVerificationWorkflow(
      appId,
      'auto_review',
      { emitChatFollowUp: false }
    );

    const latestApp = getApplication(appId);
    if (
      !latestApp ||
      isSubmittedApplication(latestApp) ||
      latestApp.status === 'abandoned' ||
      latestApp.autoSubmitSuppressed
    ) {
      return null;
    }

    recalculateMetrics(latestApp);
    if (!latestApp.metrics.readyToSubmit) {
      return null;
    }

    const emitChat = options.emitSubmissionChatMessage !== false;
    const submitted = submitLoanApplication(
      latestApp,
      latestApp.personal.fullName || 'Verified Applicant',
      {
        appendConfirmationChatMessage: emitChat,
        autoSubmitted: true,
        reuseExistingVehicleVerification: true,
        vehicleVerificationStatusLabel: vehicleVerification.statusLabel,
      }
    );

    if (emitChat) {
      const lastMessage = submitted.messages[submitted.messages.length - 1];
      if (lastMessage && lastMessage.role === 'assistant') {
        emitEvent(submitted.id, { type: 'chat_message', message: lastMessage });
      }
    }

    return { application: submitted, vehicleVerification };
  } finally {
    inFlightAutoReviewApps.delete(appId);
  }
}

export function submitLoanApplication(
  app: LoanApplication,
  signatureName: string,
  options: {
    appendConfirmationChatMessage?: boolean;
    autoSubmitted?: boolean;
    reuseExistingVehicleVerification?: boolean;
    vehicleVerificationStatusLabel?: string;
  } = {}
): LoanApplication {
  if (isSubmittedApplication(app)) {
    return app;
  }

  app.status = 'submitted';
  delete app.autoSubmitSuppressed;
  app.signatureName = signatureName.trim() || app.personal.fullName;
  app.submittedAt = new Date().toISOString();
  app.submissionConfirmationCode = `CONF-${app.referenceCode.slice(-4)}-${Math.floor(
    100000 + Math.random() * 900000
  )}`;

  if (options.appendConfirmationChatMessage !== false) {
    const vehicleLabel =
      options.vehicleVerificationStatusLabel ||
      app.vehicleVerification?.statusLabel ||
      'Completed';
    const text = options.autoSubmitted
      ? `Customer Experience Agent reviewed your completed file, verified your vehicle & collateral (${vehicleLabel}), and automatically submitted your auto loan application (${app.referenceCode}) under confirmation code ${app.submissionConfirmationCode}.\n\nThe Underwriting & Credit Decisioning Agent workflow (Underwriting, Conditions & Compliance for Title/Insurance/Appraisal/KYC/AML, and Credit Approval) is now running automatically and streaming results live.`
      : `Your loan application (${app.referenceCode}) has been formally submitted under confirmation code ${app.submissionConfirmationCode}. The Customer Experience Agent (Vehicle & Collateral Verification) and Underwriting & Credit Decisioning Agent (Underwriting, Compliance for Title/Insurance/Appraisal/KYC/AML, and Credit Approval) are now evaluating your verified file and streaming your results live.`;

    app.messages.push({
      id: crypto.randomUUID(),
      role: 'assistant',
      text,
      timestamp: new Date().toISOString(),
    });
  }

  const updated = saveApplication(app);
  broadcastToAllClients({
    type: 'evaluation_sync',
    summary: getEvaluationSummary(),
  });

  const canReuseVehicleVerification =
    Boolean(options.reuseExistingVehicleVerification) ||
    (Boolean(updated.vehicleVerification) &&
      updated.vehicleVerification?.status !== 'in_review');

  if (canReuseVehicleVerification) {
    void runUnderwritingCreditDecisionWorkflow(app.id, 'submission', {
      emitChatFollowUp: true,
    }).catch((err) => {
      console.warn('Underwriting & Credit Decisioning workflow failed:', err);
    });
  } else {
    void runFullDecisionWorkflow(app.id, 'submission', {
      emitChatFollowUp: true,
    }).catch((err) => {
      console.warn('Submission decision workflow failed:', err);
    });
  }

  return updated;
}
