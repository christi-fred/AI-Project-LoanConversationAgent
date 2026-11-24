import crypto from 'node:crypto';
import type {
  ChatMessage,
  ComplianceReport,
  CreditApprovalReport,
  UnderwritingReport,
} from '../src/types/loan.ts';
import { emitEvent, getApplication, saveApplication } from './store.ts';
import { runUnderwritingWorkflow } from './underwritingAgent.ts';
import { runComplianceWorkflow } from './complianceAgent.ts';
import { runCreditApprovalWorkflow } from './creditApprovalAgent.ts';

export async function runFullDecisionWorkflow(
  appId: string,
  triggeredBy: 'submission' | 'agent_tool' | 'manual_request',
  options: { emitChatFollowUp?: boolean } = {}
): Promise<{
  underwriting: UnderwritingReport;
  compliance: ComplianceReport;
  creditApproval: CreditApprovalReport;
}> {
  const underwriting = await runUnderwritingWorkflow(appId, triggeredBy, {
    emitChatFollowUp: false,
  });

  const compliance = await runComplianceWorkflow(
    appId,
    triggeredBy === 'submission' ? 'submission' : 'manual_request',
    { emitChatFollowUp: false }
  );

  const creditApproval = await runCreditApprovalWorkflow(
    appId,
    triggeredBy === 'submission' ? 'submission' : 'underwriting_handoff',
    { emitChatFollowUp: false }
  );

  if (options.emitChatFollowUp !== false) {
    const latestApp = getApplication(appId);
    if (latestApp) {
      const openSummary =
        compliance.openConditions.length > 0
          ? ` Open items: ${compliance.openConditions.slice(0, 2).join('; ')}`
          : ' All Title, Insurance, Appraisal, KYC, and AML/AMC checks cleared.';

      const message: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'assistant',
        text: `Multi-agent decision workflow completed for ${latestApp.referenceCode}:\n- Underwriting Agent: ${underwriting.decisionLabel} (${underwriting.riskTier} tier)\n- Conditions & Compliance Agent: ${compliance.statusLabel} (${compliance.overallReadiness})\n- Credit Approval Agent: ${creditApproval.decisionLabel} (${creditApproval.authorityLevel})${openSummary}`,
        timestamp: new Date().toISOString(),
      };
      latestApp.messages.push(message);
      saveApplication(latestApp);
      emitEvent(appId, { type: 'chat_message', message });
    }
  }

  return { underwriting, compliance, creditApproval };
}
