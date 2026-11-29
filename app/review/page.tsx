"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Clock } from "lucide-react";
import { DecisionBadge, RouteChip } from "@/components/status";
import { usePoll } from "@/lib/client/use-poll";
import { POLICY, ROUTES, type RouteKey } from "@/lib/policy";
import { cn } from "@/lib/utils";
import { formatINR } from "@/lib/util/money";
import type { RunListItem } from "@/app/api/runs/route";

/** When the item landed in the queue (the run finished), as a timestamp. */
const since = (r: RunListItem) => new Date(r.finishedAt ?? r.createdAt).getTime();

function ageLabel(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60_000));
  if (min < 60) return `${min} min`;
  const h = Math.round(min / 60);
  if (h < 48) return `${h} h`;
  return `${Math.round(h / 24)} days`;
}

export default function ReviewPage() {
  const { data } = usePoll<{ runs: RunListItem[] }>("/api/runs", 3000);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  const runs = data?.runs ?? [];
  const sla = POLICY.reviewSlaHours * 3_600_000;
  // Oldest first: the longest-waiting exception is the one most likely to hurt (late fees, MSME limit, vendor relations).
  const open = runs
    .filter((r) => r.decision === "NEEDS_REVIEW" && r.reviewState !== "resolved" && r.status !== "running")
    .sort((a, b) => since(a) - since(b));
  const overdue = open.filter((r) => now - since(r) > sla).length;
  const oldest = open[0];
  const resolved = runs.filter((r) => r.decidedBy === "reviewer").slice(0, 10);
  const groups = (Object.keys(ROUTES) as RouteKey[])
    .map((route) => ({ route, items: open.filter((r) => (r.route ?? "ap_reviewer") === route) }))
    .filter((g) => g.items.length);

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 md:px-8">
      <h1 className="text-2xl font-semibold">Review queue</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Exceptions only. Each item names who owns it and why — payment stays on hold until that person decides. Highest-risk owners first; within each owner, the longest-waiting item first.
      </p>
      {open.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-x-6 gap-y-1 rounded-lg border bg-card px-4 py-2.5 text-[13px]">
          <span><b className="tabular">{open.length}</b> open</span>
          {oldest && <span>Oldest waiting <b>{ageLabel(now - since(oldest))}</b></span>}
          <span className={cn(overdue ? "font-medium text-warn-text" : "text-muted-foreground")}>
            {overdue} past the {POLICY.reviewSlaHours / 24}-day review target
          </span>
        </div>
      )}

      {!data && <p className="mt-8 text-muted-foreground">Loading…</p>}
      {data && !groups.length && <p className="mt-8 rounded-xl border bg-card p-8 text-center text-muted-foreground">Nothing waiting for review.</p>}

      <div className="mt-6 space-y-6">
        {groups.map(({ route, items }) => (
          <section key={route}>
            <h2 className="mb-2 text-sm font-semibold">
              {ROUTES[route].label} <span className="font-normal text-muted-foreground">· {ROUTES[route].owner} · {items.length}</span>
            </h2>
            <ul className="divide-y rounded-xl border bg-card">
              {items.map((r) => (
                <li key={r.id}>
                  <Link href={`/runs/${r.id}`} className="flex flex-wrap items-start gap-3 px-4 py-3 hover:bg-muted/50">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{r.vendorName ?? r.fileName}</span>
                        <span className="font-mono text-xs text-muted-foreground">{r.invoiceNumber}</span>
                        {r.reviewState === "waiting_vendor" && <span className="rounded bg-muted px-1.5 text-[11px]">waiting for vendor</span>}
                      </div>
                      <p className="mt-1 text-[13px] text-muted-foreground">{r.headline}</p>
                    </div>
                    <div className="text-right">
                      <div className="font-semibold tabular">{formatINR(r.total)}</div>
                      <div
                        className={cn(
                          "mt-0.5 inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px]",
                          now - since(r) > sla ? "bg-warn-wash font-medium text-warn-text" : "text-muted-foreground",
                        )}
                        title={`In the queue since ${new Date(since(r)).toLocaleString("en-IN")}`}
                      >
                        <Clock className="size-3" /> waiting {ageLabel(now - since(r))}
                        {now - since(r) > sla ? " · past target" : ""}
                      </div>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>

      {resolved.length > 0 && (
        <section className="mt-10">
          <h2 className="mb-2 text-sm font-semibold">Recently decided by a person</h2>
          <ul className="divide-y rounded-xl border bg-card">
            {resolved.map((r) => (
              <li key={r.id}>
                <Link href={`/runs/${r.id}`} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-[13px] hover:bg-muted/50">
                  <DecisionBadge decision={r.decision} status={r.status} decidedBy={r.decidedBy} />
                  <span className="font-medium">{r.vendorName}</span>
                  <span className="font-mono text-xs text-muted-foreground">{r.invoiceNumber}</span>
                  <RouteChip route={r.route} owner={r.routeOwner} />
                  <span className="ml-auto tabular">{formatINR(r.total)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
