import { NextResponse } from "next/server";
import { getSessionOperator } from "@/lib/auth.ts";
import { MAX_REQUEST_BYTES, readBoundedRawBody, verifySameOriginMutation } from "@/lib/security.ts";
import { b64ToBytes, Ed25519Provider } from "@/src/crypto.ts";
import { MemoryTelemetryStore, TelemetryRouter } from "@/src/TelemetryRouter.ts";

const sharedStore = new MemoryTelemetryStore();
const sharedRouter = new TelemetryRouter(sharedStore, Ed25519Provider);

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

  const signature = req.headers.get("x-omni-signature");
  const publicKeyB64 = req.headers.get("x-omni-public-key");
  const agentId = req.headers.get("x-omni-agent-id");
  const organizationId = req.headers.get("x-omni-org-id");

  if (!signature || !publicKeyB64 || !agentId || !organizationId) {
    return NextResponse.json(
      { code: "MISSING_TELEMETRY_HEADERS", error: "Missing Ed25519 telemetry headers." },
      { status: 400 },
    );
  }

  const rawResult = await readBoundedRawBody(req, MAX_REQUEST_BYTES);
  if (!rawResult.ok) {
    return NextResponse.json(
      { code: rawResult.code, error: rawResult.message },
      { status: rawResult.status },
    );
  }

  let publicKey: CryptoKey;
  try {
    const keyBytes = b64ToBytes(publicKeyB64);
    publicKey = await globalThis.crypto.subtle.importKey(
      "raw",
      new Uint8Array(keyBytes),
      { name: "Ed25519" },
      true,
      ["verify"],
    );
  } catch {
    return NextResponse.json(
      { code: "INVALID_PUBLIC_KEY", error: "Invalid Ed25519 public key." },
      { status: 400 },
    );
  }

  try {
    const routed = await sharedRouter.ingest(rawResult.raw, signature, {
      id: agentId,
      organizationId,
      publicKey,
      status: "active",
    });
    return NextResponse.json({
      accepted: true,
      eventId: routed.event.id,
      target: routed.target,
    });
  } catch (err) {
    const code =
      err !== null && typeof err === "object" && "code" in err && typeof err.code === "string"
        ? err.code
        : "INGEST_FAILED";
    const status = code === "PAYLOAD_TOO_LARGE" ? 413 : code === "SERVICE_UNAVAILABLE" ? 503 : 400;
    return NextResponse.json({ code, error: code }, { status });
  }
}
