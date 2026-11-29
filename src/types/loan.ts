export type ApplicationStatus =
  | 'draft'
  | 'collecting_details'
  | 'awaiting_documents'
  | 'verifying_vehicle'
  | 'ready_to_submit'
  | 'submitted'
  | 'underwriting_review'
  | 'compliance_review'
  | 'credit_approval_review'
  | 'approved'
  | 'conditionally_approved'
  | 'closing_review'
  | 'awaiting_closing_signature'
  | 'closing_complete'
  | 'manual_review'
  | 'declined'
  | 'abandoned';

export const SUBMITTED_APPLICATION_STATUSES: ReadonlySet<ApplicationStatus> =
  new Set<ApplicationStatus>([
    'submitted',
    'underwriting_review',
    'compliance_review',
    'credit_approval_review',
    'approved',
    'conditionally_approved',
    'closing_review',
    'awaiting_closing_signature',
    'closing_complete',
    'manual_review',
    'declined',
  ]);

export function isApplicationSubmittedStatus(status: ApplicationStatus): boolean {
  return SUBMITTED_APPLICATION_STATUSES.has(status);
}

export function isSubmittedApplication(
  app: Pick<LoanApplication, 'status' | 'submittedAt'> | null | undefined
): boolean {
  if (!app) return false;
  return isApplicationSubmittedStatus(app.status) || Boolean(app.submittedAt);
}

export const APPLICATION_STATUS_LABELS: Record<ApplicationStatus, string> = {
  draft: 'Draft Started',
  collecting_details: 'Collecting Details',
  awaiting_documents: 'Awaiting Documents',
  verifying_vehicle: 'Verifying Vehicle',
  ready_to_submit: 'Ready to Submit',
  submitted: 'Submitted',
  underwriting_review: 'Underwriting Review',
  compliance_review: 'Compliance Review',
  credit_approval_review: 'Credit Approval Review',
  approved: 'Approved',
  conditionally_approved: 'Conditionally Approved',
  closing_review: 'Closing & Processing',
  awaiting_closing_signature: 'Awaiting Closing Sign',
  closing_complete: 'Closed & Funding Ready',
  manual_review: 'Manual Review',
  declined: 'Declined',
  abandoned: 'Saved Incomplete',
};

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
  vehicleVin?: string;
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

export type VehicleVerificationStatus =
  | 'not_started'
  | 'in_review'
  | 'verified'
  | 'conditional'
  | 'flagged';

export type VehicleCheckId =
  | 'vin_validation'
  | 'vehicle_history'
  | 'vehicle_valuation'
  | 'ownership_title'
  | 'odometer_review'
  | 'title_brand_screening';

export type VehicleCheckStatus = 'pass' | 'attention' | 'flagged';

export interface VehicleVerificationCheck {
  id: VehicleCheckId;
  label: string;
  status: VehicleCheckStatus;
  sourceSystem: string;
  observedValue: string;
  detailSummary: string;
  requiredAction: string;
  referenceCode?: string;
}

export interface VehicleValuationBenchmark {
  nadaValue: number | null;
  kbbValue: number | null;
  blackBookValue: number | null;
  consensusValue: number | null;
  verifiedLtvPercent: number | null;
  sourceNotes: string;
}

export interface VehicleVerificationWorkflowStage {
  stage:
    | 'vin_decode'
    | 'history_odometer_audit'
    | 'multi_book_valuation'
    | 'title_brand_clearance';
  label: string;
  status: 'completed' | 'in_progress' | 'pending' | 'flagged';
  summary: string;
}

export interface VehicleVerificationReport {
  id: string;
  status: VehicleVerificationStatus;
  statusLabel: string;
  evaluatedAt: string;
  triggeredBy:
    | 'submission'
    | 'auto_review'
    | 'underwriting_handoff'
    | 'agent_tool'
    | 'manual_request';
  vinValidated: string | null;
  titleBrandStatus:
    | 'Clean Title'
    | 'Pending Title Verification'
    | 'Branded / Salvage / Rebuilt Risk';
  valuation: VehicleValuationBenchmark;
  summary: string;
  checks: VehicleVerificationCheck[];
  conditions: string[];
  workflowStages: VehicleVerificationWorkflowStage[];
}

export type ClosingStatus =
  | 'not_started'
  | 'in_review'
  | 'ready_for_signature'
  | 'funded_ready'
  | 'action_required'
  | 'on_hold';

