"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Download, Search, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DecisionBadge, RouteChip } from "@/components/status";
import { WelcomeBanner } from "@/components/shell/welcome-banner";
import { timeAgo, usePoll } from "@/lib/client/use-poll";
import { formatINR, formatINRCompact } from "@/lib/util/money";
import { cn } from "@/lib/utils";
import type { RunListItem } from "@/app/api/runs/route";

interface Stats {
  processed: number;
  approved: number;
  autoApproved: number;
  inReview: number;
  rejected: number;
  valueProcessed: number;
  atRiskCaught: number;
  naiveWouldHavePaid: number;
  naiveWouldHavePaidValue: number;
  avgSeconds: number | null;
  running: number;
}

type Filter = "all" | "APPROVED" | "NEEDS_REVIEW" | "REJECTED";

function Tile({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "good" | "warn" | "bad" }) {
  return (
    <div className="rounded-xl border bg-card px-4 py-3.5">
      <div className="text-[12.5px] text-muted-foreground">{label}</div>
      <div
        className={cn(
          "mt-1 text-2xl font-semibold tabular",
          tone === "good" && "text-good-text",
          tone === "warn" && "text-warn-text",
          tone === "bad" && "text-bad-text",
        )}
      >
        {value}
      </div>
      {sub && <div className="mt-0.5 text-[11.5px] text-muted-foreground">{sub}</div>}
    </div>
  );
}

function DecisionMix({ s }: { s: Stats }) {
  const total = s.approved + s.inReview + s.rejected + Math.max(0, s.processed - s.approved - s.inReview - s.rejected);
  if (!total) return null;
  const parts = [
    { key: "approved", label: "Approved", n: s.approved, color: "var(--status-good)" },
    { key: "review", label: "Needs review", n: s.processed - s.approved - s.rejected, color: "var(--status-warning)" },
    { key: "rejected", label: "Rejected", n: s.rejected, color: "var(--status-critical)" },
  ].filter((p) => p.n > 0);
  return (
    <div className="rounded-xl border bg-card px-4 py-3.5">
      <div className="flex items-center justify-between text-[12.5px]">
        <span className="text-muted-foreground">Decision mix</span>
        <span className="text-muted-foreground">{total} invoices</span>
      </div>
      <div className="mt-2.5 flex h-2 gap-0.5 overflow-hidden rounded-full" role="img" aria-label={parts.map((p) => `${p.label} ${p.n}`).join(", ")}>
        {parts.map((p) => (
          <div key={p.key} style={{ width: `${(p.n / total) * 100}%`, background: p.color }} className="h-full first:rounded-l-full last:rounded-r-full" title={`${p.label}: ${p.n}`} />
        ))}
      </div>
      <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-[12px]">
        {parts.map((p) => (
          <span key={p.key} className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-full" style={{ background: p.color }} />
            {p.label} <span className="font-medium tabular">{p.n}</span>
            <span className="text-muted-foreground">({Math.round((p.n / total) * 100)}%)</span>
          </span>
        ))}
      </div>
    </div>
  );
}

