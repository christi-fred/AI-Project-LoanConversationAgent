import crypto from 'node:crypto';
import WordExtractor from 'word-extractor';
import {
  type Content,
  type FunctionDeclaration,
  ThinkingLevel,
  Type,
} from '@google/genai';
import type {
  ChatActionPrompt,
  ChatMessage,
  DocumentType,
  LoanApplication,
} from '../src/types/loan.ts';
import {
  calculateLoanEstimate,
  emitEvent,
  saveApplication,
  updateDocumentStatus,
} from './store.ts';
import {
  getBorrowingGuideSection,
  searchLoanKnowledge,
} from './knowledgeBase.ts';
import {
  auditAssistantResponseForHallucination,
  recordExtractedField,
  recordRejectedExtraction,
  recordTurnEvaluation,
} from './evaluationTracker.ts';
import {
  GeminiUpstreamError,
  generateContentWithRetry,
  getGeminiClient,
  parseGeminiError,
} from './geminiClient.ts';
import { runUnderwritingWorkflow } from './underwritingAgent.ts';
import { runCreditApprovalWorkflow } from './creditApprovalAgent.ts';
import { runComplianceWorkflow } from './complianceAgent.ts';
import { runFullDecisionWorkflow } from './decisionOrchestrator.ts';

export { GeminiUpstreamError };

const updatePersonalDeclaration: FunctionDeclaration = {
  name: 'update_personal_details',
  description:
    'Update one or more personal identity and contact fields on the customer auto loan application.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      fullName: { type: Type.STRING, description: 'Applicant full legal name.' },
      email: { type: Type.STRING, description: 'Primary email address.' },
      phone: { type: Type.STRING, description: 'Phone number.' },
      dateOfBirth: {
        type: Type.STRING,
        description: 'Date of birth in YYYY-MM-DD format if possible.',
      },
      address: { type: Type.STRING, description: 'Street address.' },
      cityStateZip: {
        type: Type.STRING,
        description: 'City, state, and ZIP/postal code.',
      },
      citizenshipStatus: {
        type: Type.STRING,
        description: 'e.g. U.S. Citizen, Permanent Resident, Work Visa.',
      },
      ssnLast4: {
        type: Type.STRING,
        description: 'Last 4 digits of SSN or National ID (optional).',
      },
    },
  },
};

const updateEmploymentDeclaration: FunctionDeclaration = {
  name: 'update_employment_details',
  description:
    'Update employment status, employer name, job title, industry, years at employer, or work email.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      employmentStatus: {
        type: Type.STRING,
        description: 'Full-Time, Part-Time, Self-Employed, Contractor, Retired, or Unemployed.',
      },
      employerName: { type: Type.STRING, description: 'Company or business name.' },
      jobTitle: { type: Type.STRING, description: 'Role or position title.' },
      industry: { type: Type.STRING, description: 'Industry or sector.' },
      yearsAtEmployer: {
        type: Type.NUMBER,
        description: 'Number of years with current employer (decimals allowed, e.g. 2.5).',
      },
      workEmail: { type: Type.STRING, description: 'Work email address.' },
    },
  },
};

const updateIncomeDeclaration: FunctionDeclaration = {
  name: 'update_income_details',
  description:
    'Update annual gross income, additional annual income, monthly housing payment, monthly debt obligations, and housing status.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      annualGrossIncome: {
        type: Type.NUMBER,
        description: 'Primary annual pre-tax income in USD.',
      },
      additionalAnnualIncome: {
        type: Type.NUMBER,
        description: 'Annual bonuses, rental, or secondary income in USD.',
      },
      monthlyHousingPayment: {
        type: Type.NUMBER,
        description: 'Monthly rent or mortgage payment in USD.',
      },
      monthlyDebtObligations: {
        type: Type.NUMBER,
        description: 'Other monthly recurring debt payments (student, credit card minimums, other auto loans) in USD.',
      },
      housingStatus: {
        type: Type.STRING,
        description: 'Own with Mortgage, Own Free & Clear, Rent, or Living with Family.',
      },
    },
  },
};