export type ClosingCheckId =
  | 'borrower_vehicle_verification'
  | 'final_conditions_review'
  | 'fee_tax_calculation'
  | 'lienholder_verification'
  | 'contract_generation'
  | 'loan_agreement_preparation'
  | 'closing_funding_preparation'
  | 'funding_package_generation'
  | 'customer_document_sign';

export type ClosingCheckStatus =
  | 'completed'
  | 'pending_signature'
  | 'action_required'
  | 'on_hold';

export interface ClosingVerificationCheck {
  id: ClosingCheckId;
  label: string;
  status: ClosingCheckStatus;
  detailSummary: string;
  observedValue: string;
  referenceCode?: string;
}

export interface ClosingFeeTaxBreakdown {
  vehiclePrice: number | null;
  estimatedSalesTaxRatePercent: number;
  estimatedSalesTaxAmount: number;
  docAndTitleFee: number;
  lienFilingFee: number;
  loanOriginationFee: number;
  totalFeesAndTaxes: number;
  amountFinanced: number;
  financeCharge: number;
  totalOfPayments: number;
  taxJurisdictionNote: string;
}

export interface ClosingLienholderInfo {
  lienholderName: string;
  eltCode: string;
  lienholderAddress: string;
  lienPosition: string;
  filingMethod: string;
  verificationNote: string;
}

export interface ClosingContractSummary {
  contractNumber: string;
  contractType: string;
  generatedAt: string;
  keyClauses: string[];
}

export interface ClosingLoanAgreement {
  agreementId: string;
  borrowerName: string;
  vehicleDescription: string;
  vin: string | null;
  principalAmount: number;
  aprPercent: number;
  termMonths: number;
  monthlyPayment: number;
  firstPaymentDueDate: string;
  preferredPaymentDay: number;
  truthInLendingSummary: {
    aprPercent: number;
    financeCharge: number;
    amountFinanced: number;
    totalOfPayments: number;
  };
}

export interface ClosingFundingPackage {
  packageId: string;
  disbursementMethod: string;
  payeeName: string;
  netFundingAmount: number;
  fundingStatus: 'pending_signature' | 'ready_to_disburse' | 'on_hold';
  includedDocuments: string[];
}

export interface ClosingCustomerSignature {
  signed: boolean;
  signerName?: string;
  signedAt?: string;
  signatureMethod: string;
  disclosureAccepted: boolean;
  signingAuditId?: string;
}

export interface ClosingWorkflowStage {
  stage:
    | 'borrower_vehicle_conditions'
    | 'fees_taxes_lienholder'
    | 'contract_agreement_funding_pkg'
    | 'closing_customer_sign';
  label: string;
  status: 'completed' | 'in_progress' | 'pending' | 'flagged';
  summary: string;
}

export interface ClosingProcessingReport {
  id: string;
  status: ClosingStatus;
  statusLabel: string;
  evaluatedAt: string;
  triggeredBy:
    | 'credit_approval_handoff'
    | 'submission'
    | 'agent_tool'
    | 'manual_request'
    | 'customer_signature';
  summary: string;
  feeAndTaxBreakdown: ClosingFeeTaxBreakdown;
  lienholder: ClosingLienholderInfo;
  contractSummary: ClosingContractSummary;
  loanAgreement: ClosingLoanAgreement;
  fundingPackage: ClosingFundingPackage;
  customerSignature: ClosingCustomerSignature;
  checks: ClosingVerificationCheck[];
  remainingConditions: string[];
  workflowStages: ClosingWorkflowStage[];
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
  autoSubmitSuppressed?: boolean;
  lastSyncedChatMessageId?: string;
  personal: PersonalDetails;
  employment: EmploymentDetails;
  income: IncomeDetails;
  loan: LoanDetails;
  documents: Record<DocumentType, LoanDocument>;
  messages: ChatMessage[];
  metrics: CalculatedMetrics;
  vehicleVerification?: VehicleVerificationReport;
  underwriting?: UnderwritingReport;
  creditApproval?: CreditApprovalReport;
  compliance?: ComplianceReport;
  closing?: ClosingProcessingReport;
}

