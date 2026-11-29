import {
  runClosingProcessingWorkflow,
  signClosingDocuments,
} from './closingProcessingAgent/closingProcessing.ts';

export const CLOSING_PROCESSING_AGENT_META = {
  id: 'closing_processing_agent',
  name: 'Closing & Processing Agent',
  description:
    'Unified closing agent managing borrower & vehicle verification, final conditions review, fee & tax calculations, lienholder verification, contract & loan agreement generation, funding package preparation, and customer document sign.',
  processes: [
    'borrower_vehicle_verification',
    'final_conditions_review',
    'contract_generation',
    'fee_tax_calculation',
    'closing_funding_preparation',
    'loan_agreement_preparation',
    'lienholder_verification',
    'funding_package_generation',
    'customer_document_sign',
  ] as const,
};

/**
 * Closing & Processing Agent
 * Handles post-approval closing preparation and execution:
 * 1. Verification of borrower and vehicle information
 * 2. Final review of conditions
 * 3. Contract generation
 * 4. Fee and tax calculations
 * 5. Preparation for closing and funding
 * 6. Loan agreement preparation
 * 7. Verification of lienholder information
 * 8. Funding package generation
 * 9. Customer document sign
 */
export const closingProcessingAgent = {
  meta: CLOSING_PROCESSING_AGENT_META,
  runClosingProcessingWorkflow,
  signClosingDocuments,
};

export { runClosingProcessingWorkflow, signClosingDocuments };
