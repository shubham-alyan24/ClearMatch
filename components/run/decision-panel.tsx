"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Ban, CheckCircle2, Copy, Loader2, Mail, OctagonX, PencilLine, RotateCcw, ShieldAlert, UserCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { RouteChip } from "@/components/status";
import { Input } from "@/components/ui/input";
import type { ActionView, CheckView, RunView } from "@/lib/client/types";
import { describeCorrection, HEADER_FIELDS, LINE_FIELDS, type Correction, type CorrectionInput } from "@/lib/pipeline/corrections";
import { describeTiming, type PaymentPlan } from "@/lib/pipeline/rules/payment";
import { POLICY, ROUTES, type RouteKey } from "@/lib/policy";
import { formatINR } from "@/lib/util/money";
import { cn } from "@/lib/utils";

const STYLE = {
  APPROVED: { icon: CheckCircle2, title: "Approved for payment", wrap: "border-good/40 bg-good-wash", text: "text-good-text" },
  NEEDS_REVIEW: { icon: AlertTriangle, title: "Needs review", wrap: "border-warn/50 bg-warn-wash", text: "text-warn-text" },
  REJECTED: { icon: Ban, title: "Rejected — not payable", wrap: "border-bad/40 bg-bad-wash", text: "text-bad-text" },
} as const;

