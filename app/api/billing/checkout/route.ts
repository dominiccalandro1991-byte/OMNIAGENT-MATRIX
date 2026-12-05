import { NextResponse } from "next/server";
import { getSessionOperator } from "@/lib/auth.ts";
import { CheckoutRequestSchema, StripeCheckoutApiResponseSchema } from "@/lib/schemas.ts";
import { OUTBOUND_TIMEOUT_MS, parseStrictJsonBody, verifySameOriginMutation } from "@/lib/security.ts";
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

  const parsed = await parseStrictJsonBody(req, CheckoutRequestSchema);
  if (!parsed.ok) {
    return NextResponse.json(
      { code: parsed.code, error: parsed.message },
      { status: parsed.status },
    );
  }

  const stripeSecret = process.env.STRIPE_SECRET_KEY?.trim();
  if (!stripeSecret) {
    return NextResponse.json(
      {
        code: "STRIPE_UNCONFIGURED",
        error: "STRIPE_SECRET_KEY is not configured on the server.",
      },
      { status: 503 },
    );
  }

  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "localhost:3000";
  const proto = req.headers.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.0.0.1") ? "http" : "https");
  const defaultSuccess = `${proto}://${host}/?checkout=success`;
  const defaultCancel = `${proto}://${host}/?checkout=cancel`;

  if (parsed.data.successUrl) {
    const check = await assertSafeOutboundUrl(parsed.data.successUrl);
    if (!check.ok) {
      return NextResponse.json({ code: check.code, error: check.message }, { status: check.status });
    }
  }
  if (parsed.data.cancelUrl) {
    const check = await assertSafeOutboundUrl(parsed.data.cancelUrl);
    if (!check.ok) {
      return NextResponse.json({ code: check.code, error: check.message }, { status: check.status });
    }
  }

  const unitAmount = parsed.data.tier === "scale" ? 19900 : 4900;
  const form = new URLSearchParams({
    mode: "subscription",
    "line_items[0][price_data][currency]": "usd",
    "line_items[0][price_data][product_data][name]": `OmniAgent Matrix ${parsed.data.tier.toUpperCase()}`,
    "line_items[0][price_data][unit_amount]": String(unitAmount),
    "line_items[0][price_data][recurring][interval]": "month",
    "line_items[0][quantity]": "1",
    client_reference_id: operator.userId,
    "metadata[userId]": operator.userId,
    "metadata[tier]": parsed.data.tier,
    success_url: parsed.data.successUrl ?? defaultSuccess,
    cancel_url: parsed.data.cancelUrl ?? defaultCancel,
  });

  const stripeRes = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${stripeSecret}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: form.toString(),
    signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
    redirect: "error",
  });

  const rawJson: unknown = await stripeRes.json();
  if (!stripeRes.ok || rawJson === null || typeof rawJson !== "object") {
    return NextResponse.json(
      { code: "STRIPE_API_ERROR", error: "Stripe checkout creation failed." },
      { status: 502 },
    );
  }

  const idVal = "id" in rawJson ? rawJson.id : undefined;
  const urlVal = "url" in rawJson ? rawJson.url : undefined;
  const validated = StripeCheckoutApiResponseSchema.safeParse({ id: idVal, url: urlVal });
  if (!validated.success) {
    return NextResponse.json(
      { code: "STRIPE_RESPONSE_INVALID", error: "Unexpected response schema from Stripe." },
      { status: 502 },
    );
  }

  return NextResponse.json({ checkout: validated.data });
}
