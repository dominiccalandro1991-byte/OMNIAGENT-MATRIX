import { NextResponse } from "next/server";
import { getSessionOperator } from "@/lib/auth.ts";
import { setGlobalKillSwitch } from "@/lib/db.ts";
import { KillSwitchSchema } from "@/lib/schemas.ts";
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

  const parsed = await parseStrictJsonBody(req, KillSwitchSchema);
  if (!parsed.ok) {
    return NextResponse.json(
      { code: parsed.code, error: parsed.message },
      { status: parsed.status },
    );
  }

  const billing = await setGlobalKillSwitch(operator.userId, parsed.data.enabled);
  return NextResponse.json({
    billing,
    reason: parsed.data.reason ?? null,
  });
}
