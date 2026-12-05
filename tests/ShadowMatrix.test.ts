import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ProposeActionSchema,
  DecisionActionSchema,
  StripeWebhookEventSchema,
} from "../lib/schemas.ts";
import {
  MAX_CONCURRENCY,
  MAX_JSON_DEPTH,
  mapWithConcurrency,
  measureJsonDepth,
  parseStrictJsonBody,
  readBoundedRawBody,
  verifySameOriginMutation,
} from "../lib/security.ts";
import { assertSafeOutboundUrl, isPrivateOrReservedIp, sanitizeDisplayHref } from "../lib/ssrf.ts";
import { redactSecrets } from "../lib/redaction.ts";
import { computeCounterfactualDiff, evaluateLiveExecutionGate } from "../lib/matrix.ts";
import {
  applyStripeWebhookIdempotent,
  enqueueAction,
  getFlightRecorderBySlug,
  resolveActionDecisionAtomic,
  seedBillingForTestOrPreview,
  setGlobalKillSwitch,
} from "../lib/db.ts";

describe("Nano Swarm v4.1 Zod .strict() & Bounded Resource Budgets", () => {
  it("rejects unknown extra fields via Zod .strict()", () => {
    const res = ProposeActionSchema.safeParse({
      agentId: "ag_1",
      actionType: "ledger.transfer",
      executionMode: "paper",
      maxCostCents: 100,
      payload: { amount: 10 },
      extraUnexpectedField: "reject-me",
    });
    assert.equal(res.success, false);

    const decRes = DecisionActionSchema.safeParse({
      actionId: "act_1",
      decision: "commit",
      bypassEscrow: true,
    });
    assert.equal(decRes.success, false);

    const stripeRes = StripeWebhookEventSchema.safeParse({
      id: "evt_1",
      type: "checkout.session.completed",
      livemode: false,
      created: 1700000000,
      data: { object: { id: "cs_1" } },
      injectedField: 123,
    });
    assert.equal(stripeRes.success, false);
  });

  it("enforces MAX_REQUEST_BYTES and MAX_JSON_DEPTH before validation", async () => {
    const bigReq = new Request("http://127.0.0.1:3000/api/matrix/propose", {
      method: "POST",
      body: JSON.stringify({ data: "x".repeat(2048) }),
    });
    const bounded = await readBoundedRawBody(bigReq, 512);
    assert.equal(bounded.ok, false);
    if (!bounded.ok) {
      assert.equal(bounded.status, 413);
    }

    let nested: Record<string, unknown> = { leaf: true };
    for (let i = 0; i < MAX_JSON_DEPTH + 4; i += 1) {
      nested = { child: nested };
    }
    assert.ok(measureJsonDepth(nested, MAX_JSON_DEPTH) > MAX_JSON_DEPTH);

    const deepReq = new Request("http://127.0.0.1:3000/api/matrix/propose", {
      method: "POST",
      body: JSON.stringify({
        agentId: "ag_1",
        actionType: "tool.execute",
        executionMode: "paper",
        maxCostCents: 0,
        payload: nested,
      }),
    });
    const parsedDeep = await parseStrictJsonBody(deepReq, ProposeActionSchema);
    assert.equal(parsedDeep.ok, false);
    if (!parsedDeep.ok) {
      assert.equal(parsedDeep.code, "JSON_DEPTH_EXCEEDED");
    }
  });

  it("enforces bounded concurrency via mapWithConcurrency", async () => {
    let inFlight = 0;
    let peak = 0;
    const inputs = Array.from({ length: 12 }, (_, i) => i + 1);
    const results = await mapWithConcurrency(inputs, 100, async (n) => {
      inFlight += 1;
      if (inFlight > peak) peak = inFlight;
      await new Promise((r) => setTimeout(r, 10));
      inFlight -= 1;
      return n * 2;
    });
    assert.equal(results.length, 12);
    assert.equal(results[0], 2);
    assert.equal(results[11], 24);
    assert.ok(peak <= MAX_CONCURRENCY);
  });
});

