export type ApplicationStatus =
  | 'draft'
  | 'collecting_details'
  | 'awaiting_documents'
  | 'ready_to_submit'
  | 'submitted';

export type DocumentType =
  | 'government_id'
  | 'proof_of_income'
  | 'vehicle_purchase_agreement'
  | 'auto_insurance';

export type DocumentStatus =
  | 'not_uploaded'
  | 'uploading'
  | 'scanning'
  | 'analyzing'
  | 'verified'
  | 'needs_review';

export interface PersonalDetails {
  fullName: string;
  email: string;
  phone: string;
  dateOfBirth: string;
  address: string;
  cityStateZip: string;
  citizenshipStatus: string;
  ssnLast4: string;
}

export interface EmploymentDetails {
  employmentStatus: string;
  employerName: string;
  jobTitle: string;
  industry: string;
  yearsAtEmployer: number | null;
  workEmail: string;
}

export interface IncomeDetails {
  annualGrossIncome: number | null;
  additionalAnnualIncome: number | null;
  monthlyHousingPayment: number | null;
  monthlyDebtObligations: number | null;
  housingStatus: string;
}

export interface LoanDetails {
  loanPurpose: string;
  vehicleYear: number | null;
  vehicleMake: string;
  vehicleModel: string;
  vehicleMileage: number | null;
  vehiclePrice: number | null;
  downPayment: number | null;
  requestedAmount: number | null;
  termMonths: number | null;
  preferredPaymentDay: number | null;
}

export interface LoanDocument {
  id: string;
  docType: DocumentType;
  label: string;
  description: string;
  required: boolean;
  status: DocumentStatus;
  fileName?: string;
  fileSize?: number;
  mimeType?: string;
  uploadedAt?: string;
  verifiedAt?: string;
  extractedSummary?: string;
  verificationNote?: string;
  progressPercent: number;
}

export interface ChatActionPrompt {
  type: 'upload_request' | 'quick_replies' | 'ready_to_submit';
  docType?: DocumentType;
  docLabel?: string;
  suggestions?: string[];
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system_event';
  text: string;
  timestamp: string;
  updatedFields?: string[];
  actionPrompt?: ChatActionPrompt;
}

export interface CalculatedMetrics {
  completionPercent: number;
  personalComplete: boolean;
  employmentComplete: boolean;
  incomeComplete: boolean;
  loanComplete: boolean;
  requiredDocsVerifiedCount: number;
  requiredDocsTotalCount: number;
  estimatedApr: number | null;
  estimatedMonthlyPayment: number | null;
  dtiRatioPercent: number | null;
  dtiAssessment: 'Favorable' | 'Moderate' | 'Elevated' | 'Pending';
  ltvRatioPercent: number | null;
  readyToSubmit: boolean;
}

export interface LoanApplication {
  id: string;
  referenceCode: string;
  status: ApplicationStatus;
  createdAt: string;
  updatedAt: string;
  submittedAt?: string;
  submissionConfirmationCode?: string;
  signatureName?: string;
  personal: PersonalDetails;
  employment: EmploymentDetails;
  income: IncomeDetails;
  loan: LoanDetails;
  documents: Record<DocumentType, LoanDocument>;
  messages: ChatMessage[];
  metrics: CalculatedMetrics;
}

export type StreamEvent =
  | {
      type: 'application_sync';
      application: LoanApplication;
    }
  | {
      type: 'document_progress';
      docType: DocumentType;
      status: DocumentStatus;
      progressPercent: number;
      verificationNote?: string;
      extractedSummary?: string;
      fileName?: string;
    }
  | {
      type: 'chat_message';
      message: ChatMessage;
    };
