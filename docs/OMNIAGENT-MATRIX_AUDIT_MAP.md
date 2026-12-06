# OMNIAGENT-MATRIX audit map

## Identity

| Field | Observed value |
|---|---|
| Repo | `dominiccalandro1991-byte/OMNIAGENT-MATRIX` |
| Audited branch | `main` |
| Code + CI HEAD (this map's parent) | `f167f138006c6a054f7e21a6b6c10190ffe704e3` |
| Prior application HEAD | `40a541a8901e8d58690306e2d4b5ba5fc0a9702f` |
| This document | `/docs/OMNIAGENT-MATRIX_AUDIT_MAP.md` committed on `main` immediately after the CI fix. Its own commit SHA is the child of `f167f138006c6a054f7e21a6b6c10190ffe704e3`. |
| Package name | `omniagent-matrix` (`private`, `"type": "module"`) |

`main` is the branch that was audited and pushed. The GitHub repository `default_branch` metadata field was not separately fetched.

## Stack

| Item | Observed |
|---|---|
| Framework | Next.js App Router. `next` locked at **16.5.0** (`package.json` range `^16.5.0`). Not downgraded. |
| UI | React **19.3.1** / `react-dom` **19.3.1**, Tailwind CSS **4.3.5** via `@tailwindcss/postcss`, `tw-animate-css` **1.4.0**, `motion` **15.0.1**, `lucide-react` **1.88.0** |
| Language | TypeScript **7.0.2** (`typescript` `^7.0.2`). `tsconfig.json`: `strict`, `module` ESNext, `moduleResolution` bundler, `jsx` react-jsx, path `@/*` -> `./*`, `allowImportingTsExtensions` |
| Validation | `zod` **4.6.7** |
| Auth | `better-auth` **1.7.29** (`better-auth/next-js`, memory adapter or Neon pool) |
| Database target | **Neon** via `@neondatabase/serverless` **1.2.2** and `DATABASE_URL`. In-memory fallback when `DATABASE_URL` is unset. **Not Supabase.** |
| Billing | Stripe Checkout REST (`https://api.stripe.com/v1/checkout/sessions`) plus custom HMAC verifier in `src/stripe.ts`. Locked dependency `stripe` **23.2.0** was not imported by the route files that were read. |
| Package manager / lockfile | **Bun** lockfile `bun.lock` (`lockfileVersion` 2). No `package-lock.json`. No `pnpm-lock.yaml`. |
| Node | CI uses Node **22**. `Dockerfile` base `node:22-slim`. Devcontainer image `javascript-node:22`. |
| Config | `next.config.ts`: `output: "standalone"`, `allowedDevOrigins`: `**.run.app`, `**.vercel.app`, `127.0.0.1`, `localhost`. No `vite.config.*`. No `middleware.ts` in the tree. |
| Other deps present | `express` **5.3.0** is locked. No Express entry file was in the repository tree. |

Scripts in `package.json`: `dev` / `start` on `0.0.0.0:3000`, `build` = `next build`, `lint` aliases `typecheck` (`tsc --noEmit`), `test` = `node --experimental-strip-types --test tests/*.test.ts`, `bench` = `node --experimental-strip-types src/bench.ts`.

## CI

Workflow file: `.github/workflows/ci.yml` (workflow name `verify`, id `363911835`).

Triggers observed: `push` to `main`, and `pull_request`. **No `pull_request_target`.** No `workflow_dispatch`.

### Failure that was blocking `main`

Run [47667337559](https://github.com/dominiccalandro1991-byte/OMNIAGENT-MATRIX/actions/runs/47667337559) is the fix. The previous run [47515438414](https://github.com/dominiccalandro1991-byte/OMNIAGENT-MATRIX/actions/runs/47515438414) on `40a541a8901e8d58690306e2d4b5ba5fc0a9702f` **failed**.

Job `145659817259` step `node --experimental-strip-types --test tests/*.test.ts` exited 1:

`ERR_MODULE_NOT_FOUND: Cannot find package 'zod' imported from lib/schemas.ts`

Cause: the workflow checked out the repo and ran Node tests **without installing dependencies**. `tests/ShadowMatrix.test.ts` imports `lib/schemas.ts`, which imports `zod`. There was no `npm ci` / `pnpm` / `bun install` step. This was not an `ERESOLVE` peer failure and not a `pnpm --frozen-lockfile` mismatch. `next` peerDependencies in `bun.lock` do not include `typescript` (peers are optional OpenTelemetry, Playwright, React Compiler, React 18/19, Sass).

### Fix (install only)

`.github/workflows/ci.yml` now, after `actions/setup-node@v4` with Node 22:

1. `oven-sh/setup-bun@v2`
2. `bun install --frozen-lockfile` (uses existing `bun.lock`; does not rewrite app code or the Next.js pin)
3. existing `test -n "$(ls tests/*.test.ts)"`
4. existing `node --experimental-strip-types --test tests/*.test.ts`
5. existing `node --experimental-strip-types src/bench.ts`

### Verified run

| Field | Value |
|---|---|
| Run | `47667337559` (run_number 8) |
| URL | https://github.com/dominiccalandro1991-byte/OMNIAGENT-MATRIX/actions/runs/47667337559 |
| SHA | `f167f138006c6a054f7e21a6b6c10190ffe704e3` |
| Conclusion | **success** |
| Job | `146138236698` |
| `bun install --frozen-lockfile` | success |
| tests | success. Log summary: `# tests 18`, `# pass 18`, `# fail 0`, `# suites 8`, duration_ms `4220.89801` |
| bench | success. Logged JSON: `n` 200, `ingestMs` 104.53, `ingestPerSec` 1913, `replayCheckMs` 0.19 |

`tsc`, `lint`, and `next build` are **not** steps in `ci.yml` and were **not** claimed as passing.

Pushing this audit document will start another `verify` run. That run was not finished when this file was written.

## UI routes and controls

### Next.js pages

| Route | File | Behavior |
|---|---|---|
| `/` | `app/page.tsx` | Renders `MatrixConsole` only. |
| `/recorder/[slug]` | `app/recorder/[slug]/page.tsx` | `dynamic = "force-dynamic"`. Slug must match `^[a-zA-Z0-9_-]{1,96}$` or `notFound()`. Loads `getFlightRecorderBySlug`. Public page (no session check in this file). |

Root layout `app/layout.tsx`: title `OmniAgent Matrix`, fonts Plus Jakarta Sans and JetBrains Mono, viewport `width=device-width`, `initialScale=1`, `viewportFit=cover`, `themeColor=#090d12`.

`index.html` at the repo root is a static documentation landing (viewport meta, pipeline text, link to this GitHub repo). It is **not** an App Router page and is not imported by `app/`.

### Components

| File | Role |
|---|---|
| `components/MatrixConsole.tsx` | Client console (`"use client"`). All interactive controls below. |
| `components/MotionShell.tsx` | `motion` wrapper. `min-h-[100dvh]`, `overflow-x-hidden`, bottom padding includes `env(safe-area-inset-bottom)`. |

### `/` buttons, links, and forms (`MatrixConsole`)

Header (always):

- Link `OmniAgent Matrix` -> `/`
- Nav (class `hidden md:flex`, so **not shown below the `md` breakpoint**): `Dry-Run` (`#propose`), `Escrow Queue` (`#queue`), `Flight Recorder` (`/recorder/demo-rebalance-01`), `Billing` (`#billing`)
- If signed in: button **Kill Switch** / **Resume Plane** -> `POST /api/matrix/kill-switch`
- If signed out: link **Operator Sign In** -> `#auth`

Status banner dismiss: button `aria-label="Dismiss status"`.

Signed-in header actions: **Refresh** (`GET /api/health` + `GET /api/matrix/state`), **Sign out** (`POST /api/auth/sign-out`).

KPI strip (not buttons): Execution Tier, Escrow Credit Balance, Pending Queue, Kill Switch Armed/Halted.

Signed-out auth form `#auth`:

- Toggle buttons **Sign In** / **Create Account**
- Fields: Operator Name (signup only), Email Address, Password (min 8)
- Submit **Sign In** or **Create Operator Account** -> `POST /api/auth/sign-in/email` or `POST /api/auth/sign-up/email` (Better Auth catch-all)
- **Preview Operator** only when health/state says preview is enabled -> `POST /api/auth/preview-operator` with `{}`
- Link **Open Sample Flight Recorder** -> `/recorder/demo-rebalance-01`

Signed-in propose form `#propose`:

- Agent ID, Action Type select (`ledger.transfer`, `http.dispatch`, `market.order`, `tool.execute`)
- Mode buttons **Paper** / **Live**
- Max Cost (cents), Outbound Target URL, Action Payload JSON textarea
- Submit **Run Counterfactual Dry-Run** -> `POST /api/matrix/propose`

Billing `#billing`:

- **Pro ($49/mo)** -> `POST /api/billing/checkout` `{ tier: "pro" }` then `window.location.assign` to Stripe URL
- **Scale ($199/mo)** -> same with `{ tier: "scale" }`

Escrow queue `#queue` (per pending action):

- **Commit Escrow** -> `POST /api/matrix/decision` `{ decision: "commit" }`
- **Abort** -> `{ decision: "abort" }`
- After resolution, **View Redacted Flight Recorder** -> `/recorder/{slug}`

Recent Flight Recorders: each row links to `/recorder/{slug}`.

### `/recorder/[slug]` controls

- Link **Back to Console** -> `/` (min height 44px)
- External sanitized links (`target=_blank`, `rel=noopener noreferrer`) when `sanitizeDisplayHref` accepts them
- No forms

### Mobile (390px) notes from the classes that were read

- Viewport is device-width. `html, body` set `overflow-x: hidden` in `app/globals.css`.
- Primary controls use `min-h-[44px]` (auth, propose, escrow, billing, kill switch, recorder back link and external links).
- Layout stacks: `grid-cols-1` then `sm:` / `lg:` columns; auth and escrow button rows are `flex-col` until `sm:flex-row`.
- KPI strip is `grid-cols-2` until `lg:grid-cols-4` (two columns at 390px).
- **Gap:** header section links use `hidden md:flex`. At 390px there is no alternate menu. Signed-out users still get **Operator Sign In**. Signed-in users still get Kill Switch, and the propose / queue / billing sections render in document order.
- `prefers-reduced-motion: reduce` collapses animation and transition duration in `app/globals.css`.
- Recorder page uses `break-all` / `truncate` and `max-w-4xl` with horizontal padding `px-4`.

## API routes

All paths below are files under `app/api`. Better Auth also serves whatever routes `toNextJsHandler(auth)` mounts under `/api/auth/*`. The console calls `sign-in/email`, `sign-up/email`, and `sign-out` through that catch-all. Those three paths do not have their own `route.ts` files.

| Method | Path | Auth | Validation / gates |
|---|---|---|---|
| GET | `/api/auth/[...all]` | Better Auth session handler | No same-origin check on GET. |
| POST | `/api/auth/[...all]` | Better Auth | `verifySameOriginMutation` first (403 `CROSS_ORIGIN_FORBIDDEN` / `CSRF_ORIGIN_REQUIRED` / `ORIGIN_HOST_UNAVAILABLE`). |
| POST | `/api/auth/preview-operator` | None up front; creates or signs in a preview user | **404** `NOT_FOUND` unless `isPreviewModeAllowed()` (`VERCEL_ENV !== "production"` and `NODE_ENV !== "production"`). Same-origin. `PreviewOperatorRequestSchema` (optional email, optional name, `.strict()`). Hardcoded preview email and password live in this file. Do not copy that password into docs or logs. On successful sign-up, calls `getOrCreateUserBilling`. |
| POST | `/api/billing/checkout` | Session required (401) | Same-origin. `CheckoutRequestSchema` tier `pro` or `scale` only. Optional `successUrl` / `cancelUrl` must pass `assertSafeOutboundUrl`. **503** `STRIPE_UNCONFIGURED` if `STRIPE_SECRET_KEY` is empty. Server sets unit amount **4900** (pro) or **19900** (scale) USD monthly. **502** on Stripe HTTP or schema failure. |
| GET | `/api/health` | None | Returns `ok`, `service: omniagent-matrix`, `dbMode` `neon` if `DATABASE_URL` yields a pool else `memory`, `previewOperatorEnabled`. |
| GET | `/api/matrix/state` | Session (401) | Returns operator, billing (`getOrCreateUserBilling`), actions, recorders, `previewOperatorEnabled`. |
| POST | `/api/matrix/propose` | Session (401) | Same-origin. `ProposeActionSchema` `.strict()`. Optional `targetUrl` SSRF-checked. `evaluateLiveExecutionGate`: paper allowed; live **403** `KILL_SWITCH_ACTIVE`, `LIVE_TIER_REQUIRED` (needs tier `pro` or `scale`), or `INSUFFICIENT_CREDITS`. Enqueues action. Live escrow cents = `maxCostCents`; paper escrow = 0. **201**. |
| POST | `/api/matrix/decision` | Session (401) | Same-origin. `DecisionActionSchema` (`commit` or `abort`). `resolveActionDecisionAtomic`. Error status comes from the db helper (tests expect **409** on double-commit and on commit while kill switch aborted the action). |
| POST | `/api/matrix/kill-switch` | Session (401) | Same-origin. `KillSwitchSchema` (`enabled` boolean, optional reason). `setGlobalKillSwitch`. Enabling aborts that user's pending **live** actions (Neon `UPDATE` or memory loop). |
| GET | `/api/recorder/[slug]` | **None** | Slug charset/length or **400** `INVALID_SLUG`. Missing snapshot **404**. Returns snapshot JSON. |
| POST | `/api/telemetry/ingest` | Session (401) | Same-origin. Requires headers `x-omni-signature`, `x-omni-public-key`, `x-omni-agent-id`, `x-omni-org-id` or **400** `MISSING_TELEMETRY_HEADERS`. Body capped at `MAX_REQUEST_BYTES` (262144) or **413**. Ed25519 import or **400** `INVALID_PUBLIC_KEY`. Router is an in-process `MemoryTelemetryStore` (not the Neon tables). Disabled-agent status is hardcoded `"active"` in this route before ingest. |
| POST | `/api/webhooks/stripe` | **No session.** Stripe signature is the gate. | **503** if `STRIPE_WEBHOOK_SECRET` unset. **400** if `stripe-signature` missing, HMAC/tolerance/replay fails, JSON invalid, or `StripeWebhookEventSchema` fails. Idempotent `applyStripeWebhookIdempotent`. Reads `metadata.userId` or `client_reference_id`, optional tier, optional `metadata.creditsCents`. |

Shared mutation limits (`lib/security.ts`): max body `OMNI_LIMITS.MAX_EVENT_BYTES` (262144), JSON depth 16, concurrency cap 4, outbound timeout 10000 ms. Zod object schemas used on these routes are `.strict()` (unknown keys rejected).

`lib/matrix.ts` live gate and risk score are local functions. They do not call xAI or OpenRouter.

## Database

### Runtime tables created by `lib/db.ts` `ensureNeonMigrations`

Applied only when `DATABASE_URL` is set (`getNeonPool`). Otherwise a process-global memory store is used (billing map, stripe event set, action map, recorder map, plus a demo snapshot `demo-rebalance-01`).

| Table | Purpose observed |
|---|---|
| `"user"` | Better Auth user |
| `"session"` | Better Auth session |
| `"account"` | Better Auth account (includes password column) |
| `"verification"` | Better Auth verification |
| `user_billing` | `user_id` PK, `tier` default `paper`, `credit_balance_cents`, Stripe customer/subscription ids, `global_kill_switch` |
| `stripe_webhook_events` | `stripe_event_id` PK, event type, jsonb payload |
| `agent_action_queue` | Proposed actions, escrow cents, status, `recorder_slug`, expiry |
| `flight_recorder_snapshots` | Public redacted diff + sanitized links. Seeds slug `demo-rebalance-01` with `ON CONFLICT DO NOTHING` |

No `ENABLE ROW LEVEL SECURITY` and no `CREATE POLICY` in `ensureNeonMigrations`.

### `database/schema.sql` (not executed by `ensureNeonMigrations`)

Separate SQL file. Tables: `oa_orgs`, `oa_agents`, `oa_executions`, `oa_events`, `oa_usage`, `oa_billing`, `oa_audit`. RLS is enabled on all seven. **No `CREATE POLICY` statements** were in that file. This file is **not** referenced by `lib/db.ts`. Runtime app tables and this SQL file are different schemas. Treat `schema.sql` as unused by the Next routes that were read.

`API.md` says side-effecting routes write `oa_audit`. That write was **not** present in the route files that were read.

## External connectors

| Connector | Where |
|---|---|
| Neon Postgres | `lib/db.ts`, `lib/auth.ts` when `DATABASE_URL` is set |
| Better Auth | `lib/auth.ts`, `/api/auth/[...all]`, preview-operator |
| Stripe Checkout + webhooks | `/api/billing/checkout`, `/api/webhooks/stripe`, `src/stripe.ts` |
| Web platform env | `VERCEL_ENV`, `VERCEL_URL`, `K_SERVICE` (Cloud Run) in `lib/auth.ts` |
| Render | `render.yaml` docker worker `omniagent-orchestrator`, `dockerfilePath: ./Dockerfile` |
| Docker | `Dockerfile` copies `package.json`, `tsconfig.json`, `src`, `tests` and runs `src/bench.ts` only. It does not install npm/bun deps and does not start Next. |
| xAI / OpenRouter | Named in README, `ENVIRONMENT.md`, `.env.example`, and (xAI + OpenRouter) `render.yaml`. **No `process.env.XAI_API_KEY` or `process.env.OPENROUTER_API_KEY` read** was found in the source files opened for this audit. README states live OpenRouter is UNVERIFIED. |
| Supabase | Not used. |

## Environment variable key names

Values are omitted on purpose.

### Read by source that was opened

| Key | Where read |
|---|---|
| `DATABASE_URL` | `lib/db.ts` `getNeonPool` |
| `BETTER_AUTH_SECRET` | `lib/auth.ts` (required length >= 16 in production `VERCEL_ENV`; otherwise an ephemeral in-process secret) |
| `VERCEL_ENV` | `lib/auth.ts` production secret, secure cookies, trusted origins, preview gate |
| `NODE_ENV` | `lib/auth.ts` `isPreviewModeAllowed` |
| `NEXT_PUBLIC_APP_URL` | `lib/auth.ts` trusted origins |
| `VERCEL_URL` | `lib/auth.ts` trusted origins (`https://` + value) |
| `K_SERVICE` | `lib/auth.ts` cookie attributes (sameSite none, secure, partitioned) when set or when `VERCEL_ENV` is production |
| `STRIPE_SECRET_KEY` | `app/api/billing/checkout/route.ts` |
| `STRIPE_WEBHOOK_SECRET` | `app/api/webhooks/stripe/route.ts` |

### Declared but not read in the source files opened

| Key | Declared in |
|---|---|
| `ED25519_REQUIRED` | `.env.example`, `ENVIRONMENT.md` ("must stay true"). `src/crypto.ts` fails closed if WebCrypto Ed25519 is unavailable; it does not read this variable. |
| `OMNIAGENT_SERVICE_ROLE_KEY` | `.env.example`, `ENVIRONMENT.md` |
| `OPENROUTER_API_KEY` | `.env.example`, `ENVIRONMENT.md`, `render.yaml`, README |
| `XAI_API_KEY` | `.env.example`, `ENVIRONMENT.md`, `render.yaml`, README |
| `VITE_API_BASE` | `.env.example` only. No Vite config file in the tree. |

`render.yaml` marks `DATABASE_URL`, `XAI_API_KEY`, and `OPENROUTER_API_KEY` as `sync: false` (keys only).

## Tests present

| File | Covers (from the test file) |
|---|---|
| `tests/ShadowMatrix.test.ts` | Zod `.strict()`, body size and JSON depth, concurrency cap, same-origin, SSRF/private IP/DNS rebinding, secret redaction, live gate, escrow double-commit 409, kill switch, Stripe event idempotency |
| `tests/TelemetryRouter.test.ts` | Ed25519 accept/tamper/replay/sequence/oversize/disabled agent, replay skew, WebSocket states, Stripe HMAC, tool capability denial, usage markup |

CI on `f167f138` reported 18 passing tests and a successful bench. Local `tsc` / `next build` were not run from this audit.

## Blockers

| Area | Status |
|---|---|
| `ci.yml` install / test / bench on `f167f138` | **Not BLOCKED.** Run `47667337559` success. `pull_request_target` not used. Next.js stays **16.5.0**. |
| Production auth | **NEEDS_ENV** `BETTER_AUTH_SECRET` when `VERCEL_ENV=production` (throws if missing or shorter than 16). |
| Durable data | **NEEDS_ENV** `DATABASE_URL` (Neon). Without it the process uses memory and loses state on restart. |
| Card billing | **NEEDS_ENV** `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` or checkout/webhook return 503. |
| xAI / OpenRouter live inference | **NEEDS_ENV** keys are named in docs, but no call site was found in the files read. Do not treat them as wired. |
| Schema drift | `database/schema.sql` (`oa_*` + RLS without policies) is not what `ensureNeonMigrations` creates. Not a CI failure. Do not assume `oa_audit` is written. |
| Preview operator | Disabled when `VERCEL_ENV` or `NODE_ENV` is `production`. Still contains a hardcoded credential in source. |
| Public recorder GET | Unauthenticated by design in `app/api/recorder/[slug]/route.ts`. |
| Docker/Render worker | Image runs the bench script, not `next start`. `DEPLOYMENT.md` says live Render URL is UNVERIFIED. |
| Overall | **NEEDS_ENV** for a production Neon + Better Auth + Stripe deployment. CI itself is green on the install fix and is not `BLOCKED`. Not marked `READY_FOR_AI_STUDIO` because production keys and the unused `schema.sql` vs runtime table split are still open. |