describe("Origin/CSRF, SSRF & Secret Redaction Hardening", () => {
  it("blocks cross-origin POST and accepts matching same-origin POST", () => {
    const cross = new Request("http://127.0.0.1:3000/api/matrix/propose", {
      method: "POST",
      headers: {
        host: "127.0.0.1:3000",
        origin: "https://evil.example",
      },
    });
    const crossCheck = verifySameOriginMutation(cross);
    assert.equal(crossCheck.ok, false);
    if (!crossCheck.ok) {
      assert.equal(crossCheck.status, 403);
    }

    const same = new Request("http://127.0.0.1:3000/api/matrix/propose", {
      method: "POST",
      headers: {
        host: "127.0.0.1:3000",
        origin: "http://127.0.0.1:3000",
      },
    });
    assert.equal(verifySameOriginMutation(same).ok, true);
  });

  it("blocks loopback, private, metadata IPs, non-HTTPS, and DNS rebinding", async () => {
    assert.equal(isPrivateOrReservedIp("127.0.0.1"), true);
    assert.equal(isPrivateOrReservedIp("169.254.169.254"), true);
    assert.equal(isPrivateOrReservedIp("::ffff:127.0.0.1"), true);
    assert.equal(isPrivateOrReservedIp("93.184.216.34"), false);

    const httpAttempt = await assertSafeOutboundUrl("http://example.com/hook");
    assert.equal(httpAttempt.ok, false);

    const loopbackAttempt = await assertSafeOutboundUrl("https://127.0.0.1/admin");
    assert.equal(loopbackAttempt.ok, false);
    if (!loopbackAttempt.ok) assert.equal(loopbackAttempt.status, 403);

    const metadataAttempt = await assertSafeOutboundUrl("https://169.254.169.254/latest/meta-data");
    assert.equal(metadataAttempt.ok, false);

    const rebindAttempt = await assertSafeOutboundUrl("https://rebind.example.com/hook", async () => [
      { address: "10.0.0.5", family: 4 },
    ]);
    assert.equal(rebindAttempt.ok, false);
    if (!rebindAttempt.ok) assert.equal(rebindAttempt.code, "SSRF_DNS_REBINDING_BLOCKED");

    const safeAttempt = await assertSafeOutboundUrl("https://api.example.com/hook", async () => [
      { address: "93.184.216.34", family: 4 },
    ]);
    assert.equal(safeAttempt.ok, true);

    assert.equal(sanitizeDisplayHref("javascript:alert(1)"), null);
    assert.equal(sanitizeDisplayHref("data:text/html,hi"), null);
    assert.equal(sanitizeDisplayHref("https://status.stripe.com"), "https://status.stripe.com/");
  });

  it("redacts secret keys and credential patterns recursively", () => {
    const redacted = redactSecrets({
      apiKey: "plain-secret-key",
      nested: {
        stripeToken: "sk_live_abcdefghijklmnop",
        note: "connect postgres://user:pass@db.neon.tech/app",
      },
      safeCount: 42,
    });
    assert.deepEqual(redacted, {
      apiKey: "[REDACTED]",
      nested: {
        stripeToken: "[REDACTED]",
        note: "connect [REDACTED]",
      },
      safeCount: 42,
    });
  });
});