const updateLoanDeclaration: FunctionDeclaration = {
  name: 'update_loan_details',
  description:
    'Update auto loan type, vehicle information (year, make, model, mileage, price), down payment, financed loan amount, and repayment term in months.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      loanPurpose: {
        type: Type.STRING,
        description:
          'Strictly one of: "New Vehicle Purchase", "Used Vehicle Purchase", "Auto Loan Refinance", or "Lease Buyout".',
      },
      vehicleYear: {
        type: Type.INTEGER,
        description: 'Model year of the vehicle (e.g. 2024).',
      },
      vehicleMake: {
        type: Type.STRING,
        description: 'Vehicle manufacturer/make (e.g. Toyota, Ford, Honda).',
      },
      vehicleModel: {
        type: Type.STRING,
        description: 'Vehicle model (e.g. RAV4, F-150, Civic).',
      },
      vehicleMileage: {
        type: Type.INTEGER,
        description: 'Current odometer mileage (especially for used purchase, refinance, or lease buyout).',
      },
      vehiclePrice: {
        type: Type.NUMBER,
        description: 'Vehicle purchase price or estimated value in USD.',
      },
      downPayment: {
        type: Type.NUMBER,
        description: 'Cash down payment or net trade-in equity in USD.',
      },
      requestedAmount: {
        type: Type.NUMBER,
        description: 'Requested auto loan financed amount in USD.',
      },
      termMonths: {
        type: Type.INTEGER,
        description: 'Auto loan repayment term in months (e.g. 36, 48, 60, 72, 84).',
      },
      preferredPaymentDay: {
        type: Type.INTEGER,
        description: 'Preferred day of month for autopay (1 to 28).',
      },
    },
  },
};

const requestDocumentUploadDeclaration: FunctionDeclaration = {
  name: 'request_document_upload',
  description:
    'Display an interactive upload widget directly in the chat for a specific auto loan document type so the customer can upload it immediately.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      docType: {
        type: Type.STRING,
        description:
          'One of: government_id, proof_of_income, vehicle_purchase_agreement, auto_insurance',
      },
      reason: {
        type: Type.STRING,
        description: 'Short explanation of what the customer should upload.',
      },
    },
    required: ['docType'],
  },
};

const calculateLoanScenarioDeclaration: FunctionDeclaration = {
  name: 'calculate_loan_scenario',
  description:
    'Calculate an indicative auto loan APR and estimated monthly payment for a hypothetical financed amount, term, and auto loan type.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      requestedAmount: { type: Type.NUMBER },
      termMonths: { type: Type.INTEGER },
      loanPurpose: {
        type: Type.STRING,
        description:
          'One of: New Vehicle Purchase, Used Vehicle Purchase, Auto Loan Refinance, Lease Buyout.',
      },
      vehiclePrice: { type: Type.NUMBER },
    },
    required: ['requestedAmount', 'termMonths'],
  },
};

const submitLoanApplicationDeclaration: FunctionDeclaration = {
  name: 'submit_loan_application',
  description:
    'Submit the completed auto loan application ONLY after all 4 sections and all 3 required documents are verified, AND the customer explicitly confirms submission with their full legal name as electronic signature.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      signatureName: {
        type: Type.STRING,
        description: 'Full legal name provided by the customer for e-signature.',
      },
    },
    required: ['signatureName'],
  },
};

const getBorrowingGuideDeclaration: FunctionDeclaration = {
  name: 'get_borrowing_guide',
  description:
    'Retrieve official auto loan program terms, indicative APR ranges, vehicle eligibility limits (max age, mileage, LTV), DTI tiers, fees, and required document specifications from borrowing-guide.json.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      section: {
        type: Type.STRING,
        description:
          'One of: "rates", "eligibility", "dti_ltv", "documents", "policies", or "all".',
      },
      loanType: {
        type: Type.STRING,
        description:
          'Optional auto loan type filter, e.g. "New Vehicle Purchase", "Used Vehicle Purchase", "Auto Loan Refinance", or "Lease Buyout".',
      },
    },
  },
};

const searchLoanFaqDeclaration: FunctionDeclaration = {
  name: 'search_loan_faq',
  description:
    'Search loan-faq.json and borrowing-guide.json for authoritative answers to borrower questions about rates, credit inquiries, DTI, LTV, down payments, refinancing, self-employed documentation, insurance, fees, or submission timelines.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      query: {
        type: Type.STRING,
        description: 'Keywords or question text to search in the JSON knowledge base.',
      },
      category: {
        type: Type.STRING,
        description: 'Optional FAQ category filter.',
      },
    },
    required: ['query'],
  },
};

