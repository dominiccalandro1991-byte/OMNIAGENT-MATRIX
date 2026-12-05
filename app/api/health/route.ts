import { NextResponse } from "next/server";
import { isPreviewModeAllowed } from "@/lib/auth.ts";
import { getNeonPool } from "@/lib/db.ts";

export async function GET(): Promise<NextResponse> {
  return NextResponse.json({
    ok: true,
    service: "omniagent-matrix",
    dbMode: getNeonPool() ? "neon" : "memory",
    previewOperatorEnabled: isPreviewModeAllowed(),
  });
}
