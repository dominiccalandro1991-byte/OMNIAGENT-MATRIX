import { Pool } from "@neondatabase/serverless";
import { z } from "zod";
import { BillingTierSchema, ActionTypeSchema, ExecutionModeSchema, type BillingTier, type ActionType, type ExecutionMode } from "./schemas.ts";
import { redactSecrets } from "./redaction.ts";
import { sanitizeDisplayHref } from "./ssrf.ts";

export const ActionStatusSchema = z.enum(["pending", "committed", "aborted", "expired"]);
export type ActionStatus = z.infer<typeof ActionStatusSchema>;

export const UserBillingSchema = z
  .object({
    userId: z.string(),
    tier: BillingTierSchema,
    creditBalanceCents: z.number().int(),
    stripeCustomerId: z.string().nullable(),
    stripeSubscriptionId: z.string().nullable(),
    globalKillSwitch: z.boolean(),
    updatedAt: z.string(),
  })
  .strict();
export type UserBilling = z.infer<typeof UserBillingSchema>;

export const AgentActionRecordSchema = z
  .object({
    id: z.string(),
    userId: z.string(),
    agentId: z.string(),
    executionMode: ExecutionModeSchema,
    actionType: ActionTypeSchema,
    targetUrl: z.string().nullable(),
    payload: z.record(z.string(), z.unknown()),
    diffSummary: z.record(z.string(), z.unknown()),
    riskScore: z.number().int().min(0).max(100),
    maxCostCents: z.number().int().nonnegative(),
    escrowCents: z.number().int().nonnegative(),
    status: ActionStatusSchema,
    recorderSlug: z.string().nullable(),
    expiresAt: z.string(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .strict();
export type AgentActionRecord = z.infer<typeof AgentActionRecordSchema>;

export const FlightRecorderSnapshotSchema = z
  .object({
    slug: z.string(),
    userId: z.string(),
    actionId: z.string(),
    title: z.string(),
    mode: ExecutionModeSchema,
    redactedDiff: z.record(z.string(), z.unknown()),
    sanitizedLinks: z.array(z.string()),
    status: ActionStatusSchema,
    createdAt: z.string(),
  })
  .strict();
export type FlightRecorderSnapshot = z.infer<typeof FlightRecorderSnapshotSchema>;

const DbUserBillingRowSchema = z
  .object({
    user_id: z.string(),
    tier: BillingTierSchema,
    credit_balance_cents: z.union([z.number(), z.string()]).transform((v) => Number(v)),
    stripe_customer_id: z.string().nullable(),
    stripe_subscription_id: z.string().nullable(),
    global_kill_switch: z.boolean(),
    updated_at: z.union([z.string(), z.date()]).transform((v) => (v instanceof Date ? v.toISOString() : v)),
  })
  .strict();

const DbAgentActionRowSchema = z
  .object({
    id: z.string(),
    user_id: z.string(),
    agent_id: z.string(),
    execution_mode: ExecutionModeSchema,
    action_type: ActionTypeSchema,
    target_url: z.string().nullable(),
    payload: z.record(z.string(), z.unknown()),
    diff_summary: z.record(z.string(), z.unknown()),
    risk_score: z.union([z.number(), z.string()]).transform((v) => Number(v)),
    max_cost_cents: z.union([z.number(), z.string()]).transform((v) => Number(v)),
    escrow_cents: z.union([z.number(), z.string()]).transform((v) => Number(v)),
    status: ActionStatusSchema,
    recorder_slug: z.string().nullable(),
    expires_at: z.union([z.string(), z.date()]).transform((v) => (v instanceof Date ? v.toISOString() : v)),
    created_at: z.union([z.string(), z.date()]).transform((v) => (v instanceof Date ? v.toISOString() : v)),
    updated_at: z.union([z.string(), z.date()]).transform((v) => (v instanceof Date ? v.toISOString() : v)),
  })
  .strict();

const DbFlightRecorderRowSchema = z
  .object({
    slug: z.string(),
    user_id: z.string(),
    action_id: z.string(),
    title: z.string(),
    mode: ExecutionModeSchema,
    redacted_diff: z.record(z.string(), z.unknown()),
    sanitized_links: z.array(z.string()),
    status: ActionStatusSchema,
    created_at: z.union([z.string(), z.date()]).transform((v) => (v instanceof Date ? v.toISOString() : v)),
  })
  .strict();

function rowToBilling(raw: unknown): UserBilling {
  const row = DbUserBillingRowSchema.parse(raw);
  return {
    userId: row.user_id,
    tier: row.tier,
    creditBalanceCents: Math.trunc(row.credit_balance_cents),
    stripeCustomerId: row.stripe_customer_id,
    stripeSubscriptionId: row.stripe_subscription_id,
    globalKillSwitch: row.global_kill_switch,
    updatedAt: row.updated_at,
  };
}

function rowToAction(raw: unknown): AgentActionRecord {
  const row = DbAgentActionRowSchema.parse(raw);
  return {
    id: row.id,
    userId: row.user_id,
    agentId: row.agent_id,
    executionMode: row.execution_mode,
    actionType: row.action_type,
    targetUrl: row.target_url,
    payload: row.payload,
    diffSummary: row.diff_summary,
    riskScore: Math.trunc(row.risk_score),
    maxCostCents: Math.trunc(row.max_cost_cents),
    escrowCents: Math.trunc(row.escrow_cents),
    status: row.status,
    recorderSlug: row.recorder_slug,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToRecorder(raw: unknown): FlightRecorderSnapshot {
  const row = DbFlightRecorderRowSchema.parse(raw);
  return {
    slug: row.slug,
    userId: row.user_id,
    actionId: row.action_id,
    title: row.title,
    mode: row.mode,
    redactedDiff: row.redacted_diff,
    sanitizedLinks: row.sanitized_links.filter((href) => sanitizeDisplayHref(href) !== null),
    status: row.status,
    createdAt: row.created_at,
  };
}

let cachedPool: Pool | null = null;
let migrationsPromise: Promise<void> | null = null;

export function getNeonPool(): Pool | null {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) return null;
  if (!cachedPool) {
    cachedPool = new Pool({ connectionString: url });
  }
  return cachedPool;
}

export async function ensureNeonMigrations(): Promise<void> {
  const pool = getNeonPool();
  if (!pool) return;
  if (migrationsPromise) return migrationsPromise;

  migrationsPromise = (async () => {
    const client = await pool.connect();
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS "user" (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          email TEXT NOT NULL UNIQUE,
          "emailVerified" BOOLEAN NOT NULL DEFAULT FALSE,
          image TEXT,
          "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS "session" (
          id TEXT PRIMARY KEY,
          "expiresAt" TIMESTAMPTZ NOT NULL,
          token TEXT NOT NULL UNIQUE,
          "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          "ipAddress" TEXT,
          "userAgent" TEXT,
          "userId" TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE
        );
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS "account" (
          id TEXT PRIMARY KEY,
          "accountId" TEXT NOT NULL,
          "providerId" TEXT NOT NULL,
          "userId" TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
          "accessToken" TEXT,
          "refreshToken" TEXT,
          "idToken" TEXT,
          "accessTokenExpiresAt" TIMESTAMPTZ,
          "refreshTokenExpiresAt" TIMESTAMPTZ,
          scope TEXT,
          password TEXT,
          "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS "verification" (
          id TEXT PRIMARY KEY,
          identifier TEXT NOT NULL,
          value TEXT NOT NULL,
          "expiresAt" TIMESTAMPTZ NOT NULL,
          "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS user_billing (
          user_id TEXT PRIMARY KEY,
          tier TEXT NOT NULL DEFAULT 'paper',
          credit_balance_cents INTEGER NOT NULL DEFAULT 0,
          stripe_customer_id TEXT,
          stripe_subscription_id TEXT,
          global_kill_switch BOOLEAN NOT NULL DEFAULT FALSE,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
      await client.query(`ALTER TABLE user_billing ADD COLUMN IF NOT EXISTS global_kill_switch BOOLEAN NOT NULL DEFAULT FALSE;`);
      await client.query(`ALTER TABLE user_billing ADD COLUMN IF NOT EXISTS credit_balance_cents INTEGER NOT NULL DEFAULT 0;`);

      await client.query(`
        CREATE TABLE IF NOT EXISTS stripe_webhook_events (
          stripe_event_id TEXT PRIMARY KEY,
          event_type TEXT NOT NULL,
          payload JSONB NOT NULL DEFAULT '{}'::jsonb,
          processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);

      await client.query(`
        CREATE TABLE IF NOT EXISTS agent_action_queue (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          agent_id TEXT NOT NULL,
          execution_mode TEXT NOT NULL,
          action_type TEXT NOT NULL,
          target_url TEXT,
          payload JSONB NOT NULL DEFAULT '{}'::jsonb,
          diff_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
          risk_score INTEGER NOT NULL DEFAULT 0,
          max_cost_cents INTEGER NOT NULL DEFAULT 0,
          escrow_cents INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'pending',
          recorder_slug TEXT,
          expires_at TIMESTAMPTZ NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
      await client.query(`ALTER TABLE agent_action_queue ADD COLUMN IF NOT EXISTS recorder_slug TEXT;`);

      await client.query(`
        CREATE TABLE IF NOT EXISTS flight_recorder_snapshots (
          slug TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          action_id TEXT NOT NULL,
          title TEXT NOT NULL,
          mode TEXT NOT NULL,
          redacted_diff JSONB NOT NULL DEFAULT '{}'::jsonb,
          sanitized_links JSONB NOT NULL DEFAULT '[]'::jsonb,
          status TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);

      await client.query(
        `INSERT INTO flight_recorder_snapshots (slug, user_id, action_id, title, mode, redacted_diff, sanitized_links, status)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8)
         ON CONFLICT (slug) DO NOTHING`,
        [
          "demo-rebalance-01",
          "system_demo",
          "act_demo_01",
          "Counterfactual Treasury Sweep Dry-Run",
          "paper",
          JSON.stringify({
            agentId: "ag_treasury_01",
            actionType: "ledger.transfer",
            riskScore: 18,
            reversible: true,
            apiKey: "[REDACTED]",
            projectedDeltaCents: -2500,
          }),
          JSON.stringify(["https://status.stripe.com", "https://docs.omniagent.example/audit"]),
          "committed",
        ],
      );
    } finally {
      client.release();
    }
  })().catch((err) => {
    migrationsPromise = null;
    throw err;
  });

  return migrationsPromise;
}

interface MemoryStoreState {
  billing: Map<string, UserBilling>;
  stripeEvents: Set<string>;
  actions: Map<string, AgentActionRecord>;
  recorders: Map<string, FlightRecorderSnapshot>;
  txChain: Promise<unknown>;
}

const DEMO_SNAPSHOT: FlightRecorderSnapshot = {
  slug: "demo-rebalance-01",
  userId: "system_demo",
  actionId: "act_demo_01",
  title: "Counterfactual Treasury Sweep Dry-Run",
  mode: "paper",
  redactedDiff: {
    agentId: "ag_treasury_01",
    actionType: "ledger.transfer",
    riskScore: 18,
    reversible: true,
    apiKey: "[REDACTED]",
    projectedDeltaCents: -2500,
  },
  sanitizedLinks: ["https://status.stripe.com", "https://docs.omniagent.example/audit"],
  status: "committed",
  createdAt: new Date("2026-09-22T12:00:00.000Z").toISOString(),
};

function getMemoryStore(): MemoryStoreState {
  const g = globalThis as { __omniMemoryStore?: MemoryStoreState };
  if (!g.__omniMemoryStore) {
    const recorders = new Map<string, FlightRecorderSnapshot>();
    recorders.set(DEMO_SNAPSHOT.slug, DEMO_SNAPSHOT);
    g.__omniMemoryStore = {
      billing: new Map<string, UserBilling>(),
      stripeEvents: new Set<string>(),
      actions: new Map<string, AgentActionRecord>(),
      recorders,
      txChain: Promise.resolve(),
    };
  }
  return g.__omniMemoryStore;
}

async function withMemoryTx<T>(fn: (store: MemoryStoreState) => Promise<T>): Promise<T> {
  const store = getMemoryStore();
  const next = store.txChain.then(() => fn(store));
  store.txChain = next.catch(() => undefined);
  return next;
}

export async function getOrCreateUserBilling(userId: string): Promise<UserBilling> {
  const pool = getNeonPool();
  if (!pool) {
    return withMemoryTx(async (store) => {
      const existing = store.billing.get(userId);
      if (existing) return existing;
      const fresh: UserBilling = {
        userId,
        tier: "paper",
        creditBalanceCents: 0,
        stripeCustomerId: null,
        stripeSubscriptionId: null,
        globalKillSwitch: false,
        updatedAt: new Date().toISOString(),
      };
      store.billing.set(userId, fresh);
      return fresh;
    });
  }

  await ensureNeonMigrations();
  await pool.query(
    `INSERT INTO user_billing (user_id, tier, credit_balance_cents, global_kill_switch)
     VALUES ($1, 'paper', 0, FALSE)
     ON CONFLICT (user_id) DO NOTHING`,
    [userId],
  );
  const res = await pool.query(`SELECT * FROM user_billing WHERE user_id = $1`, [userId]);
  return rowToBilling(res.rows[0]);
}

export async function setGlobalKillSwitch(userId: string, enabled: boolean): Promise<UserBilling> {
  const pool = getNeonPool();
  if (!pool) {
    return withMemoryTx(async (store) => {
      const current = store.billing.get(userId) ?? {
        userId,
        tier: "paper" as const,
        creditBalanceCents: 0,
        stripeCustomerId: null,
        stripeSubscriptionId: null,
        globalKillSwitch: false,
        updatedAt: new Date().toISOString(),
      };
      const updated: UserBilling = {
        ...current,
        globalKillSwitch: enabled,
        updatedAt: new Date().toISOString(),
      };
      store.billing.set(userId, updated);
      if (enabled) {
        for (const [id, act] of store.actions.entries()) {
          if (act.userId === userId && act.status === "pending" && act.executionMode === "live") {
            store.actions.set(id, {
              ...act,
              status: "aborted",
              updatedAt: new Date().toISOString(),
            });
          }
        }
      }
      return updated;
    });
  }

  await ensureNeonMigrations();
  await getOrCreateUserBilling(userId);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const res = await client.query(
      `UPDATE user_billing SET global_kill_switch = $1, updated_at = NOW() WHERE user_id = $2 RETURNING *`,
      [enabled, userId],
    );
    if (enabled) {
      await client.query(
        `UPDATE agent_action_queue
         SET status = 'aborted', updated_at = NOW()
         WHERE user_id = $1 AND status = 'pending' AND execution_mode = 'live'`,
        [userId],
      );
    }
    await client.query("COMMIT");
    return rowToBilling(res.rows[0]);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function enqueueAction(input: {
  id: string;
  userId: string;
  agentId: string;
  executionMode: ExecutionMode;
  actionType: ActionType;
  targetUrl: string | null;
  payload: Record<string, unknown>;
  diffSummary: Record<string, unknown>;
  riskScore: number;
  maxCostCents: number;
  escrowCents: number;
  expiresAt: string;
}): Promise<AgentActionRecord> {
  const now = new Date().toISOString();
  const pool = getNeonPool();
  if (!pool) {
    return withMemoryTx(async (store) => {
      const record: AgentActionRecord = {
        ...input,
        status: "pending",
        recorderSlug: null,
        createdAt: now,
        updatedAt: now,
      };
      store.actions.set(record.id, record);
      return record;
    });
  }

  await ensureNeonMigrations();
  const res = await pool.query(
    `INSERT INTO agent_action_queue (
      id, user_id, agent_id, execution_mode, action_type, target_url,
      payload, diff_summary, risk_score, max_cost_cents, escrow_cents,
      status, expires_at, created_at, updated_at
    ) VALUES (
      $1, $2, $3, $4, $5, $6,
      $7::jsonb, $8::jsonb, $9, $10, $11,
      'pending', $12::timestamptz, NOW(), NOW()
    ) RETURNING *`,
    [
      input.id,
      input.userId,
      input.agentId,
      input.executionMode,
      input.actionType,
      input.targetUrl,
      JSON.stringify(input.payload),
      JSON.stringify(input.diffSummary),
      input.riskScore,
      input.maxCostCents,
      input.escrowCents,
      input.expiresAt,
    ],
  );
  return rowToAction(res.rows[0]);
}

export async function listUserActions(userId: string): Promise<AgentActionRecord[]> {
  const nowMs = Date.now();
  const pool = getNeonPool();
  if (!pool) {
    return withMemoryTx(async (store) => {
      const list: AgentActionRecord[] = [];
      for (const [id, act] of store.actions.entries()) {
        if (act.userId !== userId) continue;
        if (act.status === "pending" && Date.parse(act.expiresAt) <= nowMs) {
          const expired: AgentActionRecord = {
            ...act,
            status: "expired",
            updatedAt: new Date(nowMs).toISOString(),
          };
          store.actions.set(id, expired);
          list.push(expired);
        } else {
          list.push(act);
        }
      }
      return list.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, 50);
    });
  }

  await ensureNeonMigrations();
  await pool.query(
    `UPDATE agent_action_queue
     SET status = 'expired', updated_at = NOW()
     WHERE user_id = $1 AND status = 'pending' AND expires_at <= NOW()`,
    [userId],
  );
  const res = await pool.query(
    `SELECT * FROM agent_action_queue WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50`,
    [userId],
  );
  return res.rows.map((r) => rowToAction(r));
}

export type ResolveDecisionResult =
  | { ok: true; action: AgentActionRecord; billing: UserBilling; snapshot: FlightRecorderSnapshot }
  | { ok: false; status: number; code: string; message: string };

function buildRedactedSnapshot(action: AgentActionRecord, slug: string): FlightRecorderSnapshot {
  const safeLinks: string[] = [];
  if (action.targetUrl) {
    const sanitized = sanitizeDisplayHref(action.targetUrl);
    if (sanitized) safeLinks.push(sanitized);
  }
  const redactedRaw = redactSecrets({
    actionId: action.id,
    agentId: action.agentId,
    actionType: action.actionType,
    executionMode: action.executionMode,
    riskScore: action.riskScore,
    maxCostCents: action.maxCostCents,
    diffSummary: action.diffSummary,
    payload: action.payload,
  });
  const redactedRecord =
    redactedRaw !== null && typeof redactedRaw === "object" && !Array.isArray(redactedRaw)
      ? Object.fromEntries(Object.entries(redactedRaw))
      : { value: redactedRaw };

  return {
    slug,
    userId: action.userId,
    actionId: action.id,
    title: `${action.agentId} · ${action.actionType}`,
    mode: action.executionMode,
    redactedDiff: redactedRecord,
    sanitizedLinks: safeLinks,
    status: action.status,
    createdAt: new Date().toISOString(),
  };
}

export async function resolveActionDecisionAtomic(
  userId: string,
  actionId: string,
  decision: "commit" | "abort",
): Promise<ResolveDecisionResult> {
  const nowMs = Date.now();
  const slug = `rec_${actionId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32)}_${nowMs.toString(36)}`;
  const pool = getNeonPool();

  if (!pool) {
    return withMemoryTx(async (store) => {
      const action = store.actions.get(actionId);
      if (!action || action.userId !== userId) {
        return { ok: false, status: 404, code: "ACTION_NOT_FOUND", message: "Queued action not found." };
      }
      if (action.status !== "pending") {
        return {
          ok: false,
          status: 409,
          code: "ACTION_ALREADY_RESOLVED",
          message: `Action already ${action.status}. Concurrent decision rejected.`,
        };
      }
      if (Date.parse(action.expiresAt) <= nowMs) {
        const expired: AgentActionRecord = {
          ...action,
          status: "expired",
          updatedAt: new Date(nowMs).toISOString(),
        };
        store.actions.set(actionId, expired);
        return {
          ok: false,
          status: 409,
          code: "ACTION_EXPIRED",
          message: "Escrow action TTL expired before decision.",
        };
      }

      const billing = store.billing.get(userId) ?? {
        userId,
        tier: "paper" as const,
        creditBalanceCents: 0,
        stripeCustomerId: null,
        stripeSubscriptionId: null,
        globalKillSwitch: false,
        updatedAt: new Date(nowMs).toISOString(),
      };

      if (decision === "commit" && action.executionMode === "live") {
        if (billing.globalKillSwitch) {
          return {
            ok: false,
            status: 403,
            code: "KILL_SWITCH_ACTIVE",
            message: "Global kill switch is active; live commit blocked.",
          };
        }
        if (billing.tier !== "pro" && billing.tier !== "scale") {
          return {
            ok: false,
            status: 403,
            code: "LIVE_TIER_REQUIRED",
            message: "Live mode requires pro or scale tier.",
          };
        }
        if (billing.creditBalanceCents < action.escrowCents) {
          return {
            ok: false,
            status: 403,
            code: "INSUFFICIENT_CREDITS",
            message: "Insufficient credit balance for live escrow commit.",
          };
        }
      }

      const nextStatus: ActionStatus = decision === "commit" ? "committed" : "aborted";
      const updatedBilling: UserBilling =
        decision === "commit" && action.executionMode === "live"
          ? {
              ...billing,
              creditBalanceCents: billing.creditBalanceCents - action.escrowCents,
              updatedAt: new Date(nowMs).toISOString(),
            }
          : billing;
      store.billing.set(userId, updatedBilling);

      const updatedAction: AgentActionRecord = {
        ...action,
        status: nextStatus,
        recorderSlug: slug,
        updatedAt: new Date(nowMs).toISOString(),
      };
      store.actions.set(actionId, updatedAction);

      const snapshot = buildRedactedSnapshot(updatedAction, slug);
      store.recorders.set(snapshot.slug, snapshot);

      return { ok: true, action: updatedAction, billing: updatedBilling, snapshot };
    });
  }

  await ensureNeonMigrations();
  await getOrCreateUserBilling(userId);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const lockRes = await client.query(
      `SELECT * FROM agent_action_queue WHERE id = $1 AND user_id = $2 FOR UPDATE`,
      [actionId, userId],
    );
    if (lockRes.rows.length === 0) {
      await client.query("ROLLBACK");
      return { ok: false, status: 404, code: "ACTION_NOT_FOUND", message: "Queued action not found." };
    }
    const action = rowToAction(lockRes.rows[0]);
    if (action.status !== "pending") {
      await client.query("ROLLBACK");
      return {
        ok: false,
        status: 409,
        code: "ACTION_ALREADY_RESOLVED",
        message: `Action already ${action.status}. Concurrent decision rejected.`,
      };
    }
    if (Date.parse(action.expiresAt) <= nowMs) {
      await client.query(
        `UPDATE agent_action_queue SET status = 'expired', updated_at = NOW() WHERE id = $1`,
        [actionId],
      );
      await client.query("COMMIT");
      return {
        ok: false,
        status: 409,
        code: "ACTION_EXPIRED",
        message: "Escrow action TTL expired before decision.",
      };
    }

    const billLock = await client.query(
      `SELECT * FROM user_billing WHERE user_id = $1 FOR UPDATE`,
      [userId],
    );
    let billing = rowToBilling(billLock.rows[0]);

    if (decision === "commit" && action.executionMode === "live") {
      if (billing.globalKillSwitch) {
        await client.query("ROLLBACK");
        return {
          ok: false,
          status: 403,
          code: "KILL_SWITCH_ACTIVE",
          message: "Global kill switch is active; live commit blocked.",
        };
      }
      if (billing.tier !== "pro" && billing.tier !== "scale") {
        await client.query("ROLLBACK");
        return {
          ok: false,
          status: 403,
          code: "LIVE_TIER_REQUIRED",
          message: "Live mode requires pro or scale tier.",
        };
      }
      if (billing.creditBalanceCents < action.escrowCents) {
        await client.query("ROLLBACK");
        return {
          ok: false,
          status: 403,
          code: "INSUFFICIENT_CREDITS",
          message: "Insufficient credit balance for live escrow commit.",
        };
      }
      const billUpdate = await client.query(
        `UPDATE user_billing
         SET credit_balance_cents = credit_balance_cents - $1, updated_at = NOW()
         WHERE user_id = $2
         RETURNING *`,
        [action.escrowCents, userId],
      );
      billing = rowToBilling(billUpdate.rows[0]);
    }

    const nextStatus: ActionStatus = decision === "commit" ? "committed" : "aborted";
    const actUpdate = await client.query(
      `UPDATE agent_action_queue
       SET status = $1, recorder_slug = $2, updated_at = NOW()
       WHERE id = $3 AND user_id = $4 AND status = 'pending'
       RETURNING *`,
      [nextStatus, slug, actionId, userId],
    );
    if (actUpdate.rows.length === 0) {
      await client.query("ROLLBACK");
      return {
        ok: false,
        status: 409,
        code: "ACTION_ALREADY_RESOLVED",
        message: "Concurrent decision conflict.",
      };
    }
    const updatedAction = rowToAction(actUpdate.rows[0]);
    const snapshot = buildRedactedSnapshot(updatedAction, slug);

    await client.query(
      `INSERT INTO flight_recorder_snapshots (
        slug, user_id, action_id, title, mode, redacted_diff, sanitized_links, status
      ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8)`,
      [
        snapshot.slug,
        snapshot.userId,
        snapshot.actionId,
        snapshot.title,
        snapshot.mode,
        JSON.stringify(snapshot.redactedDiff),
        JSON.stringify(snapshot.sanitizedLinks),
        snapshot.status,
      ],
    );

    await client.query("COMMIT");
    return { ok: true, action: updatedAction, billing, snapshot };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function getFlightRecorderBySlug(slug: string): Promise<FlightRecorderSnapshot | null> {
  const pool = getNeonPool();
  if (!pool) {
    return withMemoryTx(async (store) => store.recorders.get(slug) ?? null);
  }
  await ensureNeonMigrations();
  const res = await pool.query(`SELECT * FROM flight_recorder_snapshots WHERE slug = $1`, [slug]);
  if (res.rows.length === 0) return null;
  return rowToRecorder(res.rows[0]);
}

export async function listUserFlightRecorders(userId: string): Promise<FlightRecorderSnapshot[]> {
  const pool = getNeonPool();
  if (!pool) {
    return withMemoryTx(async (store) => {
      const items: FlightRecorderSnapshot[] = [];
      for (const rec of store.recorders.values()) {
        if (rec.userId === userId || rec.userId === "system_demo") {
          items.push(rec);
        }
      }
      return items.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, 20);
    });
  }
  await ensureNeonMigrations();
  const res = await pool.query(
    `SELECT * FROM flight_recorder_snapshots
     WHERE user_id = $1 OR user_id = 'system_demo'
     ORDER BY created_at DESC LIMIT 20`,
    [userId],
  );
  return res.rows.map((r) => rowToRecorder(r));
}

export async function applyStripeWebhookIdempotent(params: {
  stripeEventId: string;
  eventType: string;
  payload: Record<string, unknown>;
  userId?: string;
  tier?: BillingTier;
  addCreditsCents?: number;
  stripeCustomerId?: string | null;
  stripeSubscriptionId?: string | null;
}): Promise<{ duplicate: boolean }> {
  const pool = getNeonPool();
  if (!pool) {
    return withMemoryTx(async (store) => {
      if (store.stripeEvents.has(params.stripeEventId)) {
        return { duplicate: true };
      }
      store.stripeEvents.add(params.stripeEventId);
      if (params.userId) {
        const current = store.billing.get(params.userId) ?? {
          userId: params.userId,
          tier: "paper" as const,
          creditBalanceCents: 0,
          stripeCustomerId: null,
          stripeSubscriptionId: null,
          globalKillSwitch: false,
          updatedAt: new Date().toISOString(),
        };
        store.billing.set(params.userId, {
          ...current,
          tier: params.tier ?? current.tier,
          creditBalanceCents: current.creditBalanceCents + (params.addCreditsCents ?? 0),
          stripeCustomerId: params.stripeCustomerId ?? current.stripeCustomerId,
          stripeSubscriptionId: params.stripeSubscriptionId ?? current.stripeSubscriptionId,
          updatedAt: new Date().toISOString(),
        });
      }
      return { duplicate: false };
    });
  }

  await ensureNeonMigrations();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const inserted = await client.query(
      `INSERT INTO stripe_webhook_events (stripe_event_id, event_type, payload)
       VALUES ($1, $2, $3::jsonb)
       ON CONFLICT (stripe_event_id) DO NOTHING
       RETURNING stripe_event_id`,
      [params.stripeEventId, params.eventType, JSON.stringify(params.payload)],
    );
    if (inserted.rows.length === 0) {
      await client.query("ROLLBACK");
      return { duplicate: true };
    }
    if (params.userId) {
      await client.query(
        `INSERT INTO user_billing (user_id, tier, credit_balance_cents, stripe_customer_id, stripe_subscription_id)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (user_id) DO UPDATE SET
           tier = COALESCE($2, user_billing.tier),
           credit_balance_cents = user_billing.credit_balance_cents + $3,
           stripe_customer_id = COALESCE($4, user_billing.stripe_customer_id),
           stripe_subscription_id = COALESCE($5, user_billing.stripe_subscription_id),
           updated_at = NOW()`,
        [
          params.userId,
          params.tier ?? "paper",
          params.addCreditsCents ?? 0,
          params.stripeCustomerId ?? null,
          params.stripeSubscriptionId ?? null,
        ],
      );
    }
    await client.query("COMMIT");
    return { duplicate: false };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function seedBillingForTestOrPreview(
  userId: string,
  patch: Partial<Pick<UserBilling, "tier" | "creditBalanceCents" | "globalKillSwitch">>,
): Promise<UserBilling> {
  const pool = getNeonPool();
  if (!pool) {
    return withMemoryTx(async (store) => {
      const current = store.billing.get(userId) ?? {
        userId,
        tier: "paper" as const,
        creditBalanceCents: 0,
        stripeCustomerId: null,
        stripeSubscriptionId: null,
        globalKillSwitch: false,
        updatedAt: new Date().toISOString(),
      };
      const updated: UserBilling = {
        ...current,
        tier: patch.tier ?? current.tier,
        creditBalanceCents: patch.creditBalanceCents ?? current.creditBalanceCents,
        globalKillSwitch: patch.globalKillSwitch ?? current.globalKillSwitch,
        updatedAt: new Date().toISOString(),
      };
      store.billing.set(userId, updated);
      return updated;
    });
  }

  await ensureNeonMigrations();
  await getOrCreateUserBilling(userId);
  const res = await pool.query(
    `UPDATE user_billing SET
       tier = COALESCE($1, tier),
       credit_balance_cents = COALESCE($2, credit_balance_cents),
       global_kill_switch = COALESCE($3, global_kill_switch),
       updated_at = NOW()
     WHERE user_id = $4 RETURNING *`,
    [patch.tier ?? null, patch.creditBalanceCents ?? null, patch.globalKillSwitch ?? null, userId],
  );
  return rowToBilling(res.rows[0]);
}
