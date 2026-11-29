import crypto from 'node:crypto';
import type {
  ChatMessage,
  ClosingProcessingReport,
  ComplianceReport,
  CreditApprovalReport,
  UnderwritingReport,
  VehicleVerificationReport,
} from '../../src/types/loan.ts';
import {
  emitEvent,
  getApplication,
  runVehicleVerificationWorkflow,
  saveApplication,
} from '../customerExperienceAgent.ts';
import { runClosingProcessingWorkflow } from '../closingProcessingAgent.ts';
import { runUnderwritingWorkflow } from './underwriting.ts';
import { runComplianceWorkflow } from './compliance.ts';
import { runCreditApprovalWorkflow } from './creditApproval.ts';

export async function runUnderwritingCreditDecisionWorkflow(
  appId: string,
  triggeredBy: 'submission' | 'agent_tool' | 'manual_request',
  options: { emitChatFollowUp?: boolean } = {}
): Promise<{
  underwriting: UnderwritingReport;
  compliance: ComplianceReport;
  creditApproval: CreditApprovalReport;
  closing: ClosingProcessingReport;
}> {
  const [underwriting, compliance] = await Promise.all([
    runUnderwritingWorkflow(appId, triggeredBy, {
      emitChatFollowUp: false,
    }),
    runComplianceWorkflow(
      appId,
      triggeredBy === 'submission' ? 'submission' : 'manual_request',
      { emitChatFollowUp: false }
    ),
  ]);

  const creditApproval = await runCreditApprovalWorkflow(
    appId,
    triggeredBy === 'submission' ? 'submission' : 'underwriting_handoff',
    { emitChatFollowUp: false }
  );

  const closing = await runClosingProcessingWorkflow(
    appId,
    'credit_approval_handoff',
    { emitChatFollowUp: false }
  );

  if (options.emitChatFollowUp !== false) {
    const latestApp = getApplication(appId);
    if (latestApp) {
      const openSummary =
        compliance.openConditions.length > 0
          ? ` Open items: ${compliance.openConditions.slice(0, 2).join('; ')}`
          : ' All Title, Insurance, Appraisal, KYC, and AML/AMC checks cleared.';
      const vehicleSummaryLine = latestApp.vehicleVerification
        ? `\n- Customer Experience Agent (Vehicle & Collateral Verification): ${latestApp.vehicleVerification.statusLabel} (${latestApp.vehicleVerification.titleBrandStatus})`
        : '';
      const closingSignPrompt =
        closing.status === 'ready_for_signature'
          ? ` Please review your Contract (${closing.contractSummary.contractNumber}), Loan Agreement (${closing.loanAgreement.agreementId}), and Fees/Taxes in the Decision Suite tab and complete Customer Document Sign.`
          : '';

      const message: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'assistant',
        text: `Decision & closing workflow completed for ${latestApp.referenceCode}:${vehicleSummaryLine}\n- Underwriting & Credit Decisioning Agent · Underwriting: ${underwriting.decisionLabel} (${underwriting.riskTier} tier)\n- Underwriting & Credit Decisioning Agent · Compliance: ${compliance.statusLabel} (${compliance.overallReadiness})\n- Underwriting & Credit Decisioning Agent · Credit Approval: ${creditApproval.decisionLabel} (${creditApproval.authorityLevel})\n- Closing & Processing Agent: ${closing.statusLabel} (${closing.fundingPackage.packageId})${openSummary}${closingSignPrompt}`,
        timestamp: new Date().toISOString(),
      };
      latestApp.messages.push(message);
      saveApplication(latestApp);
      emitEvent(appId, { type: 'chat_message', message });
    }
  }

  return { underwriting, compliance, creditApproval, closing };
}

export async function runFullDecisionWorkflow(
  appId: string,
  triggeredBy: 'submission' | 'agent_tool' | 'manual_request',
  options: { emitChatFollowUp?: boolean; reuseExistingVehicleVerification?: boolean } = {}
): Promise<{
  vehicleVerification: VehicleVerificationReport;
  underwriting: UnderwritingReport;
  compliance: ComplianceReport;
  creditApproval: CreditApprovalReport;
  closing: ClosingProcessingReport;
}> {
  const existingApp = getApplication(appId);
  const canReuseVehicleVerification =
    Boolean(options.reuseExistingVehicleVerification) &&
    Boolean(existingApp?.vehicleVerification) &&
    existingApp?.vehicleVerification?.status !== 'in_review';

  const vehicleVerification = canReuseVehicleVerification
    ? (existingApp!.vehicleVerification as VehicleVerificationReport)
    : await runVehicleVerificationWorkflow(appId, triggeredBy, {
        emitChatFollowUp: false,
      });

  const { underwriting, compliance, creditApproval, closing } =
    await runUnderwritingCreditDecisionWorkflow(appId, triggeredBy, {
      emitChatFollowUp: options.emitChatFollowUp,
    });

  return {
    vehicleVerification,
    underwriting,
    compliance,
    creditApproval,
    closing,
  };
}
