import {
  broadcastToAllClients,
  calculateLoanEstimate,
  createApplication,
  deleteApplication,
  emitEvent,
  getAllApplications,
  getApplication,
  hasApplicationActivity,
  listApplicationSummaries,
  markApplicationAbandoned,
  recalculateMetrics,
  registerSseClient,
  restoreApplications,
  resumeApplication,
  saveApplication,
  toApplicationSummary,
  unregisterSseClient,
  unsubmitApplication,
  updateDocumentStatus,
} from './customerExperienceAgent/applicationStore.ts';
import {
  auditAssistantResponseForHallucination,
  getEvaluationSummary,
  recordExtractedField,
  recordRejectedExtraction,
  recordTurnEvaluation,
  recordUserManualPatch,
  resetEvaluationMetrics,
} from './customerExperienceAgent/evaluationTracker.ts';
import {
  evaluateVehicleAndCollateral,
  runVehicleVerificationWorkflow,
} from './customerExperienceAgent/vehicleVerification.ts';
import {
  GeminiUpstreamError,
  applyDeterministicChatBackfill,
  backfillApplicationDetailsFromChatHistory,
  handleAgentTurn,
  processDocumentVerification,
  reviewAndAutoSubmitApplication,
  scheduleBackgroundChatBackfill,
  submitLoanApplication,
} from './customerExperienceAgent/originationAgent.ts';

export const CUSTOMER_EXPERIENCE_AGENT_META = {
  id: 'customer_experience_agent',
  name: 'Customer Experience Agent',
  description:
    'Unified agent managing Loan Application, Origination, Evaluation Tracker, and Vehicle & Collateral Verification processes.',
  processes: [
    'loan_application',
    'origination',
    'evaluation_tracker',
    'vehicle_verification',
  ] as const,
};

/**
 * Customer Experience Agent
 * Groups the four customer-facing & collateral intake processes into one cohesive agent:
 * 1. Loan Application (record creation, section persistence, metrics, draft/resume/abandon)
 * 2. Origination (conversational intake, document verification/extraction, submission/unsubmission)
 * 3. Evaluation Tracker (turn latency, token usage, extraction accuracy, hallucination audits)
 * 4. Vehicle Verification (VIN validation, Carfax/AutoCheck, NADA/KBB/Black Book, title/odometer/brand)
 */
export const customerExperienceAgent = {
  meta: CUSTOMER_EXPERIENCE_AGENT_META,
  loanApplication: {
    createApplication,
    getApplication,
    getAllApplications,
    listApplicationSummaries,
    saveApplication,
    restoreApplications,
    deleteApplication,
    calculateLoanEstimate,
    recalculateMetrics,
    hasApplicationActivity,
    toApplicationSummary,
    registerSseClient,
    unregisterSseClient,
    emitEvent,
    broadcastToAllClients,
    updateDocumentStatus,
    markApplicationAbandoned,
    resumeApplication,
  },
  origination: {
    applyDeterministicChatBackfill,
    backfillApplicationDetailsFromChatHistory,
    handleAgentTurn,
    processDocumentVerification,
    reviewAndAutoSubmitApplication,
    scheduleBackgroundChatBackfill,
    submitLoanApplication,
    unsubmitApplication,
    GeminiUpstreamError,
  },
  evaluationTracker: {
    recordExtractedField,
    recordRejectedExtraction,
    recordUserManualPatch,
    auditAssistantResponseForHallucination,
    recordTurnEvaluation,
    getEvaluationSummary,
    resetEvaluationMetrics,
  },
  vehicleVerification: {
    evaluateVehicleAndCollateral,
    runVehicleVerificationWorkflow,
  },
};

export {
  GeminiUpstreamError,
  applyDeterministicChatBackfill,
  auditAssistantResponseForHallucination,
  backfillApplicationDetailsFromChatHistory,
  broadcastToAllClients,
  calculateLoanEstimate,
  createApplication,
  deleteApplication,
  emitEvent,
  evaluateVehicleAndCollateral,
  getAllApplications,
  getApplication,
  getEvaluationSummary,
  handleAgentTurn,
  hasApplicationActivity,
  listApplicationSummaries,
  markApplicationAbandoned,
  processDocumentVerification,
  recalculateMetrics,
  recordExtractedField,
  recordRejectedExtraction,
  recordTurnEvaluation,
  recordUserManualPatch,
  registerSseClient,
  resetEvaluationMetrics,
  restoreApplications,
  resumeApplication,
  reviewAndAutoSubmitApplication,
  runVehicleVerificationWorkflow,
  saveApplication,
  scheduleBackgroundChatBackfill,
  submitLoanApplication,
  toApplicationSummary,
  unregisterSseClient,
  unsubmitApplication,
  updateDocumentStatus,
};
