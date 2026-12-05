import { toNextJsHandler } from "better-auth/next-js";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth.ts";
import { verifySameOriginMutation } from "@/lib/security.ts";

const handler = toNextJsHandler(auth);

export async function GET(req: Request): Promise<Response> {
  return handler.GET(req);
}

export async function POST(req: Request): Promise<Response> {
  const originCheck = verifySameOriginMutation(req);
  if (!originCheck.ok) {
    return NextResponse.json(
      { code: originCheck.code, error: originCheck.message },
      { status: originCheck.status },
    );
  }
  return handler.POST(req);
}
