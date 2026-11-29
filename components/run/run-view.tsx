"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ChevronDown, Download, FileText, RotateCcw } from "lucide-react";
import { ByTag, DecisionBadge, StageIcon } from "@/components/status";
import { STAGES } from "@/lib/pipeline/types";
import type { EventView, RunPayload } from "@/lib/client/types";
import { usePoll } from "@/lib/client/use-poll";
import { formatINR } from "@/lib/util/money";
import { cn } from "@/lib/utils";
import { DecisionPanel } from "./decision-panel";
import { StageDetail } from "./stage-details";

const isLive = (d: RunPayload | null) => !d || d.run.status === "queued" || d.run.status === "running";

export function RunViewPage({ id }: { id: string }) {
  const { data, error, refresh } = usePoll<RunPayload>(`/api/runs/${id}`, 600, isLive);
  const [now, setNow] = useState(() => Date.now());
  const live = isLive(data);

  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(t);
  }, [live]);

  // Latest attempt wins per stage (a reviewer confirmation re-runs the later stages).
  const byStage = useMemo(() => {
    const map = new Map<string, EventView>();
    for (const e of data?.events ?? []) {
      const cur = map.get(e.stage);
      if (!cur || e.attempt > cur.attempt || (e.attempt === cur.attempt && e.seq > cur.seq)) map.set(e.stage, e);
    }
    return map;
  }, [data]);

  if (error && !data) {
    return (
      <div className="p-8">
        <p className="text-bad-text">Couldn&apos;t load this run: {error}</p>
        <Link href="/" className="text-sm text-primary underline">Back to dashboard</Link>
      </div>
    );
  }
  if (!data) return <div className="p-8 text-muted-foreground">Loading run…</div>;

  const { run, actions } = data;
  const own = data.ownWorkspace !== false;
  const elapsed = ((run.finishedAt ? new Date(run.finishedAt).getTime() : now) - new Date(run.createdAt).getTime()) / 1000;
  const doneCount = STAGES.filter((s) => {
    const e = byStage.get(s.key);
    return e && e.status !== "running";
  }).length;
  const reran = run.attempt > 1;
  const isImage = run.mimeType.startsWith("image/");

  return (
    <div className="mx-auto max-w-[1600px] px-4 py-5 md:px-6">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Link href="/" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" /> Dashboard
        </Link>
        <span className="text-muted-foreground/50">/</span>
        <h1 className="text-lg font-semibold">
          {run.invoiceNumber ? `Invoice ${run.invoiceNumber}` : run.fileName}
          {run.vendorName && <span className="font-normal text-muted-foreground"> · {run.vendorName}</span>}
        </h1>
        <DecisionBadge decision={run.decision} status={run.status} decidedBy={run.decidedBy} />
        <div className="ml-auto flex items-center gap-3 text-xs text-muted-foreground tabular">
          {run.total !== null && <span className="text-sm font-semibold text-foreground">{formatINR(run.total)}</span>}
          <span>{live ? `Running · ${elapsed.toFixed(1)}s` : `Finished in ${elapsed.toFixed(1)}s`}</span>
          <span className="font-mono">{run.id}</span>
          {!live && (
            <a href={`/api/runs/${run.id}/export`} className="inline-flex items-center gap-1 text-primary hover:underline" title="Everything that was read, checked, decided and done — as JSON">
              <Download className="size-3.5" /> Audit record
            </a>
          )}
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="lg:sticky lg:top-4 lg:self-start">
          <div className="overflow-hidden rounded-xl border bg-card">
            <div className="flex items-center gap-2 border-b px-3 py-2 text-xs text-muted-foreground">
              <FileText className="size-3.5" /> {run.fileName}
              <a href={`/api/runs/${run.id}/file`} target="_blank" className="ml-auto text-primary hover:underline" rel="noreferrer">Open</a>
            </div>
            {isImage ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={`/api/runs/${run.id}/file`} alt="Uploaded invoice" className="max-h-[78vh] w-full object-contain" />
            ) : (
              <iframe src={`/api/runs/${run.id}/file#toolbar=0&navpanes=0&view=FitH`} title="Invoice" className="h-[78vh] w-full bg-white" />
            )}
          </div>
        </div>

        <div className="space-y-4">
          {run.status === "completed" || run.status === "failed" ? (
            <DecisionPanel run={run} actions={actions} onChanged={refresh} canAct={own} />
          ) : (
            <div className="rounded-xl border bg-card p-4">
              <div className="flex items-center justify-between text-sm">
                <span className="font-medium">Processing — stage {Math.min(doneCount + 1, STAGES.length)} of {STAGES.length}</span>
                <span className="text-muted-foreground tabular">{elapsed.toFixed(1)}s</span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
                <div className="h-full rounded-full bg-primary transition-all duration-300" style={{ width: `${(doneCount / STAGES.length) * 100}%` }} />
              </div>
            </div>
          )}

          {reran && (
            <div className="flex items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-[13px]">
              <RotateCcw className="size-4 text-primary" /> {run.meta?.rerunFrom === "validate" ? "Stages 3–8 were re-run on the reviewer's corrected values" : "Stages 4–8 were re-run after a reviewer action"} (attempt {run.attempt}). The AI reading was reused, not repeated.
            </div>
          )}

          <ol className="space-y-2">
            {STAGES.map((s, i) => (
              <StageRow key={s.key} index={i} stage={s} event={byStage.get(s.key)} runDone={!live} />
            ))}
          </ol>
          {run.error && <p className="text-xs text-bad-text">System error: {run.error}</p>}
        </div>
      </div>
    </div>
  );
}

function StageRow({ index, stage, event, runDone }: { index: number; stage: (typeof STAGES)[number]; event?: EventView; runDone: boolean }) {
  const status = event?.status ?? (runDone ? "skipped" : "pending");
  const auto = status === "warn" || status === "fail";
  const [open, setOpen] = useState<boolean | null>(null);
  const expanded = open ?? auto;
  const canOpen = Boolean(event && event.status !== "running");
  return (
    <li
      className={cn(
        "rounded-xl border bg-card transition-colors",
        status === "running" && "border-primary/50 ring-2 ring-primary/15",
        status === "warn" && "border-warn/50",
        status === "fail" && "border-bad/40",
      )}
    >
      <button
        type="button"
        className="flex w-full items-start gap-3 px-3.5 py-3 text-left disabled:cursor-default"
        onClick={() => canOpen && setOpen(!expanded)}
        disabled={!canOpen}
        aria-expanded={expanded}
      >
        <StageIcon status={status} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] text-muted-foreground tabular">{index + 1}</span>
            <span className="text-[14px] font-medium">{stage.title}</span>
            <ByTag by={stage.by} />
            {event?.durationMs !== null && event?.durationMs !== undefined && (
              <span className="text-[11px] text-muted-foreground tabular">{event.durationMs < 1000 ? `${event.durationMs} ms` : `${(event.durationMs / 1000).toFixed(1)} s`}</span>
            )}
          </div>
          <div className={cn("mt-0.5 text-[13px] leading-snug", event ? "text-foreground/85" : "text-muted-foreground")}>
            {status === "running" ? <span className="text-primary">{stage.blurb}…</span> : event?.summary ?? stage.blurb}
          </div>
        </div>
        {canOpen && <ChevronDown className={cn("mt-1 size-4 shrink-0 text-muted-foreground transition-transform", expanded && "rotate-180")} />}
      </button>
      {expanded && event && (
        <div className="border-t px-3.5 py-3">
          <StageDetail stage={stage.key} detail={event.detail} />
        </div>
      )}
    </li>
  );
}
