import { NextResponse } from "next/server";
import { getSessionOperator } from "@/lib/auth.ts";
import { enqueueAction, getOrCreateUserBilling } from "@/lib/db.ts";
import { computeCounterfactualDiff, evaluateLiveExecutionGate, generateActionId } from "@/lib/matrix.ts";
import { ProposeActionSchema } from "@/lib/schemas.ts";
import { parseStrictJsonBody, verifySameOriginMutation } from "@/lib/security.ts";
import { assertSafeOutboundUrl } from "@/lib/ssrf.ts";

export async function POST(req: Request): Promise<NextResponse> {
  const originCheck = verifySameOriginMutation(req);
  if (!originCheck.ok) {
    return NextResponse.json(
      { code: originCheck.code, error: originCheck.message },
      { status: originCheck.status },
    );
  }

  const operator = await getSessionOperator(req);
  if (!operator) {
    return NextResponse.json(
      { code: "UNAUTHORIZED", error: "Authentication required." },
      { status: 401 },
    );
  }

  const parsed = await parseStrictJsonBody(req, ProposeActionSchema);
  if (!parsed.ok) {
    return NextResponse.json(
      { code: parsed.code, error: parsed.message },
      { status: parsed.status },
    );
  }

  const input = parsed.data;
  if (input.targetUrl) {
    const urlCheck = await assertSafeOutboundUrl(input.targetUrl);
    if (!urlCheck.ok) {
      return NextResponse.json(
        { code: urlCheck.code, error: urlCheck.message },
        { status: urlCheck.status },
      );
    }
  }

  const billing = await getOrCreateUserBilling(operator.userId);
  const gate = evaluateLiveExecutionGate(input.executionMode, input.maxCostCents, billing);
  if (!gate.allowed) {
    return NextResponse.json(
      { code: gate.code, error: gate.message },
      { status: gate.status },
    );
  }

  const diff = computeCounterfactualDiff(input, billing);
  const ttlSeconds = input.ttlSeconds ?? 900;
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();

  const action = await enqueueAction({
    id: generateActionId(),
    userId: operator.userId,
    agentId: input.agentId,
    executionMode: input.executionMode,
    actionType: input.actionType,
    targetUrl: input.targetUrl ?? null,
    payload: input.payload,
    diffSummary: { ...diff },
    riskScore: diff.riskScore,
    maxCostCents: input.maxCostCents,
    escrowCents: input.executionMode === "live" ? input.maxCostCents : 0,
    expiresAt,
  });

  return NextResponse.json({ action, diff, billing }, { status: 201 });
}
