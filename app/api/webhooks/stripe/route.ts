import { NextResponse } from "next/server";
import { applyStripeWebhookIdempotent } from "@/lib/db.ts";
import { BillingTierSchema, StripeWebhookEventSchema } from "@/lib/schemas.ts";
import { MAX_REQUEST_BYTES, readBoundedRawBody } from "@/lib/security.ts";
import { StripeWebhookVerifier } from "@/src/stripe.ts";

export async function POST(req: Request): Promise<NextResponse> {
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!webhookSecret) {
    return NextResponse.json(
      { code: "STRIPE_WEBHOOK_UNCONFIGURED", error: "STRIPE_WEBHOOK_SECRET is not configured." },
      { status: 503 },
    );
  }

  const sigHeader = req.headers.get("stripe-signature");
  if (!sigHeader) {
    return NextResponse.json(
      { code: "STRIPE_SIG_MISSING", error: "Missing stripe-signature header." },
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

  const rawText = new TextDecoder().decode(rawResult.raw);
  const verifier = new StripeWebhookVerifier(webhookSecret);
  try {
    verifier.verify(rawText, sigHeader);
  } catch (err) {
    const message = err instanceof Error ? err.message : "STRIPE_SIG_INVALID";
    return NextResponse.json({ code: message, error: "Webhook signature verification failed." }, { status: 400 });
  }

  let parsedUnknown: unknown;
  try {
    parsedUnknown = JSON.parse(rawText);
  } catch {
    return NextResponse.json({ code: "INVALID_JSON", error: "Malformed JSON body." }, { status: 400 });
  }

  const validated = StripeWebhookEventSchema.safeParse(parsedUnknown);
  if (!validated.success) {
    return NextResponse.json(
      {
        code: "INVALID_SCHEMA",
        error: validated.error.issues.map((i) => i.message).join("; "),
      },
      { status: 400 },
    );
  }

  const event = validated.data;
  const obj = event.data.object;
  const metaUserId = obj.metadata?.userId ?? obj.client_reference_id ?? undefined;
  const tierParse = BillingTierSchema.safeParse(obj.metadata?.tier);
  const tier = tierParse.success ? tierParse.data : undefined;
  const creditsRaw = obj.metadata?.creditsCents ? Number(obj.metadata.creditsCents) : 0;
  const addCreditsCents = Number.isInteger(creditsRaw) && creditsRaw > 0 ? creditsRaw : 0;

  const res = await applyStripeWebhookIdempotent({
    stripeEventId: event.id,
    eventType: event.type,
    payload: { ...event },
    userId: metaUserId,
    tier,
    addCreditsCents,
    stripeCustomerId: obj.customer ?? null,
    stripeSubscriptionId: obj.subscription ?? null,
  });

  return NextResponse.json({ received: true, duplicate: res.duplicate });
}
