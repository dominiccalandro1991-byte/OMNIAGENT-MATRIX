import { NextResponse } from "next/server";
import { getSessionOperator, isPreviewModeAllowed } from "@/lib/auth.ts";
import { getOrCreateUserBilling, listUserActions, listUserFlightRecorders } from "@/lib/db.ts";

export async function GET(req: Request): Promise<NextResponse> {
  const operator = await getSessionOperator(req);
  if (!operator) {
    return NextResponse.json(
      { code: "UNAUTHORIZED", error: "Authentication required." },
      { status: 401 },
    );
  }

  const [billing, actions, recorders] = await Promise.all([
    getOrCreateUserBilling(operator.userId),
    listUserActions(operator.userId),
    listUserFlightRecorders(operator.userId),
  ]);

  return NextResponse.json({
    operator,
    billing,
    actions,
    recorders,
    previewOperatorEnabled: isPreviewModeAllowed(),
  });
}
