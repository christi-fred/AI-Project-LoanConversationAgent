import crypto from 'node:crypto';
import {
  type Content,
  type FunctionDeclaration,
  GoogleGenAI,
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

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Please add your API key in Settings > Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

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
     * \`proof_of_income\`: Proof of Income (pay stubs, W-2, or tax return)
     * \`vehicle_purchase_agreement\`: Dealer Purchase Order / Bill of Sale, or current Registration & Payoff Quote (for refinance/lease buyout)
     * Optional: \`auto_insurance\` (Auto Insurance Binder)
2. Answer ANY auto-financing question the customer asks at any point (new vs. used rates, vehicle age/mileage eligibility, Loan-to-Value / LTV, down payment & trade-in equity, DTI ratio, soft vs. hard credit inquiry, zero prepayment penalties, gap/comprehensive insurance, or "what-if" monthly payment math).
   - ALWAYS call \`search_loan_faq\` and/or \`get_borrowing_guide\` to retrieve authoritative facts directly from \`loan-faq.json\` and \`borrowing-guide.json\` before answering policy, rate, eligibility, fee, or document questions.
   - Use \`calculate_loan_scenario\` for payment and APR math. Ground your response in the retrieved JSON data, then transition smoothly back to the next missing step.

Behavior Rules:
- Whenever the customer provides ANY personal, employment, income, or auto loan/vehicle information in their message, IMMEDIATELY call the corresponding update tool(s) in the same turn so the live Application Record panel updates in real time.
- If the customer gives vehiclePrice and downPayment without specifying requestedAmount, you may calculate requestedAmount = vehiclePrice - downPayment and record it.
- Never ask again for fields that are already filled below unless the customer asks to change them or a document shows a discrepancy.
- Ask for 2–4 related fields at a time so the conversation feels natural and efficient.
- Once core details are substantially collected (or whenever the user asks about documents), use \`request_document_upload\` to surface the inline uploader for the next missing/unverified required document (\`government_id\`, \`proof_of_income\`, or \`vehicle_purchase_agreement\`).
- Keep responses concise, structured, warm, and jargon-free (2–4 short paragraphs or a brief bullet list max). Do not use emojis or markdown code blocks for normal prose.
- You can only call \`submit_loan_application\` when \`readyToSubmit\` is true AND the customer explicitly confirms submission with their full legal name.

Current Live Auto Loan Application Snapshot (${app.referenceCode}):
Status: ${app.status} | Completion: ${app.metrics.completionPercent}% | ReadyToSubmit: ${app.metrics.readyToSubmit}
Personal: ${JSON.stringify(app.personal)} (Missing: ${missingPersonal.join(', ') || 'None'})
Employment: ${JSON.stringify(app.employment)} (Missing: ${missingEmployment.join(', ') || 'None'})
Income: ${JSON.stringify(app.income)} (Missing: ${missingIncome.join(', ') || 'None'})
Auto Loan & Vehicle: ${JSON.stringify(app.loan)} (Missing: ${missingLoan.join(', ') || 'None'})
Metrics: DTI=${app.metrics.dtiRatioPercent ?? 'Pending'}% (${app.metrics.dtiAssessment}), LTV=${app.metrics.ltvRatioPercent ?? 'Pending'}%, EstAPR=${app.metrics.estimatedApr ?? 'Pending'}%, EstMonthly=${app.metrics.estimatedMonthlyPayment ?? 'Pending'}
Documents: ${JSON.stringify(docSummary)}`;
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
  const now = new Date().toISOString();
  const userMessage: ChatMessage = {
    id: crypto.randomUUID(),
    role: 'user',
    text: userMessageText,
    timestamp: now,
  };
  app.messages.push(userMessage);
  saveApplication(app);

  const ai = getGeminiClient();

  const recentMessages = app.messages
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

  for (let step = 0; step < 5; step++) {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: currentContents,
      config: {
        systemInstruction: buildSystemInstruction(app),
        tools: agentTools,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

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
          }
        }
        if (typeof args.yearsAtEmployer === 'number' && !Number.isNaN(args.yearsAtEmployer)) {
          app.employment.yearsAtEmployer = args.yearsAtEmployer;
          updatedFields.push('Employment: yearsAtEmployer');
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
          }
        }
        if (typeof args.housingStatus === 'string' && args.housingStatus.trim() !== '') {
          app.income.housingStatus = args.housingStatus.trim();
          updatedFields.push('Income: housingStatus');
        }
        saveApplication(app);
        toolResult = { ok: true, income: app.income, metrics: app.metrics };
      } else if (call.name === 'update_loan_details') {
        if (typeof args.loanPurpose === 'string' && args.loanPurpose.trim() !== '') {
          const normalized = normalizeAutoPurpose(args.loanPurpose);
          if (!normalized) {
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
        }
        if (typeof args.vehicleYear === 'number' && !Number.isNaN(args.vehicleYear)) {
          app.loan.vehicleYear = Math.round(args.vehicleYear);
          updatedFields.push('Vehicle: year');
        }
        if (typeof args.vehicleMake === 'string' && args.vehicleMake.trim() !== '') {
          app.loan.vehicleMake = args.vehicleMake.trim();
          updatedFields.push('Vehicle: make');
        }
        if (typeof args.vehicleModel === 'string' && args.vehicleModel.trim() !== '') {
          app.loan.vehicleModel = args.vehicleModel.trim();
          updatedFields.push('Vehicle: model');
        }
        if (typeof args.vehicleMileage === 'number' && !Number.isNaN(args.vehicleMileage)) {
          app.loan.vehicleMileage = Math.round(args.vehicleMileage);
          updatedFields.push('Vehicle: mileage');
        }
        if (typeof args.vehiclePrice === 'number' && !Number.isNaN(args.vehiclePrice)) {
          app.loan.vehiclePrice = args.vehiclePrice;
          updatedFields.push('Vehicle: price');
        }
        if (typeof args.downPayment === 'number' && !Number.isNaN(args.downPayment)) {
          app.loan.downPayment = args.downPayment;
          updatedFields.push('Auto Loan: downPayment');
        }
        if (typeof args.requestedAmount === 'number' && !Number.isNaN(args.requestedAmount)) {
          app.loan.requestedAmount = args.requestedAmount;
          updatedFields.push('Auto Loan: requestedAmount');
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
        }
        if (typeof args.termMonths === 'number' && !Number.isNaN(args.termMonths)) {
          app.loan.termMonths = Math.round(args.termMonths);
          updatedFields.push('Auto Loan: termMonths');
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
          toolResult = {
            ok: true,
            submittedAt: app.submittedAt,
            confirmationCode: app.submissionConfirmationCode,
          };
        }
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

    const isSupportedInline =
      file.mimetype.startsWith('image/') || file.mimetype === 'application/pdf';
    const isTextLike =
      file.mimetype.startsWith('text/') ||
      file.originalname.toLowerCase().endsWith('.txt') ||
      file.originalname.toLowerCase().endsWith('.csv') ||
      file.originalname.toLowerCase().endsWith('.md');

    const vehicleLabel =
      [app.loan.vehicleYear, app.loan.vehicleMake, app.loan.vehicleModel]
        .filter(Boolean)
        .join(' ') || 'Not yet provided';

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
3. Return status "verified" if the document is legible and plausibly serves as ${docMeta.label} without a critical mismatch, or "needs_review" if it is unrelated, unreadable, or has a clear discrepancy with the applicant's or vehicle's details.`;

    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

    if (isSupportedInline) {
      parts.push({
        inlineData: {
          mimeType: file.mimetype,
          data: file.buffer.toString('base64'),
        },
      });
      parts.push({ text: promptText });
    } else if (isTextLike) {
      const textBody = file.buffer.toString('utf-8').slice(0, 12000);
      parts.push({
        text: `${promptText}\n\nUploaded file name: ${file.originalname}\nFile contents:\n${textBody}`,
      });
    } else {
      updateDocumentStatus(app.id, docType, 'needs_review', 100, {
        verificationNote:
          'Unsupported file format for automated review. Please upload a PDF, PNG, JPG, WEBP, or TXT document.',
        extractedSummary: `File received: ${file.originalname} (${file.mimetype})`,
      });
      return;
    }

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: [{ role: 'user', parts }],
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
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
          },
          required: ['status', 'extractedSummary', 'verificationNote'],
        },
      },
    });

    const parsed = JSON.parse((response.text ?? '{}').trim()) as {
      status?: string;
      extractedSummary?: string;
      verificationNote?: string;
    };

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

    if (updatedApp) {
      const nextRequiredMissing = Object.values(updatedApp.documents).find(
        (d) => d.required && d.status !== 'verified'
      );

      const agentFollowUpText =
        finalStatus === 'verified'
          ? updatedApp.metrics.readyToSubmit
            ? `Your ${docMeta.label} (${file.originalname}) is now verified. Every required section and auto loan document is complete—you can review your vehicle terms and sign to submit whenever you're ready.`
            : nextRequiredMissing
            ? `Your ${docMeta.label} (${file.originalname}) has been verified. Next, please upload your ${nextRequiredMissing.label} (${nextRequiredMissing.description.toLowerCase()}) or ask any questions.`
            : `Your ${docMeta.label} (${file.originalname}) has been verified. Let's finish any remaining details on your auto loan application.`
          : `I reviewed ${file.originalname} for ${docMeta.label}, and it needs a quick check: ${
              parsed.verificationNote ?? 'Please upload a clearer matching document.'
            }`;

      const followUpMessage: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'assistant',
        text: agentFollowUpText,
        timestamp: new Date().toISOString(),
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
    const message =
      err instanceof Error ? err.message : 'Automated document verification failed.';
    updateDocumentStatus(app.id, docType, 'needs_review', 100, {
      verificationNote: `Verification could not complete: ${message}`,
      extractedSummary: `Uploaded: ${file.originalname}`,
    });
  }
}
