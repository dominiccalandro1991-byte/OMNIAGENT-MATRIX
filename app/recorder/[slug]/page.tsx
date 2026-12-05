import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ExternalLink, ShieldCheck } from "lucide-react";
import { getFlightRecorderBySlug } from "@/lib/db.ts";
import { sanitizeDisplayHref } from "@/lib/ssrf.ts";
import { MotionShell } from "@/components/MotionShell.tsx";

export const dynamic = "force-dynamic";

export default async function FlightRecorderPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  if (!slug || !/^[a-zA-Z0-9_-]{1,96}$/.test(slug)) {
    notFound();
  }

  const snapshot = await getFlightRecorderBySlug(slug);
  if (!snapshot) {
    notFound();
  }

  const safeLinks = snapshot.sanitizedLinks
    .map((href) => sanitizeDisplayHref(href))
    .filter((href): href is string => href !== null);

  return (
    <MotionShell>
      <header className="sticky top-0 z-30 border-b border-slate-800 bg-[#090d12]/95 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-4xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link
            href="/"
            className="min-h-[44px] inline-flex items-center gap-2 text-sm font-medium text-slate-200 hover:text-white whitespace-nowrap"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Back to Console</span>
          </Link>
          <span className="text-xs font-mono text-slate-400 truncate">
            {snapshot.slug}
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-6 sm:px-6 sm:py-8 space-y-6">
        <section className="space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            <span>Public Flight Recorder</span>
            <span aria-hidden="true">·</span>
            <span>Secrets Redacted</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">{snapshot.mode}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">{snapshot.status}</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-50 text-balance">
            {snapshot.title}
          </h1>
          <div className="text-xs font-mono text-slate-400 break-all">
            Action ID: {snapshot.actionId} · Recorded: {snapshot.createdAt}
          </div>
        </section>

        <section className="rounded-xl border border-slate-800 bg-[#111720] p-5 space-y-3">
          <h2 className="text-base font-semibold text-slate-100">
            Redacted Counterfactual Diff
          </h2>
          <pre className="overflow-x-auto rounded-lg border border-slate-800 bg-[#090d12] p-4 text-xs font-mono text-slate-200 leading-relaxed">
            {JSON.stringify(snapshot.redactedDiff, null, 2)}
          </pre>
        </section>

        <section className="rounded-xl border border-slate-800 bg-[#111720] p-5 space-y-3">
          <h2 className="text-base font-semibold text-slate-100">
            Sanitized Reference Links
          </h2>
          {safeLinks.length === 0 ? (
            <p className="text-sm text-slate-400">No external links recorded for this snapshot.</p>
          ) : (
            <ul className="divide-y divide-slate-800 border border-slate-800 rounded-lg bg-[#090d12]">
              {safeLinks.map((href) => (
                <li key={href}>
                  <a
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[44px] px-4 py-3 flex items-center justify-between gap-3 text-sm font-mono text-emerald-400 hover:text-emerald-300"
                  >
                    <span className="truncate">{href}</span>
                    <ExternalLink className="h-4 w-4 shrink-0" />
                  </a>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </MotionShell>
  );
}
