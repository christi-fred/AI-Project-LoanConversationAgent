import {
  evaluateUnderwritingPolicyChecks,
  runUnderwritingWorkflow,
} from './underwritingCreditDecisioningAgent/underwriting.ts';
import {
  evaluateComplianceChecks,
  runComplianceWorkflow,
} from './underwritingCreditDecisioningAgent/compliance.ts';
import { runCreditApprovalWorkflow } from './underwritingCreditDecisioningAgent/creditApproval.ts';
import {
  runFullDecisionWorkflow,
  runUnderwritingCreditDecisionWorkflow,
} from './underwritingCreditDecisioningAgent/orchestrator.ts';

export const UNDERWRITING_CREDIT_DECISIONING_AGENT_META = {
  id: 'underwriting_credit_decisioning_agent',
  name: 'Underwriting & Credit Decisioning Agent',
  description:
    'Unified agent managing Underwriting, Conditions & Compliance Management (Title, Insurance, Appraisal, KYC, AML/AMC), and Credit Approval processes.',
  processes: ['underwriting', 'compliance', 'credit_approval'] as const,
};

/**
 * Underwriting & Credit Decisioning Agent
 * Groups the three risk, compliance, and credit commitment processes into one cohesive agent:
 * 1. Underwriting (DTI, LTV, collateral, and document policy audit)
 * 2. Compliance (Title, Insurance, Appraisal Ordering, KYC, and AML/AMC screening)
 * 3. Credit Approval (Delegated authority verification, pricing/terms lock, and final credit commitment)
 */
export const underwritingCreditDecisioningAgent = {
  meta: UNDERWRITING_CREDIT_DECISIONING_AGENT_META,
  underwriting: {
    evaluateUnderwritingPolicyChecks,
    runUnderwritingWorkflow,
  },
  compliance: {
    evaluateComplianceChecks,
    runComplianceWorkflow,
  },
  creditApproval: {
    runCreditApprovalWorkflow,
  },
  runFullDecisionWorkflow,
  runUnderwritingCreditDecisionWorkflow,
};

export {
  evaluateComplianceChecks,
  evaluateUnderwritingPolicyChecks,
  runComplianceWorkflow,
  runCreditApprovalWorkflow,
  runFullDecisionWorkflow,
  runUnderwritingCreditDecisionWorkflow,
  runUnderwritingWorkflow,
};
