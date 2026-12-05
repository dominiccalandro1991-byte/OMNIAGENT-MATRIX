import { randomUUID } from "node:crypto";
import type { ProposeActionInput } from "./schemas.ts";
import type { UserBilling } from "./db.ts";
import { redactSecrets } from "./redaction.ts";

export interface CounterfactualDiff {
  agentId: string;
  actionType: ProposeActionInput["actionType"];
  executionMode: ProposeActionInput["executionMode"];
  projectedBalanceBeforeCents: number;
  projectedBalanceAfterCents: number;
  costDeltaCents: number;
  riskScore: number;
  reversible: boolean;
  changedKeys: string[];
  redactedPreview: unknown;
}

export function computeCounterfactualDiff(
  input: ProposeActionInput,
  billing: UserBilling,
): CounterfactualDiff {
  const payloadKeys = Object.keys(input.payload);
  let riskScore = 10;
  if (input.executionMode === "live") riskScore += 35;
  if (input.actionType === "ledger.transfer") riskScore += 25;
  else if (input.actionType === "market.order") riskScore += 20;
  else if (input.actionType === "http.dispatch") riskScore += 15;
  else riskScore += 5;

  if (input.maxCostCents >= 10_000) riskScore += 20;
  else if (input.maxCostCents >= 1_000) riskScore += 10;

  if (input.targetUrl) riskScore += 5;
  riskScore = Math.min(100, Math.max(0, riskScore));

  const costDeltaCents = input.executionMode === "live" ? -input.maxCostCents : 0;
  const projectedBalanceAfterCents = billing.creditBalanceCents + costDeltaCents;

  return {
    agentId: input.agentId,
    actionType: input.actionType,
    executionMode: input.executionMode,
    projectedBalanceBeforeCents: billing.creditBalanceCents,
    projectedBalanceAfterCents,
    costDeltaCents,
    riskScore,
    reversible: input.executionMode === "paper" || input.actionType === "tool.execute",
    changedKeys: payloadKeys.slice(0, 20),
    redactedPreview: redactSecrets(input.payload),
  };
}

export type LiveGateResult =
  | { allowed: true }
  | { allowed: false; status: 403; code: string; message: string };

export function evaluateLiveExecutionGate(
  executionMode: ProposeActionInput["executionMode"],
  maxCostCents: number,
  billing: UserBilling,
): LiveGateResult {
  if (executionMode === "paper") {
    return { allowed: true };
  }
  if (billing.globalKillSwitch) {
    return {
      allowed: false,
      status: 403,
      code: "KILL_SWITCH_ACTIVE",
      message: "Emergency global kill switch is active; live actions are blocked.",
    };
  }
  if (billing.tier !== "pro" && billing.tier !== "scale") {
    return {
      allowed: false,
      status: 403,
      code: "LIVE_TIER_REQUIRED",
      message: "Live mode requires server-verified pro or scale tier.",
    };
  }
  if (billing.creditBalanceCents < maxCostCents) {
    return {
      allowed: false,
      status: 403,
      code: "INSUFFICIENT_CREDITS",
      message: "Server-verified credit_balance_cents is below max_cost_cents.",
    };
  }
  return { allowed: true };
}

export function generateActionId(): string {
  return `act_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
}