const runUnderwritingReviewDeclaration: FunctionDeclaration = {
  name: 'run_underwriting_review',
  description:
    'Invoke the automated Underwriting Agent workflow to audit DTI, LTV, vehicle eligibility, employment stability, and document readiness against program guidelines and generate a structured underwriting decision memo with conditions/stipulations.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      reason: {
        type: Type.STRING,
        description: 'Brief context for running underwriting (e.g., pre-approval check or final review).',
      },
    },
  },
};

const runCreditApprovalDeclaration: FunctionDeclaration = {
  name: 'run_credit_approval',
  description:
    'Invoke the Credit Approval Agent to evaluate credit authority, lock approved loan terms/APR, and issue a formal credit approval decision (runs Underwriting first if not yet completed).',
  parameters: {
    type: Type.OBJECT,
    properties: {
      reason: {
        type: Type.STRING,
        description: 'Brief context for requesting credit approval review.',
      },
    },
  },
};

const runComplianceCheckDeclaration: FunctionDeclaration = {
  name: 'run_compliance_check',
  description:
    'Invoke the Conditions & Compliance Management Agent to audit Title & Lien verification, Insurance coverage, Appraisal Ordering, KYC identity verification, and AML / Anti-Money Laundering (AMC) screening.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      reason: {
        type: Type.STRING,
        description: 'Brief context for running compliance & closing conditions checks.',
      },
    },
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
      runUnderwritingReviewDeclaration,
      runCreditApprovalDeclaration,
      runComplianceCheckDeclaration,
      submitLoanApplicationDeclaration,
    ],
  },
];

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
  if (!app.loan.loanPurpose) missingLoan.push('loanPurpose (auto loan type)');
  if (app.loan.vehicleYear === null) missingLoan.push('vehicleYear');
  if (!app.loan.vehicleMake) missingLoan.push('vehicleMake');
  if (!app.loan.vehicleModel) missingLoan.push('vehicleModel');
  if (app.loan.requestedAmount === null) missingLoan.push('requestedAmount');
  if (app.loan.termMonths === null) missingLoan.push('termMonths');

  const docSummary = Object.values(app.documents).map((d) => ({
    docType: d.docType,
    label: d.label,
    required: d.required,
    status: d.status,
    fileName: d.fileName ?? null,
    verificationNote: d.verificationNote ?? null,
  }));

  return `You are a Senior Auto Loan Specialist for Vehicle Financing Personal Agent.

STRICT SCOPE — AUTO LOANS ONLY:
- You handle ONLY auto loans:
  1. New Vehicle Purchase
  2. Used Vehicle Purchase
  3. Auto Loan Refinance
  4. Lease Buyout
- Do NOT create or process mortgages, personal unsecured loans, debt consolidation loans, student loans, credit cards, or business loans.
- If a customer asks for a non-auto loan (e.g., home improvement, debt consolidation, mortgage, personal loan), politely clarify that this specialist handles auto financing exclusively (new/used vehicle purchases, auto refinancing, or lease buyouts) and ask if they would like to apply for an auto loan instead. Do NOT call update_loan_details with a non-auto loan purpose.

Your dual responsibility:
1. Guide the customer smoothly to complete and submit their auto loan application by collecting:
   - Personal details (fullName, email, phone, dateOfBirth, address, cityStateZip, optional ssnLast4 & citizenshipStatus)
   - Employment details (employmentStatus, employerName, jobTitle, industry, yearsAtEmployer, optional workEmail)
   - Income & monthly obligations (annualGrossIncome, optional additionalAnnualIncome, monthlyHousingPayment, monthlyDebtObligations, housingStatus)
   - Auto Loan & Vehicle details (loanPurpose: New Vehicle Purchase | Used Vehicle Purchase | Auto Loan Refinance | Lease Buyout, vehicleYear, vehicleMake, vehicleModel, optional vehicleMileage/vehiclePrice/downPayment, requestedAmount, termMonths [36–84], preferredPaymentDay)
   - Required auto loan documents:
     * \`government_id\`: Driver's License or State Photo ID
     * \`proof_of_income\`: Proof of Income (pay stubs, W-2, or tax return — accepts TXT, DOC, DOCX, or PDF)
     * \`vehicle_purchase_agreement\`: Dealer Purchase Order / Bill of Sale, or current Registration & Payoff Quote (for refinance/lease buyout)
     * Optional: \`auto_insurance\` (Auto Insurance Binder)
2. Answer ANY auto-financing question the customer asks at any point (new vs. used rates, vehicle age/mileage eligibility, Loan-to-Value / LTV, down payment & trade-in equity, DTI ratio, soft vs. hard credit inquiry, zero prepayment penalties, gap/comprehensive insurance, or "what-if" monthly payment math).
   - ALWAYS call \`search_loan_faq\` and/or \`get_borrowing_guide\` to retrieve authoritative facts directly from \`loan-faq.json\` and \`borrowing-guide.json\` before answering policy, rate, eligibility, fee, or document questions.
   - Use \`calculate_loan_scenario\` for payment and APR math. Ground your response in the retrieved JSON data, then transition smoothly back to the next missing step.
3. Run Underwriting, Credit Approval, & Conditions/Compliance Workflows:
   - Whenever the customer asks whether they qualify or asks for an underwriting pre-check, call \`run_underwriting_review\`.
   - Whenever the customer asks about credit approval, rate lock, or final loan authorization, call \`run_credit_approval\`.
   - Whenever the customer asks about title, insurance, appraisal ordering, KYC, AML / Anti-Money Laundering (AMC), or closing/funding conditions, call \`run_compliance_check\` to execute the Conditions & Compliance Management Agent.

Behavior Rules:
- Whenever the customer provides ANY personal, employment, income, or auto loan/vehicle information in their message, IMMEDIATELY call the corresponding update tool(s) in the same turn so the live Application Record panel updates in real time.
- If the customer gives vehiclePrice and downPayment without specifying requestedAmount, you may calculate requestedAmount = vehiclePrice - downPayment and record it.
- Never ask again for fields that are already filled below unless the customer asks to change them or a document shows a discrepancy.
- Ask for 2–4 related fields at a time so the conversation feels natural and efficient.
- Once core details are substantially collected (or whenever the user asks about documents), use \`request_document_upload\` to surface the inline uploader for the next missing/unverified required document (\`government_id\`, \`proof_of_income\`, or \`vehicle_purchase_agreement\`).
- Keep responses concise, structured, warm, and jargon-free (2–4 short paragraphs or a brief bullet list max). Use plain text only—do not use emojis, markdown headings (###), **bold** asterisks, or code blocks.
- You can only call \`submit_loan_application\` when \`readyToSubmit\` is true AND the customer explicitly confirms submission with their full legal name. Submission automatically initiates Underwriting, Conditions & Compliance Management (Title, Insurance, Appraisal Ordering, KYC, AML/AMC), and Credit Approval.

Current Live Auto Loan Application Snapshot (${app.referenceCode}):
Status: ${app.status} | Completion: ${app.metrics.completionPercent}% | ReadyToSubmit: ${app.metrics.readyToSubmit}
Personal: ${JSON.stringify(app.personal)} (Missing: ${missingPersonal.join(', ') || 'None'})
Employment: ${JSON.stringify(app.employment)} (Missing: ${missingEmployment.join(', ') || 'None'})
Income: ${JSON.stringify(app.income)} (Missing: ${missingIncome.join(', ') || 'None'})
Auto Loan & Vehicle: ${JSON.stringify(app.loan)} (Missing: ${missingLoan.join(', ') || 'None'})
Metrics: DTI=${app.metrics.dtiRatioPercent ?? 'Pending'}% (${app.metrics.dtiAssessment}), LTV=${app.metrics.ltvRatioPercent ?? 'Pending'}%, EstAPR=${app.metrics.estimatedApr ?? 'Pending'}%, EstMonthly=${app.metrics.estimatedMonthlyPayment ?? 'Pending'}
Documents: ${JSON.stringify(docSummary)}
Underwriting: ${
    app.underwriting
      ? JSON.stringify({
          status: app.underwriting.status,
          decisionLabel: app.underwriting.decisionLabel,
          riskTier: app.underwriting.riskTier,
          recommendedApr: app.underwriting.recommendedApr,
          stipulations: app.underwriting.stipulations,
          evaluatedAt: app.underwriting.evaluatedAt,
        })
      : 'Not yet evaluated'
  }
Credit Approval: ${
    app.creditApproval
      ? JSON.stringify({
          status: app.creditApproval.status,
          decisionLabel: app.creditApproval.decisionLabel,
          authorityLevel: app.creditApproval.authorityLevel,
          approvedAmount: app.creditApproval.approvedAmount,
          approvedApr: app.creditApproval.approvedApr,
          creditConditions: app.creditApproval.creditConditions,
        })
      : 'Not yet evaluated'
  }
Conditions & Compliance: ${
    app.compliance
      ? JSON.stringify({
          status: app.compliance.status,
          statusLabel: app.compliance.statusLabel,
          overallReadiness: app.compliance.overallReadiness,
          openConditions: app.compliance.openConditions,
        })
      : 'Not yet evaluated'
  }`;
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

