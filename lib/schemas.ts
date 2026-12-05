import { z } from "zod";

export const ExecutionModeSchema = z.enum(["paper", "live"]);
export type ExecutionMode = z.infer<typeof ExecutionModeSchema>;

export const BillingTierSchema = z.enum(["paper", "pro", "scale"]);
export type BillingTier = z.infer<typeof BillingTierSchema>;

export const ActionTypeSchema = z.enum([
  "http.dispatch",
  "ledger.transfer",
  "market.order",
  "tool.execute",
]);
export type ActionType = z.infer<typeof ActionTypeSchema>;

export const ProposeActionSchema = z
  .object({
    agentId: z.string().trim().min(1).max(128),
    actionType: ActionTypeSchema,
    executionMode: ExecutionModeSchema,
    targetUrl: z.string().trim().url().max(2048).optional(),
    maxCostCents: z.number().int().min(0).max(10_000_000),
    payload: z.record(z.string(), z.unknown()),
    ttlSeconds: z.number().int().min(30).max(86_400).optional(),
  })
  .strict();
export type ProposeActionInput = z.infer<typeof ProposeActionSchema>;

export const DecisionActionSchema = z
  .object({
    actionId: z.string().trim().min(1).max(128),
    decision: z.enum(["commit", "abort"]),
  })
  .strict();
export type DecisionActionInput = z.infer<typeof DecisionActionSchema>;

export const KillSwitchSchema = z
  .object({
    enabled: z.boolean(),
    reason: z.string().trim().min(1).max(500).optional(),
  })
  .strict();
export type KillSwitchInput = z.infer<typeof KillSwitchSchema>;

export const CheckoutRequestSchema = z
  .object({
    tier: z.enum(["pro", "scale"]),
    successUrl: z.string().trim().url().max(2048).optional(),
    cancelUrl: z.string().trim().url().max(2048).optional(),
  })
  .strict();
export type CheckoutRequestInput = z.infer<typeof CheckoutRequestSchema>;

export const StripeCheckoutApiResponseSchema = z
  .object({
    id: z.string().min(1),
    url: z.string().url().nullable().optional(),
  })
  .strict();
export type StripeCheckoutApiResponse = z.infer<typeof StripeCheckoutApiResponseSchema>;

export const StripeWebhookEventSchema = z
  .object({
    id: z.string().min(1),
    type: z.string().min(1),
    livemode: z.boolean(),
    created: z.number().int().nonnegative(),
    object: z.string().optional(),
    api_version: z.string().nullable().optional(),
    pending_webhooks: z.number().int().nonnegative().optional(),
    request: z
      .object({
        id: z.string().nullable().optional(),
        idempotency_key: z.string().nullable().optional(),
      })
      .strict()
      .nullable()
      .optional(),
    account: z.string().optional(),
    data: z
      .object({
        object: z
          .object({
            id: z.string().optional(),
            customer: z.string().nullable().optional(),
            subscription: z.string().nullable().optional(),
            client_reference_id: z.string().nullable().optional(),
            metadata: z.record(z.string(), z.string()).optional(),
            amount_total: z.number().int().nonnegative().nullable().optional(),
            payment_status: z.string().optional(),
            status: z.string().optional(),
          })
          .strict(),
      })
      .strict(),
  })
  .strict();
export type StripeWebhookEvent = z.infer<typeof StripeWebhookEventSchema>;

export const TelemetryIngressSchema = z
  .object({
    id: z.string().min(1).max(128),
    timestamp: z.number().finite(),
    organizationId: z.string().min(1).max(128),
    agentId: z.string().min(1).max(128),
    executionId: z.string().min(1).max(128),
    type: z.string().min(1).max(64),
    sequence: z.number().int().positive(),
    payload: z.unknown(),
  })
  .strict();
export type TelemetryIngressPayload = z.infer<typeof TelemetryIngressSchema>;

export const PreviewOperatorRequestSchema = z
  .object({
    email: z.string().trim().email().max(256).optional(),
    name: z.string().trim().min(1).max(128).optional(),
  })
  .strict();
export type PreviewOperatorRequest = z.infer<typeof PreviewOperatorRequestSchema>;

export const AuthCredentialsSchema = z
  .object({
    email: z.string().trim().email().max(256),
    password: z.string().min(8).max(128),
    name: z.string().trim().min(1).max(128).optional(),
  })
  .strict();
export type AuthCredentialsInput = z.infer<typeof AuthCredentialsSchema>;