export interface LoanApplicationSummary {
  id: string;
  referenceCode: string;
  status: ApplicationStatus;
  vehicleVerificationStatus?: VehicleVerificationStatus;
  vehicleVerificationLabel?: string;
  underwritingStatus?: UnderwritingStatus;
  underwritingDecisionLabel?: string;
  creditApprovalStatus?: CreditApprovalStatus;
  creditApprovalLabel?: string;
  complianceStatus?: ComplianceStatus;
  complianceLabel?: string;
  closingStatus?: ClosingStatus;
  closingLabel?: string;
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
    | 'vehicle_verification'
    | 'underwriting_review'
    | 'credit_approval'
    | 'compliance_management'
    | 'closing_processing';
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
      type: 'vehicle_verification_sync';
      vehicleVerification: VehicleVerificationReport;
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
      type: 'closing_sync';
      closing: ClosingProcessingReport;
    }
  | {
      type: 'evaluation_sync';
      summary: EvaluationMetricsSummary;
    };

export interface AgentStageProgressItem {
  id:
    | 'intake'
    | 'documents'
    | 'vehicle_verification'
    | 'submission'
    | 'underwriting'
    | 'compliance'
    | 'credit_approval'
    | 'closing_package'
    | 'customer_sign';
  agent:
    | 'customer_experience'
    | 'underwriting_credit_decisioning'
    | 'closing_processing';
  label: string;
  weightPercent: number;
  earnedPercent: number;
  state: 'completed' | 'in_progress' | 'attention' | 'flagged' | 'pending';
  statusText: string;
}

export interface ApplicationStageBreakdown {
  completionPercent: number;
  status: ApplicationStatus;
  personalComplete: boolean;
  employmentComplete: boolean;
  incomeComplete: boolean;
  loanComplete: boolean;
  requiredDocsVerifiedCount: number;
  requiredDocsTotalCount: number;
  readyToSubmit: boolean;
  customerExperienceEarned: number;
  customerExperienceMax: 70;
  underwritingEarned: number;
  underwritingMax: 15;
  closingEarned: number;
  closingMax: 15;
  stages: AgentStageProgressItem[];
}

function computeWorkflowStageFraction(
  stages: Array<{ status: string }> | undefined
): number {
  if (!stages || stages.length === 0) return 0.25;
  let score = 0;
  for (const s of stages) {
    if (s.status === 'completed' || s.status === 'flagged') score += 1;
    else if (s.status === 'in_progress') score += 0.4;
  }
  return Math.max(0, Math.min(1, score / stages.length));
}

