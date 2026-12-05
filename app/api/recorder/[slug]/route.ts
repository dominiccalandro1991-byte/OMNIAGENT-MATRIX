import { NextResponse } from "next/server";
import { getFlightRecorderBySlug } from "@/lib/db.ts";

export async function GET(
  _req: Request,
  context: { params: Promise<{ slug: string }> },
): Promise<NextResponse> {
  const { slug } = await context.params;
  if (!slug || !/^[a-zA-Z0-9_-]{1,96}$/.test(slug)) {
    return NextResponse.json({ code: "INVALID_SLUG", error: "Invalid recorder slug." }, { status: 400 });
  }

  const snapshot = await getFlightRecorderBySlug(slug);
  if (!snapshot) {
    return NextResponse.json({ code: "NOT_FOUND", error: "Flight recorder snapshot not found." }, { status: 404 });
  }

  return NextResponse.json({ snapshot });
}
