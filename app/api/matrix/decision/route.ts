import { NextResponse } from "next/server";
import { getSessionOperator } from "@/lib/auth.ts";
import { resolveActionDecisionAtomic } from "@/lib/db.ts";
import { DecisionActionSchema } from "@/lib/schemas.ts";
import { parseStrictJsonBody, verifySameOriginMutation } from "@/lib/security.ts";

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

  const parsed = await parseStrictJsonBody(req, DecisionActionSchema);
  if (!parsed.ok) {
    return NextResponse.json(
      { code: parsed.code, error: parsed.message },
      { status: parsed.status },
    );
  }

  const result = await resolveActionDecisionAtomic(
    operator.userId,
    parsed.data.actionId,
    parsed.data.decision,
  );

  if (!result.ok) {
    return NextResponse.json(
      { code: result.code, error: result.message },
      { status: result.status },
    );
  }

  return NextResponse.json({
    action: result.action,
    billing: result.billing,
    snapshot: result.snapshot,
  });
}