describe("ShadowMatrix Gate, Atomic Escrow Double-Tap Race & Stripe Idempotency", () => {
  it("fails closed on paper->live escalation, kill switch, and low credits", () => {
    const paperBilling = {
      userId: "u_1",
      tier: "paper" as const,
      creditBalanceCents: 10_000,
      stripeCustomerId: null,
      stripeSubscriptionId: null,
      globalKillSwitch: false,
      updatedAt: new Date().toISOString(),
    };
    const g1 = evaluateLiveExecutionGate("live", 100, paperBilling);
    assert.equal(g1.allowed, false);
    if (!g1.allowed) assert.equal(g1.code, "LIVE_TIER_REQUIRED");

    const proKilled = { ...paperBilling, tier: "pro" as const, globalKillSwitch: true };
    const g2 = evaluateLiveExecutionGate("live", 100, proKilled);
    assert.equal(g2.allowed, false);
    if (!g2.allowed) assert.equal(g2.code, "KILL_SWITCH_ACTIVE");

    const proLowBal = { ...paperBilling, tier: "pro" as const, creditBalanceCents: 50 };
    const g3 = evaluateLiveExecutionGate("live", 100, proLowBal);
    assert.equal(g3.allowed, false);
    if (!g3.allowed) assert.equal(g3.code, "INSUFFICIENT_CREDITS");

    const proReady = { ...paperBilling, tier: "pro" as const, creditBalanceCents: 500 };
    assert.equal(evaluateLiveExecutionGate("live", 500, proReady).allowed, true);
  });

  it("enforces atomic escrow commit and returns 409 on concurrent double-tap race", async () => {
    const userId = "u_escrow_race";
    const billing = await seedBillingForTestOrPreview(userId, {
      tier: "pro",
      creditBalanceCents: 1000,
      globalKillSwitch: false,
    });

    const input = {
      agentId: "ag_race",
      actionType: "ledger.transfer" as const,
      executionMode: "live" as const,
      maxCostCents: 400,
      payload: { apiKey: "sk_live_secret1234567890", amount: 4 },
    };
    const diff = computeCounterfactualDiff(input, billing);
    const action = await enqueueAction({
      id: "act_race_01",
      userId,
      agentId: input.agentId,
      executionMode: input.executionMode,
      actionType: input.actionType,
      targetUrl: "https://api.example.com/commit",
      payload: input.payload,
      diffSummary: { ...diff },
      riskScore: diff.riskScore,
      maxCostCents: 400,
      escrowCents: 400,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });

    const [first, second] = await Promise.all([
      resolveActionDecisionAtomic(userId, action.id, "commit"),
      resolveActionDecisionAtomic(userId, action.id, "commit"),
    ]);

    const okCount = [first, second].filter((r) => r.ok).length;
    const conflictCount = [first, second].filter((r) => !r.ok && r.status === 409).length;
    assert.equal(okCount, 1);
    assert.equal(conflictCount, 1);

    const winner = first.ok ? first : second;
    assert.equal(winner.ok, true);
    if (winner.ok) {
      assert.equal(winner.billing.creditBalanceCents, 600);
      const snapshot = await getFlightRecorderBySlug(winner.snapshot.slug);
      assert.ok(snapshot !== null);
      assert.equal(JSON.stringify(snapshot.redactedDiff).includes("sk_live_secret"), false);
    }
  });

  it("halts live pending actions on kill switch and deduplicates stripe events", async () => {
    const userId = "u_kill_stripe";
    await seedBillingForTestOrPreview(userId, {
      tier: "scale",
      creditBalanceCents: 2000,
      globalKillSwitch: false,
    });

    await enqueueAction({
      id: "act_kill_01",
      userId,
      agentId: "ag_k",
      executionMode: "live",
      actionType: "market.order",
      targetUrl: null,
      payload: { qty: 1 },
      diffSummary: { riskScore: 65 },
      riskScore: 65,
      maxCostCents: 300,
      escrowCents: 300,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });

    const haltedBilling = await setGlobalKillSwitch(userId, true);
    assert.equal(haltedBilling.globalKillSwitch, true);

    const abortAttempt = await resolveActionDecisionAtomic(userId, "act_kill_01", "commit");
    assert.equal(abortAttempt.ok, false);
    if (!abortAttempt.ok) assert.equal(abortAttempt.status, 409);

    const firstWebhook = await applyStripeWebhookIdempotent({
      stripeEventId: "evt_idem_1",
      eventType: "checkout.session.completed",
      payload: { ok: true },
      userId,
      tier: "scale",
      addCreditsCents: 500,
    });
    assert.equal(firstWebhook.duplicate, false);

    const dupWebhook = await applyStripeWebhookIdempotent({
      stripeEventId: "evt_idem_1",
      eventType: "checkout.session.completed",
      payload: { ok: true },
      userId,
      tier: "scale",
      addCreditsCents: 500,
    });
    assert.equal(dupWebhook.duplicate, true);
  });
});