export default function Dashboard() {
  const router = useRouter();
  const { data } = usePoll<{ runs: RunListItem[]; stats: Stats }>("/api/runs", 2500);
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const runs = useMemo(() => data?.runs ?? [], [data]);
  const s = data?.stats;

  const visible = useMemo(() => {
    const term = q.trim().toLowerCase();
    return runs.filter((r) => {
      if (filter !== "all" && r.decision !== filter) return false;
      if (!term) return true;
      return [r.vendorName, r.invoiceNumber, r.poNumber, r.fileName, r.headline].some((v) => v?.toLowerCase().includes(term));
    });
  }, [runs, filter, q]);

  const queue = runs.filter((r) => r.decision === "NEEDS_REVIEW" && r.reviewState !== "resolved" && r.status === "completed");

  return (
    <div className="mx-auto max-w-[1500px] px-4 py-6 md:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Dashboard</h1>
          <p className="mt-1 text-sm text-muted-foreground">Every invoice ClearMatch has processed, what it decided, and why.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" nativeButton={false} render={<a href="/api/export/runs" download />}>
            <Download className="size-4" /> Export runs (Excel)
          </Button>
          <Button nativeButton={false} render={<Link href="/process" />}>
            Process invoices <ArrowRight className="size-4" />
          </Button>
        </div>
      </div>

      <WelcomeBanner />

      <div className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Tile label="Invoices processed" value={s ? String(s.processed) : "—"} sub={s?.avgSeconds ? `avg ${s.avgSeconds.toFixed(1)} s per invoice` : undefined} />
        <Tile label="Auto-approved" value={s ? String(s.autoApproved) : "—"} sub={s && s.processed ? `${Math.round((s.autoApproved / s.processed) * 100)}% straight-through` : undefined} tone="good" />
        <Tile label="Waiting for review" value={s ? String(s.inReview) : "—"} sub="payment on hold" tone="warn" />
        <Tile label="Rejected" value={s ? String(s.rejected) : "—"} sub="duplicates, blocked vendors" tone="bad" />
        <Tile label="Value processed" value={s ? formatINRCompact(s.valueProcessed) : "—"} sub="invoice totals incl. GST" />
        <Tile label="At-risk value stopped" value={s ? formatINRCompact(s.atRiskCaught) : "—"} sub="over-billing, duplicates, bank changes" />
      </div>

      <div className="mt-3 grid gap-3 lg:grid-cols-[2fr_3fr]">
        {s && <DecisionMix s={s} />}
        {s && s.naiveWouldHavePaid > 0 && (
          <div className="flex items-start gap-3 rounded-xl border bg-card px-4 py-3.5">
            <ShieldAlert className="mt-0.5 size-5 shrink-0 text-bad" />
            <div className="text-[13px]">
              <div className="font-medium">
                A basic &ldquo;PO exists · total within PO · new invoice number&rdquo; automation would have auto-paid {s.naiveWouldHavePaid} of these invoices — {formatINR(s.naiveWouldHavePaidValue, { whole: true })} that should not go out.
              </div>
              <div className="mt-0.5 text-muted-foreground">ClearMatch held or blocked each one with the reason: over-billing across split invoices, a reformatted duplicate, a changed bank account.</div>
            </div>
          </div>
        )}
      </div>

      <div className="mt-6 grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <section className="min-w-0 rounded-xl border bg-card">
          <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
            <h2 className="mr-2 font-semibold">Runs</h2>
            {(["all", "APPROVED", "NEEDS_REVIEW", "REJECTED"] as Filter[]).map((f) => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                className={cn("rounded-full px-2.5 py-1 text-xs", filter === f ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:text-foreground")}
              >
                {f === "all" ? "All" : f === "APPROVED" ? "Approved" : f === "NEEDS_REVIEW" ? "Needs review" : "Rejected"}
              </button>
            ))}
            <div className="relative ml-auto w-full sm:w-64">
              <Search className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Vendor, invoice or PO" className="h-8 pl-8 text-sm" />
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead className="text-left text-[11px] text-muted-foreground uppercase">
                <tr className="border-b">
                  <th className="px-4 py-2 font-medium">When</th>
                  <th className="px-2 py-2 font-medium">Vendor · invoice</th>
                  <th className="px-2 py-2 text-right font-medium">Amount</th>
                  <th className="px-2 py-2 font-medium">Decision</th>
                  <th className="px-2 py-2 font-medium">Why</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => (
                  <tr key={r.id} onClick={() => router.push(`/runs/${r.id}`)} className="cursor-pointer border-b last:border-0 hover:bg-muted/50">
                    <td className="px-4 py-2.5 whitespace-nowrap text-muted-foreground">{timeAgo(r.createdAt)}</td>
                    <td className="max-w-[260px] px-2 py-2.5">
                      <div className="truncate font-medium">{r.vendorName ?? r.fileName}</div>
                      <div className="truncate font-mono text-[11.5px] text-muted-foreground">{r.invoiceNumber ?? "—"}{r.poNumber ? ` · ${r.poNumber}` : ""}</div>
                    </td>
                    <td className="px-2 py-2.5 text-right whitespace-nowrap tabular">{formatINR(r.total)}</td>
                    <td className="px-2 py-2.5">
                      <div className="flex flex-col items-start gap-1">
                        <DecisionBadge decision={r.decision} status={r.status} decidedBy={r.decidedBy} />
                        {r.decision === "NEEDS_REVIEW" && r.reviewState !== "resolved" && <RouteChip route={r.route} owner={r.routeOwner} />}
                      </div>
                    </td>
                    <td className="min-w-[280px] px-2 py-2.5 pr-4 text-muted-foreground">
                      <div className="line-clamp-2">{r.status === "completed" || r.status === "failed" ? r.headline : "Processing…"}</div>
                    </td>
                  </tr>
                ))}
                {!visible.length && (
                  <tr>
                    <td colSpan={5} className="px-4 py-10 text-center text-muted-foreground">
                      {data ? "No runs match." : "Loading…"}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <aside className="rounded-xl border bg-card">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <h2 className="font-semibold">Review queue</h2>
            <Link href="/review" className="text-xs text-primary hover:underline">Open queue</Link>
          </div>
          <ul className="divide-y">
            {queue.slice(0, 6).map((r) => (
              <li key={r.id}>
                <Link href={`/runs/${r.id}`} className="block px-4 py-3 hover:bg-muted/50">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[13px] font-medium">{r.vendorName}</span>
                    <span className="text-[12px] tabular">{formatINR(r.total, { whole: true })}</span>
                  </div>
                  <div className="mt-1"><RouteChip route={r.route} owner={r.routeOwner} /></div>
                  <div className="mt-1 line-clamp-2 text-[12px] text-muted-foreground">{r.headline}</div>
                </Link>
              </li>
            ))}
            {!queue.length && (
              <li className="px-4 py-8 text-center text-sm text-muted-foreground">{data ? "Nothing waiting — every invoice is decided." : "Loading…"}</li>
            )}
          </ul>
        </aside>
      </div>
    </div>
  );
}
