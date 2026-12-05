"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  AlertOctagon,
  ArrowUpRight,
  Check,
  CreditCard,
  Lock,
  LogOut,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import {
  ClientCheckoutResponseSchema,
  ClientDecisionResponseSchema,
  ClientErrorSchema,
  ClientHealthSchema,
  ClientKillSwitchResponseSchema,
  ClientProposeResponseSchema,
  ClientStateResponseSchema,
  type ClientAction,
  type ClientBilling,
  type ClientOperator,
  type ClientRecorder,
} from "@/lib/client-schemas.ts";
import { MotionShell } from "./MotionShell.tsx";

function extractErrorMessage(raw: unknown, fallback: string): string {
  const parsed = ClientErrorSchema.safeParse(raw);
  if (!parsed.success) return fallback;
  return parsed.data.error ?? parsed.data.message ?? parsed.data.code ?? fallback;
}

function formatCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function MatrixConsole() {
  const [loading, setLoading] = useState(true);
  const [dbMode, setDbMode] = useState<"neon" | "memory">("memory");
  const [previewEnabled, setPreviewEnabled] = useState(false);

  const [operator, setOperator] = useState<ClientOperator | null>(null);
  const [billing, setBilling] = useState<ClientBilling | null>(null);
  const [actions, setActions] = useState<ClientAction[]>([]);
  const [recorders, setRecorders] = useState<ClientRecorder[]>([]);

  const [authMode, setAuthMode] = useState<"signin" | "signup">("signin");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authName, setAuthName] = useState("");
  const [authBusy, setAuthBusy] = useState(false);

  const [agentId, setAgentId] = useState("ag_treasury_01");
  const [actionType, setActionType] = useState<
    "http.dispatch" | "ledger.transfer" | "market.order" | "tool.execute"
  >("ledger.transfer");
  const [executionMode, setExecutionMode] = useState<"paper" | "live">("paper");
  const [targetUrl, setTargetUrl] = useState("https://api.example.com/v1/rebalance");
  const [maxCostCents, setMaxCostCents] = useState("250");
  const [payloadText, setPayloadText] = useState('{"asset":"USDC","amount":25,"slippageBps":15}');
  const [proposeBusy, setProposeBusy] = useState(false);
  const [lastDiff, setLastDiff] = useState<Record<string, unknown> | null>(null);

  const [activeDecisionId, setActiveDecisionId] = useState<string | null>(null);
  const [killBusy, setKillBusy] = useState(false);
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{
    kind: "info" | "error" | "success";
    text: string;
  } | null>(null);

  const loadState = useCallback(async () => {
    try {
      const healthRes = await fetch("/api/health", { cache: "no-store" });
      if (healthRes.ok) {
        const healthRaw: unknown = await healthRes.json();
        const health = ClientHealthSchema.safeParse(healthRaw);
        if (health.success) {
          setDbMode(health.data.dbMode);
          setPreviewEnabled(health.data.previewOperatorEnabled);
        }
      }

      const stateRes = await fetch("/api/matrix/state", { cache: "no-store" });
      if (stateRes.status === 401) {
        setOperator(null);
        setBilling(null);
        setActions([]);
        setRecorders([]);
        return;
      }
      const stateRaw: unknown = await stateRes.json();
      if (!stateRes.ok) {
        setStatusBanner({
          kind: "error",
          text: extractErrorMessage(stateRaw, "Unable to load ShadowMatrix state."),
        });
        return;
      }
      const parsed = ClientStateResponseSchema.safeParse(stateRaw);
      if (parsed.success) {
        setOperator(parsed.data.operator);
        setBilling(parsed.data.billing);
        setActions(parsed.data.actions);
        setRecorders(parsed.data.recorders);
        setPreviewEnabled(parsed.data.previewOperatorEnabled);
      }
    } catch {
      setStatusBanner({ kind: "error", text: "Network error reaching ShadowMatrix API." });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  async function handleAuthSubmit(e: React.FormEvent<HTMLFormElement>): Promise<void> {
    e.preventDefault();
    setAuthBusy(true);
    setStatusBanner(null);
    try {
      const endpoint =
        authMode === "signin" ? "/api/auth/sign-in/email" : "/api/auth/sign-up/email";
      const bodyPayload =
        authMode === "signin"
          ? { email: authEmail, password: authPassword }
          : {
              email: authEmail,
              password: authPassword,
              name: authName.trim() || authEmail.split("@")[0] || "Operator",
            };
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "OmniAgent",
        },
        body: JSON.stringify(bodyPayload),
      });
      const raw: unknown = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatusBanner({
          kind: "error",
          text: extractErrorMessage(raw, "Authentication failed."),
        });
        return;
      }
      setAuthPassword("");
      setStatusBanner({ kind: "success", text: "Operator session verified." });
      await loadState();
    } catch {
      setStatusBanner({ kind: "error", text: "Failed to reach authentication service." });
    } finally {
      setAuthBusy(false);
    }
  }

  async function handlePreviewLogin(): Promise<void> {
    setAuthBusy(true);
    setStatusBanner(null);
    try {
      const res = await fetch("/api/auth/preview-operator", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "OmniAgent",
        },
        body: JSON.stringify({}),
      });
      const raw: unknown = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatusBanner({
          kind: "error",
          text: extractErrorMessage(raw, "Preview operator login unavailable."),
        });
        return;
      }
      setStatusBanner({ kind: "success", text: "Preview operator session active." });
      await loadState();
    } catch {
      setStatusBanner({ kind: "error", text: "Preview operator request failed." });
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleSignOut(): Promise<void> {
    setAuthBusy(true);
    try {
      await fetch("/api/auth/sign-out", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "OmniAgent",
        },
        body: JSON.stringify({}),
      });
      setOperator(null);
      setBilling(null);
      setActions([]);
      setLastDiff(null);
      setStatusBanner({ kind: "info", text: "Signed out." });
    } finally {
      setAuthBusy(false);
    }
  }

  async function handlePropose(e: React.FormEvent<HTMLFormElement>): Promise<void> {
    e.preventDefault();
    setProposeBusy(true);
    setStatusBanner(null);
    try {
      let parsedPayload: unknown;
      try {
        parsedPayload = JSON.parse(payloadText);
      } catch {
        setStatusBanner({ kind: "error", text: "Payload must be valid JSON." });
        return;
      }
      if (parsedPayload === null || typeof parsedPayload !== "object" || Array.isArray(parsedPayload)) {
        setStatusBanner({ kind: "error", text: "Payload must be a JSON object." });
        return;
      }
      const numericCost = Number(maxCostCents);
      if (!Number.isInteger(numericCost) || numericCost < 0) {
        setStatusBanner({ kind: "error", text: "Max cost (cents) must be a non-negative integer." });
        return;
      }

      const requestBody: Record<string, unknown> = {
        agentId: agentId.trim(),
        actionType,
        executionMode,
        maxCostCents: numericCost,
        payload: parsedPayload,
      };
      if (targetUrl.trim().length > 0) {
        requestBody.targetUrl = targetUrl.trim();
      }

      const res = await fetch("/api/matrix/propose", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "OmniAgent",
        },
        body: JSON.stringify(requestBody),
      });
      const raw: unknown = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatusBanner({
          kind: "error",
          text: extractErrorMessage(raw, `Proposal rejected (${res.status}).`),
        });
        return;
      }
      const parsed = ClientProposeResponseSchema.safeParse(raw);
      if (parsed.success) {
        setLastDiff(parsed.data.diff);
        setBilling(parsed.data.billing);
        setActions((prev) => [parsed.data.action, ...prev]);
        setStatusBanner({
          kind: "success",
          text: `Dry-run scored (risk ${parsed.data.action.riskScore}/100) and queued for escrow decision.`,
        });
      }
    } catch {
      setStatusBanner({ kind: "error", text: "Network error submitting proposal." });
    } finally {
      setProposeBusy(false);
    }
  }

  async function handleDecision(actionId: string, decision: "commit" | "abort"): Promise<void> {
    setActiveDecisionId(actionId);
    setStatusBanner(null);
    try {
      const res = await fetch("/api/matrix/decision", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "OmniAgent",
        },
        body: JSON.stringify({ actionId, decision }),
      });
      const raw: unknown = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatusBanner({
          kind: "error",
          text: extractErrorMessage(raw, `Decision failed (${res.status}).`),
        });
        await loadState();
        return;
      }
      const parsed = ClientDecisionResponseSchema.safeParse(raw);
      if (parsed.success) {
        setBilling(parsed.data.billing);
        setActions((prev) =>
          prev.map((item) => (item.id === actionId ? parsed.data.action : item)),
        );
        setRecorders((prev) => [parsed.data.snapshot, ...prev]);
        setStatusBanner({
          kind: "success",
          text:
            decision === "commit"
              ? `Escrow committed. Flight recorder ${parsed.data.snapshot.slug} saved.`
              : `Action aborted. Flight recorder ${parsed.data.snapshot.slug} saved.`,
        });
      }
    } catch {
      setStatusBanner({ kind: "error", text: "Network error resolving escrow action." });
    } finally {
      setActiveDecisionId(null);
    }
  }

  async function handleToggleKillSwitch(): Promise<void> {
    if (!billing) return;
    setKillBusy(true);
    setStatusBanner(null);
    try {
      const nextEnabled = !billing.globalKillSwitch;
      const res = await fetch("/api/matrix/kill-switch", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "OmniAgent",
        },
        body: JSON.stringify({
          enabled: nextEnabled,
          reason: nextEnabled ? "Operator manual halt" : "Operator resumed plane",
        }),
      });
      const raw: unknown = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatusBanner({
          kind: "error",
          text: extractErrorMessage(raw, "Failed to update kill switch."),
        });
        return;
      }
      const parsed = ClientKillSwitchResponseSchema.safeParse(raw);
      if (parsed.success) {
        setBilling(parsed.data.billing);
        setStatusBanner({
          kind: nextEnabled ? "error" : "success",
          text: nextEnabled
            ? "Emergency global kill switch engaged. Live actions halted."
            : "Emergency global kill switch cleared.",
        });
        await loadState();
      }
    } finally {
      setKillBusy(false);
    }
  }

  async function handleUpgradeTier(tier: "pro" | "scale"): Promise<void> {
    setCheckoutBusy(true);
    setStatusBanner(null);
    try {
      const res = await fetch("/api/billing/checkout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "OmniAgent",
        },
        body: JSON.stringify({ tier }),
      });
      const raw: unknown = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatusBanner({
          kind: "error",
          text: extractErrorMessage(raw, "Checkout unavailable."),
        });
        return;
      }
      const parsed = ClientCheckoutResponseSchema.safeParse(raw);
      if (parsed.success && parsed.data.checkout.url) {
        window.location.assign(parsed.data.checkout.url);
        return;
      }
      setStatusBanner({
        kind: "info",
        text: "Checkout session created without redirect URL.",
      });
    } finally {
      setCheckoutBusy(false);
    }
  }

  const pendingCount = actions.filter((a) => a.status === "pending").length;

  return (
    <MotionShell>
      {/* Top Navigation Bar: 3 clean zones */}
      <header className="sticky top-0 z-30 border-b border-slate-800/90 bg-[#090d12]/95 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link
            href="/"
            className="text-base font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0"
          >
            OmniAgent Matrix
          </Link>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-400">
            <a
              href="#propose"
              className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
            >
              Dry-Run
            </a>
            <a
              href="#queue"
              className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
            >
              Escrow Queue
            </a>
            <Link
              href="/recorder/demo-rebalance-01"
              className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
            >
              Flight Recorder
            </Link>
            <a
              href="#billing"
              className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
            >
              Billing
            </a>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            {operator && billing ? (
              <button
                type="button"
                onClick={handleToggleKillSwitch}
                disabled={killBusy}
                className={`min-h-[44px] px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                  billing.globalKillSwitch
                    ? "border-red-500/70 bg-red-500/15 text-red-200 hover:bg-red-500/25"
                    : "border-slate-700 bg-slate-900 text-slate-100 hover:border-red-500/60 hover:text-red-200"
                }`}
              >
                <AlertOctagon className="h-4 w-4 shrink-0" />
                <span>{billing.globalKillSwitch ? "Resume Plane" : "Kill Switch"}</span>
              </button>
            ) : (
              <a
                href="#auth"
                className="min-h-[44px] px-3.5 py-2 text-xs font-semibold rounded-lg bg-slate-100 text-slate-950 hover:bg-white transition-colors whitespace-nowrap shrink-0 flex items-center"
              >
                Operator Sign In
              </a>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8 space-y-6">
        {/* Hero / Control Plane Summary */}
        <section className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                <span>ShadowMatrix Control Plane</span>
                <span aria-hidden="true">·</span>
                <span>{dbMode === "neon" ? "Neon Postgres" : "Transactional Memory Store"}</span>
                <span aria-hidden="true">·</span>
                <span>Ed25519 Fail-Closed</span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-50 text-balance">
                Counterfactual Dry-Run &amp; Escrow Execution
              </h1>
            </div>

            {operator ? (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void loadState()}
                  className="min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-800 bg-[#111720] text-xs font-medium text-slate-200 hover:border-slate-700 transition-colors flex items-center gap-1.5 whitespace-nowrap"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Refresh</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  disabled={authBusy}
                  className="min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-800 bg-[#111720] text-xs font-medium text-slate-300 hover:text-white transition-colors flex items-center gap-1.5 whitespace-nowrap"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Sign Out</span>
                </button>
              </div>
            ) : null}
          </div>

          {statusBanner ? (
            <div
              role="status"
              className={`rounded-lg border px-4 py-3 text-sm flex items-start justify-between gap-3 ${
                statusBanner.kind === "error"
                  ? "border-red-500/40 bg-red-950/30 text-red-200"
                  : statusBanner.kind === "success"
                    ? "border-emerald-500/40 bg-emerald-950/30 text-emerald-200"
                    : "border-slate-700 bg-[#111720] text-slate-200"
              }`}
            >
              <span className="min-w-0 break-words">{statusBanner.text}</span>
              <button
                type="button"
                aria-label="Dismiss status"
                onClick={() => setStatusBanner(null)}
                className="min-h-[44px] min-w-[44px] -my-2 -mr-2 flex items-center justify-center text-slate-400 hover:text-white shrink-0"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ) : null}

          {/* Full-width 4-column KPI strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 border border-slate-800 rounded-xl bg-[#111720] divide-y sm:divide-y-0 sm:divide-x divide-slate-800">
            <div className="p-4 min-w-0">
              <div className="text-xs text-slate-400">Execution Tier</div>
              <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-100 truncate">
                {billing ? billing.tier : "unauthenticated"}
              </div>
            </div>
            <div className="p-4 min-w-0">
              <div className="text-xs text-slate-400">Escrow Credit Balance</div>
              <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-100">
                {billing ? formatCents(billing.creditBalanceCents) : "$0.00"}
              </div>
            </div>
            <div className="p-4 min-w-0">
              <div className="text-xs text-slate-400">Pending Queue</div>
              <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-100">
                {pendingCount}
              </div>
            </div>
            <div className="p-4 min-w-0">
              <div className="text-xs text-slate-400">Kill Switch</div>
              <div
                className={`mt-1 text-lg font-semibold flex items-center gap-1.5 ${
                  billing?.globalKillSwitch ? "text-red-400" : "text-emerald-400"
                }`}
              >
                {billing?.globalKillSwitch ? (
                  <>
                    <ShieldAlert className="h-4 w-4 shrink-0" />
                    <span>Halted</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="h-4 w-4 shrink-0" />
                    <span>Armed</span>
                  </>
                )}
              </div>
            </div>
          </div>
        </section>

        {loading ? (
          <div className="rounded-xl border border-slate-800 bg-[#111720] p-6 text-sm text-slate-400">
            Loading control plane state...
          </div>
        ) : !operator ? (
          <section
            id="auth"
            className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
          >
            <div className="lg:col-span-6 rounded-xl border border-slate-800 bg-[#111720] p-5 sm:p-6 space-y-4 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-lg font-semibold text-slate-100">
                  Operator Authentication
                </h2>
                <div className="flex items-center gap-1 p-1 bg-slate-900 rounded-lg border border-slate-800">
                  <button
                    type="button"
                    onClick={() => setAuthMode("signin")}
                    className={`min-h-[44px] px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      authMode === "signin"
                        ? "bg-slate-800 text-white"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    onClick={() => setAuthMode("signup")}
                    className={`min-h-[44px] px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      authMode === "signup"
                        ? "bg-slate-800 text-white"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    Create Account
                  </button>
                </div>
              </div>

              <form onSubmit={handleAuthSubmit} className="space-y-3">
                {authMode === "signup" ? (
                  <div className="space-y-1">
                    <label htmlFor="auth-name" className="block text-xs text-slate-400">
                      Operator Name
                    </label>
                    <input
                      id="auth-name"
                      type="text"
                      value={authName}
                      onChange={(e) => setAuthName(e.target.value)}
                      placeholder="Dominic Calandro"
                      className="min-h-[44px] w-full rounded-lg border border-slate-800 bg-[#090d12] px-3 text-sm text-slate-100 placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                ) : null}

                <div className="space-y-1">
                  <label htmlFor="auth-email" className="block text-xs text-slate-400">
                    Email Address
                  </label>
                  <input
                    id="auth-email"
                    type="email"
                    required
                    value={authEmail}
                    onChange={(e) => setAuthEmail(e.target.value)}
                    placeholder="operator@voltcore.org"
                    className="min-h-[44px] w-full rounded-lg border border-slate-800 bg-[#090d12] px-3 text-sm text-slate-100 placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="auth-password" className="block text-xs text-slate-400">
                    Password (min 8 characters)
                  </label>
                  <input
                    id="auth-password"
                    type="password"
                    required
                    minLength={8}
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    placeholder="••••••••••••"
                    className="min-h-[44px] w-full rounded-lg border border-slate-800 bg-[#090d12] px-3 text-sm text-slate-100 placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none"
                  />
                </div>

                <div className="pt-1 flex flex-col sm:flex-row gap-2.5">
                  <button
                    type="submit"
                    disabled={authBusy}
                    className="min-h-[44px] flex-1 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50 transition-colors"
                  >
                    {authBusy
                      ? "Verifying..."
                      : authMode === "signin"
                        ? "Sign In"
                        : "Create Operator Account"}
                  </button>

                  {previewEnabled ? (
                    <button
                      type="button"
                      disabled={authBusy}
                      onClick={() => void handlePreviewLogin()}
                      className="min-h-[44px] rounded-lg border border-slate-700 bg-slate-900 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap"
                    >
                      Preview Operator
                    </button>
                  ) : null}
                </div>
              </form>
            </div>

            <div className="lg:col-span-6 rounded-xl border border-slate-800 bg-[#111720] p-5 sm:p-6 space-y-3 min-w-0">
              <h2 className="text-lg font-semibold text-slate-100">
                Public Flight Recorder
              </h2>
              <p className="text-sm text-slate-400 leading-relaxed">
                Inspect secret-redacted counterfactual execution diffs without signing in. Outbound
                links are strictly constrained to http/https schemes.
              </p>
              <Link
                href="/recorder/demo-rebalance-01"
                className="min-h-[44px] inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-[#090d12] px-4 py-2 text-sm font-medium text-slate-100 hover:border-slate-500 transition-colors"
              >
                <span>Open Sample Flight Recorder</span>
                <ArrowUpRight className="h-4 w-4" />
              </Link>
            </div>
          </section>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left Column: Counterfactual Proposal Form + Billing */}
            <div className="lg:col-span-5 space-y-6 min-w-0">
              <section
                id="propose"
                className="rounded-xl border border-slate-800 bg-[#111720] p-5 space-y-4"
              >
                <div className="space-y-1">
                  <h2 className="text-base font-semibold text-slate-100">
                    Propose Action Dry-Run
                  </h2>
                  <p className="text-xs text-slate-400">
                    Scores counterfactual diff before escrow. Live mode fails closed unless tier is
                    pro or scale with sufficient balance.
                  </p>
                </div>

                <form onSubmit={handlePropose} className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1 min-w-0">
                      <label htmlFor="agent-id" className="block text-xs text-slate-400">
                        Agent ID
                      </label>
                      <input
                        id="agent-id"
                        type="text"
                        required
                        value={agentId}
                        onChange={(e) => setAgentId(e.target.value)}
                        className="min-h-[44px] w-full rounded-lg border border-slate-800 bg-[#090d12] px-3 text-sm font-mono text-slate-100 focus:border-emerald-500 focus:outline-none"
                      />
                    </div>

                    <div className="space-y-1 min-w-0">
                      <label htmlFor="action-type" className="block text-xs text-slate-400">
                        Action Type
                      </label>
                      <select
                        id="action-type"
                        value={actionType}
                        onChange={(e) => {
                          const v = e.target.value;
                          if (
                            v === "http.dispatch" ||
                            v === "ledger.transfer" ||
                            v === "market.order" ||
                            v === "tool.execute"
                          ) {
                            setActionType(v);
                          }
                        }}
                        className="min-h-[44px] w-full rounded-lg border border-slate-800 bg-[#090d12] px-3 text-sm text-slate-100 focus:border-emerald-500 focus:outline-none"
                      >
                        <option value="ledger.transfer">ledger.transfer</option>
                        <option value="http.dispatch">http.dispatch</option>
                        <option value="market.order">market.order</option>
                        <option value="tool.execute">tool.execute</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1 min-w-0">
                      <span className="block text-xs text-slate-400">Execution Mode</span>
                      <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#090d12] border border-slate-800">
                        <button
                          type="button"
                          onClick={() => setExecutionMode("paper")}
                          className={`min-h-[44px] text-xs font-semibold rounded-md transition-colors ${
                            executionMode === "paper"
                              ? "bg-amber-500/20 text-amber-200 border border-amber-500/40"
                              : "text-slate-400 hover:text-slate-200"
                          }`}
                        >
                          Paper
                        </button>
                        <button
                          type="button"
                          onClick={() => setExecutionMode("live")}
                          className={`min-h-[44px] text-xs font-semibold rounded-md transition-colors ${
                            executionMode === "live"
                              ? "bg-emerald-500/20 text-emerald-200 border border-emerald-500/40"
                              : "text-slate-400 hover:text-slate-200"
                          }`}
                        >
                          Live
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1 min-w-0">
                      <label htmlFor="max-cost" className="block text-xs text-slate-400">
                        Max Cost (cents)
                      </label>
                      <input
                        id="max-cost"
                        type="number"
                        min={0}
                        step={1}
                        required
                        value={maxCostCents}
                        onChange={(e) => setMaxCostCents(e.target.value)}
                        className="min-h-[44px] w-full rounded-lg border border-slate-800 bg-[#090d12] px-3 text-sm font-mono tabular-nums text-slate-100 focus:border-emerald-500 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="target-url" className="block text-xs text-slate-400">
                      Outbound Target URL (https only, SSRF checked)
                    </label>
                    <input
                      id="target-url"
                      type="url"
                      value={targetUrl}
                      onChange={(e) => setTargetUrl(e.target.value)}
                      placeholder="https://api.example.com/webhook"
                      className="min-h-[44px] w-full rounded-lg border border-slate-800 bg-[#090d12] px-3 text-sm font-mono text-slate-100 placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="payload-json" className="block text-xs text-slate-400">
                      Action Payload JSON
                    </label>
                    <textarea
                      id="payload-json"
                      rows={3}
                      value={payloadText}
                      onChange={(e) => setPayloadText(e.target.value)}
                      className="w-full rounded-lg border border-slate-800 bg-[#090d12] p-3 text-xs font-mono text-slate-100 focus:border-emerald-500 focus:outline-none"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={proposeBusy}
                    className="min-h-[44px] w-full rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50 transition-colors flex items-center justify-center gap-2"
                  >
                    <Play className="h-4 w-4" />
                    <span>{proposeBusy ? "Scoring Dry-Run..." : "Run Counterfactual Dry-Run"}</span>
                  </button>
                </form>

                {lastDiff ? (
                  <div className="pt-3 border-t border-slate-800 space-y-2">
                    <div className="text-xs font-semibold text-slate-300">
                      Latest Counterfactual Diff
                    </div>
                    <pre className="max-h-48 overflow-auto rounded-lg border border-slate-800 bg-[#090d12] p-3 text-xs font-mono text-slate-300">
                      {JSON.stringify(lastDiff, null, 2)}
                    </pre>
                  </div>
                ) : null}
              </section>

              {/* Billing & Live Gate Panel */}
              <section
                id="billing"
                className="rounded-xl border border-slate-800 bg-[#111720] p-5 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-semibold text-slate-100">
                    Execution Tier &amp; Live Gate
                  </h2>
                  <span className="text-xs font-mono text-slate-400">
                    {operator.email}
                  </span>
                </div>

                <p className="text-xs text-slate-400 leading-relaxed">
                  Live execution stays locked (`403`) until server billing confirms a{" "}
                  <span className="text-slate-200 font-medium">pro</span> or{" "}
                  <span className="text-slate-200 font-medium">scale</span> subscription, active
                  credit balance, and an unarmed kill switch.
                </p>

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={checkoutBusy}
                    onClick={() => void handleUpgradeTier("pro")}
                    className="min-h-[44px] rounded-lg border border-slate-700 bg-[#090d12] px-3 py-2 text-xs font-semibold text-slate-100 hover:border-emerald-500/60 transition-colors flex items-center justify-center gap-1.5"
                  >
                    <CreditCard className="h-3.5 w-3.5" />
                    <span>Pro ($49/mo)</span>
                  </button>
                  <button
                    type="button"
                    disabled={checkoutBusy}
                    onClick={() => void handleUpgradeTier("scale")}
                    className="min-h-[44px] rounded-lg border border-slate-700 bg-[#090d12] px-3 py-2 text-xs font-semibold text-slate-100 hover:border-emerald-500/60 transition-colors flex items-center justify-center gap-1.5"
                  >
                    <Lock className="h-3.5 w-3.5" />
                    <span>Scale ($199/mo)</span>
                  </button>
                </div>
              </section>
            </div>

            {/* Right Column: Escrow Action Queue & Flight Recorders */}
            <div className="lg:col-span-7 space-y-6 min-w-0">
              <section
                id="queue"
                className="rounded-xl border border-slate-800 bg-[#111720] p-5 space-y-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-semibold text-slate-100">
                    Escrow Action Queue
                  </h2>
                  <span className="text-xs font-mono tabular-nums text-slate-400">
                    {actions.length} total
                  </span>
                </div>

                {actions.length === 0 ? (
                  <div className="rounded-lg border border-slate-800 bg-[#090d12] p-5 text-sm text-slate-400">
                    No proposed actions yet. Run a counterfactual dry-run to stage an action in
                    escrow.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-800 border border-slate-800 rounded-lg bg-[#090d12]">
                    {actions.map((act) => {
                      const isPending = act.status === "pending";
                      const isBusy = activeDecisionId === act.id;
                      return (
                        <article key={act.id} className="p-4 space-y-3 min-w-0">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 space-y-1">
                              <div className="text-sm font-semibold text-slate-100 break-words">
                                {act.agentId} · {act.actionType}
                              </div>
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-mono tabular-nums text-slate-400">
                                <span>{act.executionMode}</span>
                                <span aria-hidden="true">·</span>
                                <span>risk {act.riskScore}/100</span>
                                <span aria-hidden="true">·</span>
                                <span>escrow {formatCents(act.escrowCents)}</span>
                                <span aria-hidden="true">·</span>
                                <span>expires {formatTimestamp(act.expiresAt)}</span>
                              </div>
                            </div>

                            <span
                              className={`text-xs font-semibold uppercase tracking-wide shrink-0 ${
                                act.status === "committed"
                                  ? "text-emerald-400"
                                  : act.status === "aborted" || act.status === "expired"
                                    ? "text-red-400"
                                    : "text-amber-400"
                              }`}
                            >
                              {act.status}
                            </span>
                          </div>

                          {act.targetUrl ? (
                            <div className="text-xs font-mono text-slate-400 truncate">
                              {act.targetUrl}
                            </div>
                          ) : null}

                          {isPending ? (
                            <div className="flex flex-col sm:flex-row gap-2">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleDecision(act.id, "commit")}
                                className="min-h-[44px] flex-1 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50 transition-colors flex items-center justify-center gap-1.5"
                              >
                                <Check className="h-4 w-4" />
                                <span>{isBusy ? "Processing..." : "Commit Escrow"}</span>
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleDecision(act.id, "abort")}
                                className="min-h-[44px] flex-1 rounded-lg border border-red-500/40 bg-red-950/30 px-3.5 py-2 text-xs font-semibold text-red-200 hover:bg-red-950/60 disabled:opacity-50 transition-colors flex items-center justify-center gap-1.5"
                              >
                                <X className="h-4 w-4" />
                                <span>Abort</span>
                              </button>
                            </div>
                          ) : act.recorderSlug ? (
                            <div>
                              <Link
                                href={`/recorder/${act.recorderSlug}`}
                                className="min-h-[44px] inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400 hover:text-emerald-300"
                              >
                                <span>View Redacted Flight Recorder</span>
                                <ArrowUpRight className="h-3.5 w-3.5" />
                              </Link>
                            </div>
                          ) : null}
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>

              <section className="rounded-xl border border-slate-800 bg-[#111720] p-5 space-y-3">
                <h2 className="text-base font-semibold text-slate-100">
                  Recent Flight Recorders
                </h2>
                <div className="divide-y divide-slate-800 border border-slate-800 rounded-lg bg-[#090d12]">
                  {recorders.map((rec) => (
                    <Link
                      key={rec.slug}
                      href={`/recorder/${rec.slug}`}
                      className="min-h-[56px] p-3.5 flex items-center justify-between gap-3 hover:bg-slate-900/60 transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-slate-100 truncate">
                          {rec.title}
                        </div>
                        <div className="text-xs font-mono text-slate-400 truncate">
                          {rec.mode} · {rec.status} · {rec.slug}
                        </div>
                      </div>
                      <ArrowUpRight className="h-4 w-4 text-slate-400 shrink-0" />
                    </Link>
                  ))}
                </div>
              </section>
            </div>
          </div>
        )}
      </main>
    </MotionShell>
  );
}
