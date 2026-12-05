import { NextResponse } from "next/server";
import { auth, isPreviewModeAllowed } from "@/lib/auth.ts";
import { getOrCreateUserBilling } from "@/lib/db.ts";
import { PreviewOperatorRequestSchema } from "@/lib/schemas.ts";
import { parseStrictJsonBody, verifySameOriginMutation } from "@/lib/security.ts";

const PREVIEW_OPERATOR_EMAIL = "operator@omniagent.preview";
const PREVIEW_OPERATOR_PASSWORD = "Preview-Operator-Session-Key-2026!";

export async function POST(req: Request): Promise<Response> {
  if (!isPreviewModeAllowed()) {
    return NextResponse.json({ code: "NOT_FOUND", error: "Not found" }, { status: 404 });
  }

  const originCheck = verifySameOriginMutation(req);
  if (!originCheck.ok) {
    return NextResponse.json(
      { code: originCheck.code, error: originCheck.message },
      { status: originCheck.status },
    );
  }

  const parsed = await parseStrictJsonBody(req, PreviewOperatorRequestSchema);
  if (!parsed.ok) {
    return NextResponse.json({ code: parsed.code, error: parsed.message }, { status: parsed.status });
  }

  const email = parsed.data.email ?? PREVIEW_OPERATOR_EMAIL;
  const name = parsed.data.name ?? "Preview Operator";

  try {
    const signInRes = await auth.api.signInEmail({
      body: { email, password: PREVIEW_OPERATOR_PASSWORD },
      headers: req.headers,
      asResponse: true,
    });
    if (signInRes.ok) {
      return signInRes;
    }
  } catch {
    // User does not exist yet; proceed to sign-up below
  }

  const signUpRes = await auth.api.signUpEmail({
    body: { email, password: PREVIEW_OPERATOR_PASSWORD, name },
    headers: req.headers,
    asResponse: true,
  });

  if (signUpRes.ok) {
    const sessionCheck = await auth.api.getSession({ headers: signUpRes.headers });
    if (sessionCheck?.user?.id) {
      await getOrCreateUserBilling(sessionCheck.user.id);
    }
  }

  return signUpRes;
}
