import { z } from "zod";
import { ActionTypeSchema, BillingTierSchema, ExecutionModeSchema } from "./schemas.ts";

export const ClientOperatorSchema = z
  .object({
    userId: z.string(),
    email: z.string(),
    name: z.string(),
  })
  .strict();

export const ClientBillingSchema = z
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

export const ClientActionSchema = z
  .object({
    id: z.string(),
    userId: z.string(),
    agentId: z.string(),
    executionMode: ExecutionModeSchema,
    actionType: ActionTypeSchema,
    targetUrl: z.string().nullable(),
    payload: z.record(z.string(), z.unknown()),
    diffSummary: z.record(z.string(), z.unknown()),
    riskScore: z.number().int(),
    maxCostCents: z.number().int(),
    escrowCents: z.number().int(),
    status: z.enum(["pending", "committed", "aborted", "expired"]),
    recorderSlug: z.string().nullable(),
    expiresAt: z.string(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .strict();

export const ClientRecorderSchema = z
  .object({
    slug: z.string(),
    userId: z.string(),
    actionId: z.string(),
    title: z.string(),
    mode: ExecutionModeSchema,
    redactedDiff: z.record(z.string(), z.unknown()),
    sanitizedLinks: z.array(z.string()),
    status: z.enum(["pending", "committed", "aborted", "expired"]),
    createdAt: z.string(),
  })
  .strict();

export const ClientHealthSchema = z
  .object({
    ok: z.boolean(),
    service: z.string(),
    dbMode: z.enum(["neon", "memory"]),
    previewOperatorEnabled: z.boolean(),
  })
  .strict();

export const ClientStateResponseSchema = z
  .object({
    operator: ClientOperatorSchema,
    billing: ClientBillingSchema,
    actions: z.array(ClientActionSchema),
    recorders: z.array(ClientRecorderSchema),
    previewOperatorEnabled: z.boolean(),
  })
  .strict();

export const ClientProposeResponseSchema = z
  .object({
    action: ClientActionSchema,
    diff: z.record(z.string(), z.unknown()),
    billing: ClientBillingSchema,
  })
  .strict();

export const ClientDecisionResponseSchema = z
  .object({
    action: ClientActionSchema,
    billing: ClientBillingSchema,
    snapshot: ClientRecorderSchema,
  })
  .strict();

export const ClientKillSwitchResponseSchema = z
  .object({
    billing: ClientBillingSchema,
    reason: z.string().nullable(),
  })
  .strict();

export const ClientCheckoutResponseSchema = z
  .object({
    checkout: z
      .object({
        id: z.string(),
        url: z.string().nullable().optional(),
      })
      .strict(),
  })
  .strict();

export const ClientErrorSchema = z
  .object({
    code: z.string().optional(),
    error: z.string().optional(),
    message: z.string().optional(),
  })
  .strict();

export type ClientOperator = z.infer<typeof ClientOperatorSchema>;
export type ClientBilling = z.infer<typeof ClientBillingSchema>;
export type ClientAction = z.infer<typeof ClientActionSchema>;
export type ClientRecorder = z.infer<typeof ClientRecorderSchema>;
