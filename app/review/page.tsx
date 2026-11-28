"use client";

import Link from "next/link";
import { DecisionBadge, RouteChip } from "@/components/status";
import { timeAgo, usePoll } from "@/lib/client/use-poll";
import { ROUTES, type RouteKey } from "@/lib/policy";
import { formatINR } from "@/lib/util/money";
import type { RunListItem } from "@/app/api/runs/route";

export default function ReviewPage() {
  const { data } = usePoll<{ runs: RunListItem[] }>("/api/runs", 3000);
  const runs = data?.runs ?? [];
  const open = runs.filter((r) => r.decision === "NEEDS_REVIEW" && r.reviewState !== "resolved" && r.status !== "running");
  const resolved = runs.filter((r) => r.decidedBy === "reviewer").slice(0, 10);
  const groups = (Object.keys(ROUTES) as RouteKey[])
    .map((route) => ({ route, items: open.filter((r) => (r.route ?? "ap_reviewer") === route) }))
    .filter((g) => g.items.length);

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 md:px-8">
      <h1 className="text-2xl font-semibold">Review queue</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Exceptions only. Each item names who owns it and why — payment stays on hold until that person decides. Highest-risk owners first.
      </p>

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
                      <div className="text-xs text-muted-foreground">{timeAgo(r.createdAt)}</div>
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