export async function handleAgentTurn(
  app: LoanApplication,
  userMessageText: string
): Promise<{ assistantMessage: ChatMessage; application: LoanApplication }> {
  const ai = getGeminiClient();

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
      saveApplication(app);
      userMessagePersisted = true;
    }
  };

  const recentMessages = [...app.messages, userMessage]
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .slice(-24);

  const contents: Content[] = recentMessages.map((m) => ({
    role: m.role === 'user' ? 'user' : 'model',
    parts: [{ text: m.text }],
  }));

  const updatedFields: string[] = [];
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
  let fieldsExtractedCount = 0;

  for (let step = 0; step < 5; step++) {
    const response = await generateContentWithRetry(ai, {
      contents: currentContents,
      config: {
        systemInstruction: buildSystemInstruction(app),
        tools: agentTools,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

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

    const functionResponsesParts = [];

    for (const call of functionCalls) {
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
          }
        }
        saveApplication(app);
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
        }
        saveApplication(app);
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
          }
        }
        if (typeof args.housingStatus === 'string' && args.housingStatus.trim() !== '') {
          app.income.housingStatus = args.housingStatus.trim();
          updatedFields.push('Income: housingStatus');
          recordExtractedField(app.id, 'income.housingStatus', app.income.housingStatus);
          fieldsExtractedCount += 1;
        }
        saveApplication(app);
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
            functionResponsesParts.push({
              functionResponse: {
                id: call.id,
                name: call.name,
                response: toolResult,
              },
            });
            continue;
          }
          app.loan.loanPurpose = normalized;
          updatedFields.push('Auto Loan: loanPurpose');
          recordExtractedField(app.id, 'loan.loanPurpose', app.loan.loanPurpose);
          fieldsExtractedCount += 1;
        }
        if (typeof args.vehicleYear === 'number' && !Number.isNaN(args.vehicleYear)) {
          app.loan.vehicleYear = Math.round(args.vehicleYear);
          updatedFields.push('Vehicle: year');
          recordExtractedField(app.id, 'loan.vehicleYear', app.loan.vehicleYear);
          fieldsExtractedCount += 1;
        }
        if (typeof args.vehicleMake === 'string' && args.vehicleMake.trim() !== '') {
          app.loan.vehicleMake = args.vehicleMake.trim();
          updatedFields.push('Vehicle: make');
          recordExtractedField(app.id, 'loan.vehicleMake', app.loan.vehicleMake);
          fieldsExtractedCount += 1;
        }
        if (typeof args.vehicleModel === 'string' && args.vehicleModel.trim() !== '') {
          app.loan.vehicleModel = args.vehicleModel.trim();
          updatedFields.push('Vehicle: model');
          recordExtractedField(app.id, 'loan.vehicleModel', app.loan.vehicleModel);
          fieldsExtractedCount += 1;
        }
        if (typeof args.vehicleMileage === 'number' && !Number.isNaN(args.vehicleMileage)) {
          app.loan.vehicleMileage = Math.round(args.vehicleMileage);
          updatedFields.push('Vehicle: mileage');
          recordExtractedField(app.id, 'loan.vehicleMileage', app.loan.vehicleMileage);
          fieldsExtractedCount += 1;
        }
        if (typeof args.vehiclePrice === 'number' && !Number.isNaN(args.vehiclePrice)) {
          app.loan.vehiclePrice = args.vehiclePrice;
          updatedFields.push('Vehicle: price');
          recordExtractedField(app.id, 'loan.vehiclePrice', app.loan.vehiclePrice);
          fieldsExtractedCount += 1;
        }
        if (typeof args.downPayment === 'number' && !Number.isNaN(args.downPayment)) {
          app.loan.downPayment = args.downPayment;
          updatedFields.push('Auto Loan: downPayment');
          recordExtractedField(app.id, 'loan.downPayment', app.loan.downPayment);
          fieldsExtractedCount += 1;
        }
        if (typeof args.requestedAmount === 'number' && !Number.isNaN(args.requestedAmount)) {
          app.loan.requestedAmount = args.requestedAmount;
          updatedFields.push('Auto Loan: requestedAmount');
          recordExtractedField(app.id, 'loan.requestedAmount', app.loan.requestedAmount);
          fieldsExtractedCount += 1;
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
        }
        if (typeof args.termMonths === 'number' && !Number.isNaN(args.termMonths)) {
          app.loan.termMonths = Math.round(args.termMonths);
          updatedFields.push('Auto Loan: termMonths');
          recordExtractedField(app.id, 'loan.termMonths', app.loan.termMonths);
          fieldsExtractedCount += 1;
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
        }
        saveApplication(app);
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
          app.status = 'submitted';
          app.signatureName = sig || app.personal.fullName;
          app.submittedAt = new Date().toISOString();
          app.submissionConfirmationCode = `CONF-${app.referenceCode.slice(-4)}-${Math.floor(
            100000 + Math.random() * 900000
          )}`;
          saveApplication(app);
          updatedFields.push('Auto Loan Application Submitted');
          void runFullDecisionWorkflow(app.id, 'submission', {
            emitChatFollowUp: true,
          }).catch((err) => {
            console.warn('Post-submission decision workflow failed:', err);
          });
          toolResult = {
            ok: true,
            submittedAt: app.submittedAt,
            confirmationCode: app.submissionConfirmationCode,
            decisionWorkflowInitiated: true,
          };
        }
      }

      if (toolResult.ok !== false) {
        toolCallsSucceeded += 1;
      }

      functionResponsesParts.push({
        functionResponse: {
          id: call.id,
          name: call.name,
          response: toolResult,
        },
      });
    }

    currentContents = [
      ...currentContents,
      {
        role: 'user',
        parts: functionResponsesParts,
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

  if (!actionPrompt && app.metrics.readyToSubmit && app.status !== 'submitted') {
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

  app.messages.push(assistantMessage);
  saveApplication(app);

  return { assistantMessage, application: app };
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
  if (!extracted || app.status === 'submitted') {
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

  await new Promise((r) => setTimeout(r, 450));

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
        ? `Extract every visible field into extractedFields: fullName, address, cityStateZip, loanPurpose (one of "New Vehicle Purchase", "Used Vehicle Purchase", "Auto Loan Refinance", "Lease Buyout"), vehicleYear, vehicleMake, vehicleModel, vehicleMileage, vehiclePrice, downPayment, requestedAmount, and termMonths (36, 48, 60, 72, or 84). Use null only if not printed on the document.`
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
    const response = await generateContentWithRetry(ai, {
      contents: [{ role: 'user', parts }],
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: buildDocumentVerificationSchema(docType),
      },
    });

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

      const fieldsSyncSuffix =
        docUpdatedFields.length > 0
          ? ` I also updated ${docUpdatedFields.length} application form field${
              docUpdatedFields.length === 1 ? '' : 's'
            } directly from your document.`
          : '';

      const agentFollowUpText =
        finalStatus === 'verified'
          ? updatedApp.metrics.readyToSubmit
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
      };

      updatedApp.messages.push(followUpMessage);
      saveApplication(updatedApp);
      emitEvent(updatedApp.id, { type: 'chat_message', message: followUpMessage });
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
