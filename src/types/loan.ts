export type ApplicationStatus =
  | 'draft'
  | 'collecting_details'
  | 'awaiting_documents'
  | 'ready_to_submit'
  | 'submitted'
  | 'abandoned';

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

export type UnderwritingStatus =
  | 'not_started'
  | 'in_review'
  | 'approved'
  | 'approved_with_conditions'
  | 'manual_review'
  | 'declined';

export type UnderwritingCheckStatus = 'pass' | 'warning' | 'fail';

export interface UnderwritingPolicyCheck {
  id: string;
  label: string;
  status: UnderwritingCheckStatus;
  observedValue: string;
  guideline: string;
  note: string;
}

export interface UnderwritingWorkflowStage {
  stage:
    | 'intake_validation'
    | 'policy_risk_check'
    | 'collateral_income_audit'
    | 'credit_decision';
  label: string;
  status: 'completed' | 'in_progress' | 'pending' | 'flagged';
  summary: string;
}

export interface UnderwritingReport {
  id: string;
  status: UnderwritingStatus;
  decisionLabel: string;
  evaluatedAt: string;
  triggeredBy: 'submission' | 'agent_tool' | 'manual_request';
  riskTier: 'Prime' | 'Near-Prime' | 'Standard' | 'High-Risk';
  recommendedApr: number | null;
  recommendedMaxAmount: number | null;
  recommendedTermMonths: number | null;
  estimatedMonthlyPayment: number | null;
  executiveSummary: string;
  strengths: string[];
  riskFlags: string[];
  stipulations: string[];
  policyChecks: UnderwritingPolicyCheck[];
  workflowStages: UnderwritingWorkflowStage[];
}

export type CreditApprovalStatus =
  | 'not_started'
  | 'in_review'
  | 'final_approved'
  | 'approved_subject_to_conditions'
  | 'deferred'
  | 'declined';

export interface CreditApprovalWorkflowStage {
  stage:
    | 'authority_verification'
    | 'underwriting_handoff'
    | 'pricing_terms_lock'
    | 'approval_issuance';
  label: string;
  status: 'completed' | 'in_progress' | 'pending' | 'flagged';
  summary: string;
}

export interface CreditApprovalReport {
  id: string;
  status: CreditApprovalStatus;
  decisionLabel: string;
  evaluatedAt: string;
  triggeredBy:
    | 'underwriting_handoff'
    | 'submission'
    | 'agent_tool'
    | 'manual_request';
  authorityLevel:
    | 'Automated Delegated Authority'
    | 'Senior Credit Officer'
    | 'Compliance Hold';
  approvedAmount: number | null;
  approvedApr: number | null;
  approvedTermMonths: number | null;
  estimatedMonthlyPayment: number | null;
  approvalExpirationDate: string;
  decisionRationale: string;
  creditConditions: string[];
  workflowStages: CreditApprovalWorkflowStage[];
}

export type ComplianceStatus =
  | 'not_started'
  | 'in_review'
  | 'cleared'
  | 'action_required'
  | 'hold';

export type ComplianceCheckId =
  | 'title'
  | 'insurance'
  | 'appraisal'
  | 'kyc'
  | 'aml';

export type ComplianceCheckStatus =
  | 'cleared'
  | 'pending'
  | 'action_required'
  | 'flagged';

export interface ComplianceCheckItem {
  id: ComplianceCheckId;
  category: string;
  status: ComplianceCheckStatus;
  evidenceObserved: string;
  detailSummary: string;
  requiredAction: string;
  orderReference?: string;
}

export interface ComplianceWorkflowStage {
  stage:
    | 'kyc_aml_screening'
    | 'title_collateral_review'
    | 'appraisal_ordering'
    | 'insurance_condition_clearance';
  label: string;
  status: 'completed' | 'in_progress' | 'pending' | 'flagged';
  summary: string;
}

export interface ComplianceReport {
  id: string;
  status: ComplianceStatus;
  statusLabel: string;
  evaluatedAt: string;
  triggeredBy:
    | 'credit_approval_handoff'
    | 'submission'
    | 'agent_tool'
    | 'manual_request';
  overallReadiness: string;
  summary: string;
  checks: ComplianceCheckItem[];
  openConditions: string[];
  workflowStages: ComplianceWorkflowStage[];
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
  underwriting?: UnderwritingReport;
  creditApproval?: CreditApprovalReport;
  compliance?: ComplianceReport;
}

export interface LoanApplicationSummary {
  id: string;
  referenceCode: string;
  status: ApplicationStatus;
  underwritingStatus?: UnderwritingStatus;
  underwritingDecisionLabel?: string;
  creditApprovalStatus?: CreditApprovalStatus;
  creditApprovalLabel?: string;
  complianceStatus?: ComplianceStatus;
  complianceLabel?: string;
  isComplete: boolean;
  createdAt: string;
  updatedAt: string;
  submittedAt?: string;
  submissionConfirmationCode?: string;
  applicantName: string;
  applicantEmail: string;
  loanPurpose: string;
  vehicleLabel: string;
  requestedAmount: number | null;
  termMonths: number | null;
  completionPercent: number;
  requiredDocsVerifiedCount: number;
  requiredDocsTotalCount: number;
  messageCount: number;
}

export interface TurnEvaluationRecord {
  id: string;
  applicationId: string;
  referenceCode: string;
  timestamp: string;
  operation:
    | 'chat_turn'
    | 'document_verification'
    | 'underwriting_review'
    | 'credit_approval'
    | 'compliance_management';
  responseTimeMs: number;
  promptTokens: number;
  outputTokens: number;
  totalTokens: number;
  toolCallsAttempted: number;
  toolCallsSucceeded: number;
  toolNames: string[];
  fieldsExtracted: number;
  hallucinationDetected: boolean;
  hallucinationReason?: string;
}

export interface EvaluationMetricsSummary {
  updatedAt: string;
  sessionCounts: {
    totalInitiated: number;
    submitted: number;
    abandoned: number;
    inProgress: number;
  };
  quality: {
    taskCompletionRatePercent: number | null;
    abandonmentRatePercent: number | null;
    averageConversationTurns: number;
    informationExtractionAccuracyPercent: number | null;
    totalFieldsExtracted: number;
    userCorrectedFields: number;
    rejectedExtractions: number;
    toolCallSuccessRatePercent: number | null;
    toolCallsSucceeded: number;
    toolCallsAttempted: number;
  };
  performance: {
    averageResponseTimeMs: number | null;
    p95ResponseTimeMs: number | null;
    totalTokens: number;
    promptTokens: number;
    outputTokens: number;
    averageTokensPerTurn: number | null;
    hallucinationRatePercent: number | null;
    hallucinationCount: number;
    evaluatedTurnsCount: number;
  };
  recentTurns: TurnEvaluationRecord[];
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
    }
  | {
      type: 'underwriting_sync';
      underwriting: UnderwritingReport;
    }
  | {
      type: 'credit_approval_sync';
      creditApproval: CreditApprovalReport;
    }
  | {
      type: 'compliance_sync';
      compliance: ComplianceReport;
    }
  | {
      type: 'evaluation_sync';
      summary: EvaluationMetricsSummary;
    };