export function computeApplicationStageBreakdown(
  app: LoanApplication
): ApplicationStageBreakdown {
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

  const requiredDocs = Object.values(documents).filter((d) => d.required);
  const requiredDocsTotalCount = requiredDocs.length;
  const requiredDocsVerifiedCount = requiredDocs.filter(
    (d) => d.status === 'verified'
  ).length;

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
    personalChecks.length +
    employmentChecks.length +
    incomeChecks.length +
    loanChecks.length;

  const dataProgress = (fieldScore / totalFieldChecks) * 40;

  const docWeightEach = requiredDocsTotalCount > 0 ? 20 / requiredDocsTotalCount : 0;
  let docProgress = 0;
  let hasDocInProgress = false;
  let hasDocNeedsReview = false;
  for (const doc of requiredDocs) {
    if (doc.status === 'verified') {
      docProgress += docWeightEach;
    } else if (
      doc.status === 'uploading' ||
      doc.status === 'scanning' ||
      doc.status === 'analyzing'
    ) {
      docProgress += docWeightEach * 0.5;
      hasDocInProgress = true;
    } else if (doc.status === 'needs_review') {
      docProgress += docWeightEach * 0.65;
      hasDocNeedsReview = true;
    }
  }

  let vehicleProgress = 0;
  if (app.vehicleVerification && app.vehicleVerification.status !== 'not_started') {
    if (app.vehicleVerification.status === 'in_review') {
      vehicleProgress = Math.max(
        2,
        Math.min(
          4,
          Math.round(
            computeWorkflowStageFraction(app.vehicleVerification.workflowStages) * 5
          )
        )
      );
    } else {
      vehicleProgress = 5;
    }
  }

  const readyToSubmit =
    personalComplete &&
    employmentComplete &&
    incomeComplete &&
    loanComplete &&
    requiredDocsVerifiedCount === requiredDocsTotalCount;

  const isSubmitted = isSubmittedApplication(app);
  const submissionProgress = isSubmitted ? 5 : 0;

  // Underwriting & Credit Decisioning Agent (70% -> 85%): 5% + 5% + 5% = 15%
  // Closing & Processing Agent (85% -> 100%): 10% (package & contract prep) + 5% (customer sign) = 15%
  let underwritingProgress = 0;
  let complianceProgress = 0;
  let creditApprovalProgress = 0;
  let closingPackageProgress = 0;
  let customerSignProgress = 0;

  if (isSubmitted) {
    if (app.underwriting && app.underwriting.status !== 'not_started') {
      underwritingProgress =
        app.underwriting.status === 'in_review'
          ? Math.max(
              2,
              Math.min(
                4,
                Math.round(
                  computeWorkflowStageFraction(app.underwriting.workflowStages) * 5
                )
              )
            )
          : 5;
    }

    if (app.compliance && app.compliance.status !== 'not_started') {
      complianceProgress =
        app.compliance.status === 'in_review'
          ? Math.max(
              2,
              Math.min(
                4,
                Math.round(
                  computeWorkflowStageFraction(app.compliance.workflowStages) * 5
                )
              )
            )
          : 5;
    }

    if (app.creditApproval && app.creditApproval.status !== 'not_started') {
      creditApprovalProgress =
        app.creditApproval.status === 'in_review'
          ? Math.max(
              2,
              Math.min(
                4,
                Math.round(
                  computeWorkflowStageFraction(app.creditApproval.workflowStages) *
                    5
                )
              )
            )
          : 5;
    }

    if (app.closing && app.closing.status !== 'not_started') {
      if (app.closing.status === 'in_review') {
        closingPackageProgress = Math.max(
          3,
          Math.min(
            9,
            Math.round(
              computeWorkflowStageFraction(app.closing.workflowStages) * 10
            )
          )
        );
      } else if (app.closing.status === 'on_hold') {
        closingPackageProgress = 5;
      } else {
        closingPackageProgress = 10;
      }

      if (
        app.closing.customerSignature?.signed ||
        app.closing.status === 'funded_ready'
      ) {
        customerSignProgress = 5;
      }
    }
  }

  const customerExperienceEarned = Math.min(
    70,
    Math.round(dataProgress + docProgress + vehicleProgress + submissionProgress)
  );
  const underwritingEarned = Math.min(
    15,
    Math.round(underwritingProgress + complianceProgress + creditApprovalProgress)
  );
  const closingEarned = Math.min(
    15,
    Math.round(closingPackageProgress + customerSignProgress)
  );
  const completionPercent = Math.min(
    100,
    Math.round(
      dataProgress +
        docProgress +
        vehicleProgress +
        submissionProgress +
        underwritingProgress +
        complianceProgress +
        creditApprovalProgress +
        closingPackageProgress +
        customerSignProgress
    )
  );

  let nextStatus: ApplicationStatus = app.status;
  if (app.status === 'abandoned') {
    nextStatus = 'abandoned';
  } else if (isSubmitted) {
    if (app.vehicleVerification?.status === 'in_review') {
      nextStatus = 'verifying_vehicle';
    } else if (app.closing && app.closing.status !== 'not_started') {
      if (app.closing.status === 'in_review') {
        nextStatus = 'closing_review';
      } else if (
        app.closing.status === 'funded_ready' ||
        app.closing.customerSignature?.signed
      ) {
        nextStatus = 'closing_complete';
      } else if (app.closing.status === 'on_hold') {
        nextStatus =
          app.creditApproval?.status === 'declined' ? 'declined' : 'manual_review';
      } else {
        nextStatus = 'awaiting_closing_signature';
      }
    } else if (app.creditApproval && app.creditApproval.status !== 'not_started') {
      if (app.creditApproval.status === 'in_review') {
        nextStatus = 'credit_approval_review';
      } else if (app.creditApproval.status === 'declined') {
        nextStatus = 'declined';
      } else if (app.creditApproval.status === 'deferred') {
        nextStatus = 'manual_review';
      } else if (app.creditApproval.status === 'approved_subject_to_conditions') {
        nextStatus = 'conditionally_approved';
      } else {
        nextStatus = 'approved';
      }
    } else if (app.underwriting?.status === 'in_review') {
      nextStatus = 'underwriting_review';
    } else if (app.compliance?.status === 'in_review') {
      nextStatus = 'compliance_review';
    } else if (
      (app.underwriting && app.underwriting.status !== 'not_started') ||
      (app.compliance && app.compliance.status !== 'not_started')
    ) {
      nextStatus = 'credit_approval_review';
    } else {
      nextStatus = 'submitted';
    }
  } else {
    if (app.vehicleVerification?.status === 'in_review') {
      nextStatus = 'verifying_vehicle';
    } else if (readyToSubmit) {
      nextStatus = 'ready_to_submit';
    } else if (
      personalComplete &&
      employmentComplete &&
      incomeComplete &&
      loanComplete
    ) {
      nextStatus = 'awaiting_documents';
    } else if (fieldScore > 0) {
      nextStatus = 'collecting_details';
    } else {
      nextStatus = 'draft';
    }
  }

  const sectionsCompleteCount = [
    personalComplete,
    employmentComplete,
    incomeComplete,
    loanComplete,
  ].filter(Boolean).length;

  const intakeState: AgentStageProgressItem['state'] =
    sectionsCompleteCount === 4
      ? 'completed'
      : fieldScore > 0
      ? 'in_progress'
      : 'pending';

  const docState: AgentStageProgressItem['state'] =
    requiredDocsVerifiedCount === requiredDocsTotalCount
      ? 'completed'
      : hasDocNeedsReview
      ? 'attention'
      : hasDocInProgress || sectionsCompleteCount === 4
      ? 'in_progress'
      : 'pending';

  const vehicleState: AgentStageProgressItem['state'] =
    !app.vehicleVerification || app.vehicleVerification.status === 'not_started'
      ? 'pending'
      : app.vehicleVerification.status === 'in_review'
      ? 'in_progress'
      : app.vehicleVerification.status === 'verified'
      ? 'completed'
      : app.vehicleVerification.status === 'conditional'
      ? 'attention'
      : 'flagged';

  const submissionState: AgentStageProgressItem['state'] = isSubmitted
    ? 'completed'
    : readyToSubmit
    ? 'in_progress'
    : 'pending';

  const uwState: AgentStageProgressItem['state'] = !isSubmitted
    ? app.underwriting && app.underwriting.status !== 'not_started'
      ? app.underwriting.status === 'in_review'
        ? 'in_progress'
        : 'attention'
      : 'pending'
    : !app.underwriting || app.underwriting.status === 'not_started'
    ? 'pending'
    : app.underwriting.status === 'in_review'
    ? 'in_progress'
    : app.underwriting.status === 'declined'
    ? 'flagged'
    : app.underwriting.status === 'manual_review'
    ? 'attention'
    : 'completed';

  const compState: AgentStageProgressItem['state'] = !isSubmitted
    ? app.compliance && app.compliance.status !== 'not_started'
      ? app.compliance.status === 'in_review'
        ? 'in_progress'
        : 'attention'
      : 'pending'
    : !app.compliance || app.compliance.status === 'not_started'
    ? 'pending'
    : app.compliance.status === 'in_review'
    ? 'in_progress'
    : app.compliance.status === 'hold'
    ? 'flagged'
    : app.compliance.status === 'action_required'
    ? 'attention'
    : 'completed';

  const creditState: AgentStageProgressItem['state'] = !isSubmitted
    ? app.creditApproval && app.creditApproval.status !== 'not_started'
      ? app.creditApproval.status === 'in_review'
        ? 'in_progress'
        : 'attention'
      : 'pending'
    : !app.creditApproval || app.creditApproval.status === 'not_started'
    ? 'pending'
    : app.creditApproval.status === 'in_review'
    ? 'in_progress'
    : app.creditApproval.status === 'declined'
    ? 'flagged'
    : app.creditApproval.status === 'deferred'
    ? 'attention'
    : 'completed';

  const closingPackageState: AgentStageProgressItem['state'] = !isSubmitted
    ? app.closing && app.closing.status !== 'not_started'
      ? app.closing.status === 'in_review'
        ? 'in_progress'
        : 'attention'
      : 'pending'
    : !app.closing || app.closing.status === 'not_started'
    ? 'pending'
    : app.closing.status === 'in_review'
    ? 'in_progress'
    : app.closing.status === 'on_hold'
    ? 'flagged'
    : app.closing.status === 'action_required'
    ? 'attention'
    : 'completed';

  const customerSignState: AgentStageProgressItem['state'] = !isSubmitted
    ? 'pending'
    : app.closing?.customerSignature?.signed ||
      app.closing?.status === 'funded_ready'
    ? 'completed'
    : app.closing?.status === 'ready_for_signature' ||
      app.closing?.status === 'action_required'
    ? 'in_progress'
    : app.closing?.status === 'on_hold'
    ? 'flagged'
    : 'pending';

  const stages: AgentStageProgressItem[] = [
    {
      id: 'intake',
      agent: 'customer_experience',
      label: 'Application Intake',
      weightPercent: 40,
      earnedPercent: Math.round(dataProgress),
      state: intakeState,
      statusText:
        sectionsCompleteCount === 4
          ? '4/4 sections complete'
          : `${sectionsCompleteCount}/4 sections complete`,
    },
    {
      id: 'documents',
      agent: 'customer_experience',
      label: 'Document Verification',
      weightPercent: 20,
      earnedPercent: Math.round(docProgress),
      state: docState,
      statusText: `${requiredDocsVerifiedCount}/${requiredDocsTotalCount} required verified`,
    },
    {
      id: 'vehicle_verification',
      agent: 'customer_experience',
      label: 'Vehicle & Collateral Verification',
      weightPercent: 5,
      earnedPercent: vehicleProgress,
      state: vehicleState,
      statusText:
        app.vehicleVerification?.statusLabel || 'Awaiting vehicle verification',
    },
    {
      id: 'submission',
      agent: 'customer_experience',
      label: 'Application Submission',
      weightPercent: 5,
      earnedPercent: submissionProgress,
      state: submissionState,
      statusText: isSubmitted
        ? app.submissionConfirmationCode || 'Submitted'
        : readyToSubmit
        ? 'Ready to submit'
        : 'Awaiting completed intake & docs',
    },
    {
      id: 'underwriting',
      agent: 'underwriting_credit_decisioning',
      label: 'Underwriting Review',
      weightPercent: 5,
      earnedPercent: underwritingProgress,
      state: uwState,
      statusText: !app.underwriting || app.underwriting.status === 'not_started'
        ? isSubmitted
          ? 'Queued after submission'
          : 'Runs after submission'
        : isSubmitted
        ? app.underwriting.decisionLabel
        : `Pre-check: ${app.underwriting.decisionLabel}`,
    },
    {
      id: 'compliance',
      agent: 'underwriting_credit_decisioning',
      label: 'Conditions & Compliance',
      weightPercent: 5,
      earnedPercent: complianceProgress,
      state: compState,
      statusText: !app.compliance || app.compliance.status === 'not_started'
        ? isSubmitted
          ? 'Queued after submission'
          : 'Runs after submission'
        : isSubmitted
        ? app.compliance.statusLabel
        : `Pre-check: ${app.compliance.statusLabel}`,
    },
    {
      id: 'credit_approval',
      agent: 'underwriting_credit_decisioning',
      label: 'Credit Approval',
      weightPercent: 5,
      earnedPercent: creditApprovalProgress,
      state: creditState,
      statusText:
        !app.creditApproval || app.creditApproval.status === 'not_started'
          ? isSubmitted
            ? 'Awaiting UW & compliance handoff'
            : 'Runs after submission'
          : isSubmitted
          ? app.creditApproval.decisionLabel
          : `Pre-check: ${app.creditApproval.decisionLabel}`,
    },
    {
      id: 'closing_package',
      agent: 'closing_processing',
      label: 'Closing, Contract & Funding Prep',
      weightPercent: 10,
      earnedPercent: closingPackageProgress,
      state: closingPackageState,
      statusText:
        !app.closing || app.closing.status === 'not_started'
          ? isSubmitted
            ? 'Queued after credit approval'
            : 'Runs after credit approval'
          : isSubmitted
          ? app.closing.statusLabel
          : `Pre-check: ${app.closing.statusLabel}`,
    },
    {
      id: 'customer_sign',
      agent: 'closing_processing',
      label: 'Customer Document Sign',
      weightPercent: 5,
      earnedPercent: customerSignProgress,
      state: customerSignState,
      statusText: app.closing?.customerSignature?.signed
        ? `Signed by ${app.closing.customerSignature.signerName}`
        : app.closing?.status === 'ready_for_signature' ||
          app.closing?.status === 'action_required'
        ? 'Ready for customer e-signature'
        : app.closing?.status === 'on_hold'
        ? 'On hold pending credit decision'
        : 'Awaiting closing package',
    },
  ];

  return {
    completionPercent,
    status: nextStatus,
    personalComplete,
    employmentComplete,
    incomeComplete,
    loanComplete,
    requiredDocsVerifiedCount,
    requiredDocsTotalCount,
    readyToSubmit,
    customerExperienceEarned,
    customerExperienceMax: 70,
    underwritingEarned,
    underwritingMax: 15,
    closingEarned,
    closingMax: 15,
    stages,
  };
}