export function DecisionPanel({ run, actions, onChanged, canAct = true }: { run: RunView; actions: ActionView[]; onChanged: () => void; canAct?: boolean }) {
  if (!run.decision) return null;
  const s = STYLE[run.decision];
  const Icon = s.icon;
  const naive = run.meta?.naive;
  const open = canAct && run.decision === "NEEDS_REVIEW" && run.reviewState !== "resolved" && run.status === "completed";
  const route = run.route as RouteKey | null;
  return (
    <section className={cn("rounded-xl border-2 p-5", s.wrap)}>
      <div className="flex flex-wrap items-start gap-3">
        <Icon className={cn("mt-0.5 size-7 shrink-0", s.text)} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className={cn("text-lg font-semibold", s.text)}>
              {run.decision === "NEEDS_REVIEW" && route ? `Needs review → ${ROUTES[route].label}` : s.title}
            </h2>
            {run.decidedBy === "reviewer" && <span className="rounded-full bg-background/70 px-2 py-0.5 text-xs">decided by a reviewer</span>}
            {run.reviewState === "waiting_vendor" && <span className="rounded-full bg-background/70 px-2 py-0.5 text-xs">waiting for vendor</span>}
            {route && run.decision === "NEEDS_REVIEW" && <RouteChip route={route} />}
          </div>
          <p className="mt-1 text-[14px] leading-relaxed font-medium">{run.headline}</p>
          {run.summary && <p className="mt-2 text-[13px] leading-relaxed whitespace-pre-line text-foreground/80">{run.summary}</p>}
        </div>
        {(run.atRisk ?? 0) > 0 && (
          <div className="rounded-lg bg-background/80 px-3 py-2 text-right">
            <div className="text-[11px] text-muted-foreground">At risk, stopped</div>
            <div className="text-lg font-semibold tabular">{formatINR(run.atRisk, { whole: true })}</div>
          </div>
        )}
      </div>

      {naive && (
        <div className="mt-4 flex gap-2.5 rounded-lg border bg-background/80 px-3 py-2.5 text-[13px]">
          <ShieldAlert className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div>
            <span className="font-medium">A basic 3-check automation</span>{" "}
            <span className="text-muted-foreground">(PO exists · total within the PO · invoice number not seen before)</span>{" "}
            {naive.decision === "APPROVE" ? (
              run.decision === "APPROVED" ? (
                <span>would also have approved this one.</span>
              ) : (
                <span className="font-medium text-bad-text">
                  would have auto-approved this invoice{(run.atRisk ?? 0) > 0 ? ` and paid ${formatINR(run.atRisk, { whole: true })} that shouldn't go out` : ""}.
                </span>
              )
            ) : (
              <span>
                would have dropped it into a manual queue — {naive.reason.replace(/ → manual queue.*$/, "").toLowerCase()}
                {run.decision === "APPROVED" ? "; ClearMatch resolved it automatically." : ", with no diagnosis or suggested fix."}
              </span>
            )}
          </div>
        </div>
      )}

      {run.decision === "APPROVED" && run.meta?.paymentIfApproved && <PaymentStrip p={run.meta.paymentIfApproved} due={run.meta.paymentDueIfApproved ?? null} />}
      {canAct && run.decision === "APPROVED" && run.status === "completed" && <StopPayment run={run} onChanged={onChanged} />}
      {open && <ReviewControls run={run} onChanged={onChanged} />}
      {canAct && run.status === "failed" && run.reviewState !== "resolved" && <RetryControl runId={run.id} />}
      {!canAct && (
        <p className="mt-4 rounded-lg border bg-background/80 px-3 py-2 text-[12.5px] text-muted-foreground">
          You&apos;re viewing an invoice from someone else&apos;s workspace — read-only. Process it from your own inbox to act on it.
        </p>
      )}
      {run.vendorEmail && <EmailDraft email={run.vendorEmail} />}
      {actions.length > 0 && (
        <div className="mt-4 space-y-1 border-t border-foreground/10 pt-3 text-[12.5px]">
          <div className="font-medium">Audit trail</div>
          {actions.map((a) => (
            <div key={a.id} className="text-muted-foreground">
              {new Date(a.createdAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })} · <span className="text-foreground">{a.actor}</span> ·{" "}
              {a.action === "confirm_po"
                ? `confirmed ${String(a.payload?.poNumber)}`
                : a.action === "stop_payment"
                  ? "stopped the payment and sent the invoice back to review"
                  : a.action === "correct"
                  ? `corrected the reading (${((a.payload?.corrections as Correction[] | undefined) ?? []).map(describeCorrection).join("; ")})`
                  : a.action === "retry"
                  ? `retried as run ${String(a.payload?.newRunId)}`
                  : `${a.action.replace("_", " ")}${a.payload?.overrodePoBalance ? " (overrode PO balance)" : ""}`}
              {a.note ? ` — “${a.note}”` : ""}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function ReviewControls({ run, onChanged }: { run: RunView; onChanged: () => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [correcting, setCorrecting] = useState(false);
  const route = (run.route as RouteKey | null) ?? "ap_reviewer";
  const actor = `${ROUTES[route].owner} (${ROUTES[route].label})`;
  const inferred = (run.checks ?? []).find((c: CheckView) => c.code === "PO_INFERRED");
  const suggested = inferred?.evidence?.suggested as string | undefined;
  const bank = (run.checks ?? []).find((c) => c.code === "BANK_DETAILS_CHANGED");

  async function act(action: string, extra: Record<string, unknown> = {}): Promise<boolean> {
    setBusy(action);
    try {
      const send = (more: Record<string, unknown> = {}) =>
        fetch(`/api/runs/${run.id}/review`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, note, actor, ...extra, ...more }),
        });
      let res = await send();
      let body = await res.json();
      if (!res.ok && body.code === "PO_EXCEEDED") {
        // Approving would bill past what's left on the PO — make the reviewer confirm it explicitly.
        const ok = window.confirm(`This approval goes over the PO:\n\n${body.error}\n\nApprove anyway? The override is recorded in the audit trail.`);
        if (!ok) return false;
        res = await send({ force: true });
        body = await res.json();
      }
      if (!res.ok) throw new Error(body.error ?? "Failed");
      toast.success(action === "confirm_po" ? `Confirmed ${extra.poNumber} — re-checking` : action === "correct" ? "Correction saved — re-checking" : "Saved");
      setNote("");
      onChanged();
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="mt-4 rounded-lg border bg-background p-3.5">
      <div className="mb-2 flex items-center gap-2 text-[13px] font-medium">
        <UserCheck className="size-4" /> Reviewer action <span className="font-normal text-muted-foreground">as {actor}</span>
      </div>
      {bank && (
        <p className="mb-2 rounded-md bg-warn-wash px-2.5 py-1.5 text-[12.5px]">
          Before approving: call the vendor on <b>{String((bank.evidence as { phoneOnFile?: string })?.phoneOnFile ?? "the number on file")}</b> (from the vendor master — not the invoice) and update bank details only through the vendor-master process.
        </p>
      )}
      {suggested && (
        <Button className="mb-3" disabled={!!busy} onClick={() => act("confirm_po", { poNumber: suggested })}>
          Confirm {suggested} and re-check
        </Button>
      )}
      <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note for the audit trail (required to approve or reject)" className="min-h-16 bg-background text-[13px]" />
      <div className="mt-2 flex flex-wrap gap-2">
        <Button variant="outline" disabled={!!busy || !note.trim()} onClick={() => act("approve")}>Approve anyway</Button>
        <Button variant="outline" disabled={!!busy || !note.trim()} onClick={() => act("reject")}>Reject</Button>
        <Button variant="ghost" disabled={!!busy} onClick={() => act("request_info")}>Mark: waiting for vendor</Button>
        {run.extracted && (
          <Button variant="ghost" disabled={!!busy} onClick={() => setCorrecting((v) => !v)}>
            <PencilLine className="size-4" /> {correcting ? "Close correction" : "Correct the reading"}
          </Button>
        )}
      </div>
      {correcting && run.extracted && (
        <CorrectReading
          run={run}
          busy={busy === "correct"}
          onSubmit={(corrections) => act("correct", { corrections }).then((ok) => ok && setCorrecting(false))}
        />
      )}
    </div>
  );
}

/** Reviewer edits values the AI misread; every check then runs again on the corrected reading (no new AI call). */
function CorrectReading({ run, busy, onSubmit }: { run: RunView; busy: boolean; onSubmit: (c: CorrectionInput[]) => void }) {
  const ex = run.extracted!;
  const initial: Record<string, string> = {};
  for (const f of HEADER_FIELDS) initial[f.field] = ex[f.field] == null ? "" : String(ex[f.field]);
  ex.line_items.forEach((l, i) => LINE_FIELDS.forEach((f) => (initial[`line_items.${i}.${f.field}`] = l[f.field] == null ? "" : String(l[f.field]))));
  const [values, setValues] = useState(initial);
  const changed = Object.keys(values).filter((k) => values[k].trim() !== initial[k].trim());
  const field = (path: string, label: string, type = "text") => (
    <label key={path} className="block text-[11.5px] text-muted-foreground">
      {label}
      <Input
        type={type}
        inputMode={type === "number" ? "decimal" : undefined}
        value={values[path]}
        onChange={(e) => setValues((v) => ({ ...v, [path]: e.target.value }))}
        className={cn("mt-0.5 h-8 text-[13px] text-foreground", values[path].trim() !== initial[path].trim() && "border-primary ring-1 ring-primary/40")}
      />
    </label>
  );
  return (
    <div className="mt-3 rounded-lg border border-dashed p-3">
      <p className="mb-2 text-[12.5px] text-muted-foreground">
        Fix any value the AI read wrongly (compare with the document on the left). Every check runs again on the corrected values; the AI is not called again and the change is recorded in the audit trail.
      </p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{HEADER_FIELDS.map((f) => field(f.field, f.label, f.type === "number" ? "number" : f.type === "date" ? "date" : "text"))}</div>
      {ex.line_items.length > 0 && (
        <div className="mt-3 space-y-1.5">
          <div className="text-[12px] font-medium">Line items</div>
          {ex.line_items.slice(0, 15).map((l, i) => (
            <div key={i} className="grid grid-cols-[minmax(0,1fr)_repeat(3,minmax(0,5.5rem))] items-end gap-2">
              <div className="truncate pb-1.5 text-[12.5px]" title={l.description}>{i + 1}. {l.description}</div>
              {LINE_FIELDS.map((f) => field(`line_items.${i}.${f.field}`, f.label, "number"))}
            </div>
          ))}
        </div>
      )}
      <div className="mt-3 flex items-center gap-3">
        <Button disabled={busy || !changed.length} onClick={() => onSubmit(changed.map((path) => ({ path, value: values[path] })))}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : <RotateCcw className="size-4" />} Save {changed.length || ""} correction{changed.length === 1 ? "" : "s"} and re-check
        </Button>
        <span className="text-[12px] text-muted-foreground">{changed.length ? changed.length + " changed" : "No changes yet"}</span>
      </div>
    </div>
  );
}

/** Pull an approved invoice back before the payment run (goods returned, dispute, fraud alert). */
function StopPayment({ run, onChanged }: { run: RunView; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const due = run.meta?.paymentDueIfApproved ?? null;
  async function stop() {
    setBusy(true);
    try {
      const res = await fetch(`/api/runs/${run.id}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "stop_payment", note, actor: "AP reviewer" }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Failed");
      toast.success("Payment stopped — the invoice is back in review");
      setOpen(false);
      setNote("");
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  if (!open) {
    return (
      <div className="mt-3 flex flex-wrap items-center gap-2 text-[12.5px] text-muted-foreground">
        <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
          <OctagonX className="size-3.5" /> Stop payment
        </Button>
        <span>Possible until the payment date{due ? ` (${due})` : ""} — e.g. goods returned, a dispute or a fraud alert.</span>
      </div>
    );
  }
  return (
    <div className="mt-4 rounded-lg border bg-background p-3.5">
      <div className="mb-2 text-[13px] font-medium">Stop this payment and send the invoice back to review</div>
      <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Reason (required, goes in the audit trail) — e.g. 4 chairs returned damaged" className="min-h-16 bg-background text-[13px]" />
      <p className="mt-1.5 text-[12px] text-muted-foreground">Nothing is paid until a person approves it again. The PO quantity stays reserved, and a later re-check can&apos;t release it on its own.</p>
      <div className="mt-2 flex gap-2">
        <Button variant="destructive" disabled={busy || !note.trim()} onClick={stop}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : <OctagonX className="size-4" />} Stop payment
        </Button>
        <Button variant="ghost" disabled={busy} onClick={() => setOpen(false)}>Cancel</Button>
      </div>
    </div>
  );
}

function PaymentStrip({ p, due }: { p: PaymentPlan; due: string | null }) {
  return (
    <div className="mt-4 grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-border text-[12.5px] sm:grid-cols-4">
      <Cell label="Invoice total" value={formatINR(p.gross)} />
      <Cell label={p.tds ? `TDS withheld (${p.tdsRatePct}%)` : "TDS"} value={p.tds ? `− ${formatINR(p.tds)}` : "Not applicable"} hint={p.tdsCategory ?? undefined} />
      <Cell label="Paid to vendor" value={formatINR(p.net)} strong />
      <Cell label="Payment date" value={due ?? p.dueOn ?? "—"} hint={describeTiming(p).replace(/^./, (c) => c.toUpperCase())} />
      {p.msmeCapped && (
        <div className="col-span-full bg-background px-3 py-1.5 text-muted-foreground">
          MSME rule applied: paid within {POLICY.msmeMaxPaymentDays} days instead of the vendor&apos;s {p.vendorTermsDays}-day terms.
        </div>
      )}
    </div>
  );
}

function Cell({ label, value, hint, strong }: { label: string; value: string; hint?: string; strong?: boolean }) {
  return (
    <div className="bg-background px-3 py-2">
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <div className={cn("tabular", strong ? "text-[15px] font-semibold" : "font-medium")}>{value}</div>
      {hint && <div className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{hint}</div>}
    </div>
  );
}

function RetryControl({ runId }: { runId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <div className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border bg-background p-3.5 text-[13px]">
      <span className="flex-1">Processing didn&apos;t finish, so nothing was decided or paid. Retry runs the same file through the full pipeline as a new run; this one stays in the audit trail.</span>
      <Button
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            const res = await fetch(`/api/runs/${runId}/retry`, { method: "POST" });
            const body = await res.json();
            if (!res.ok) throw new Error(body.error ?? "Retry failed");
            router.push(`/runs/${body.id}`);
          } catch (e) {
            toast.error(e instanceof Error ? e.message : String(e));
            setBusy(false);
          }
        }}
      >
        <RotateCcw className="size-4" /> Retry processing
      </Button>
    </div>
  );
}

function EmailDraft({ email }: { email: NonNullable<RunView["vendorEmail"]> }) {
  return (
    <div className="mt-4 rounded-lg border bg-background p-3.5 text-[13px]">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-medium">
          <Mail className="size-4" /> Draft reply to vendor
          <span className="font-normal text-muted-foreground">({email.by === "ai" ? "written by AI from the rule findings" : "template"} · not sent)</span>
        </div>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            navigator.clipboard.writeText(`To: ${email.to}\nSubject: ${email.subject}\n\n${email.body}`);
            toast.success("Copied");
          }}
        >
          <Copy className="size-3.5" /> Copy
        </Button>
      </div>
      <div className="text-muted-foreground">To: {email.to}</div>
      <div className="mb-2 font-medium">{email.subject}</div>
      <div className="whitespace-pre-line text-foreground/85">{email.body}</div>
    </div>
  );
}
