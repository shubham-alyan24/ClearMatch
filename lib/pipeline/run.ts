import "server-only";
import {
  addReviewAction,
  ensureSeeded,
  finishEvent,
  getRun,
  getRunFile,
  loadReference,
  setLedgerStatus,
  startEvent,
  updateRun,
  writeLedger,
  type RunRow,
} from "@/lib/db/repo";
import type { PoConsumption } from "@/lib/domain";
import { ExtractedSchema } from "@/lib/extraction/types";
import { inspectPdf } from "@/lib/pdf";
import { POLICY, ROUTES } from "@/lib/policy";
import { addDays, isIsoDate, todayIso } from "@/lib/util/dates";
import { formatINR } from "@/lib/util/money";
import { maskAccount } from "@/lib/util/normalize";
import { applyCorrections, type Correction, type CorrectionInput } from "./corrections";
import { draftVendorEmail, type VendorEmail } from "./email";
import { runRead, runReceive } from "./read";
import { decide } from "./rules/decide";
import { describePayment, describeTiming, type PaymentPlan } from "./rules/payment";
import { billedByLine, matchLines } from "./rules/po";
import { duplicateChecks } from "./rules/risk";
import { vendorKey } from "./rules/vendor";
import { explainDecision, planLedger, runDecide, runPoMatch, runRisk, runValidate, runVendor } from "./stages";
import { STAGES, stageStatusFromChecks, type Check, type Inspection, type ReadMeta, type RunContext, type StageKey, type StageOutput } from "./types";

type StageFn = (ctx: RunContext) => Promise<StageOutput> | StageOutput;

interface RunMeta {
  inspection?: Inspection;
  readMeta?: ReadMeta;
  naive?: unknown;
  poSource?: string | null;
  planIfApproved?: PoConsumption[];
  paymentDueIfApproved?: string | null;
  paymentIfApproved?: PaymentPlan;
  policyVersion: string;
  stagesMs?: Record<string, number>;
  routeOwner?: string | null;
  /** Every value a reviewer corrected, across all corrections on this run. */
  corrections?: Correction[];
  /** Which stage the latest reviewer-triggered re-run started from. */
  rerunFrom?: "validate" | "vendor";
  /** A person stopped the payment of an approved invoice; only a person can release it again. */
  paymentStopped?: { by: string; note: string; at: string };
}

/** Re-run the balance and duplicate rules against the ledger as it is right now. */
async function recheckBeforePosting(ctx: RunContext): Promise<Check[]> {
  const fresh = await loadReference(ctx.workspaceId);
  const ex = ctx.extracted!;
  const found: Check[] = [];
  if (ctx.po) {
    const lm = matchLines(ex, ctx.po, fresh, ctx.runId);
    for (const c of lm.checks.filter((x) => x.outcome === "review" || x.outcome === "reject")) {
      found.push({ ...c, stage: "act", code: "CHANGED_WHILE_CHECKING", label: "Re-check before posting", message: `The PO balance changed while this invoice was being checked: ${c.message}` });
    }
  }
  for (const c of duplicateChecks(ex, vendorKey(ctx.vendor ?? null, ex), fresh, ctx.file.hash, ctx.runId)) {
    if (c.outcome === "review" || c.outcome === "reject") found.push({ ...c, stage: "act", label: "Re-check before posting", message: `Found on the final re-check: ${c.message}` });
  }
  return found;
}

async function act(ctx: RunContext): Promise<{ out: StageOutput; email: VendorEmail | null; summary: string; meta: Partial<RunMeta> }> {
  let d = ctx.decision!;
  if (!ctx.extracted) {
    const summary = `Needs review: the document could not be read. A person keys it manually. Payment on hold.`;
    return { out: { status: "warn", summary: "No reading → manual keying by AP reviewer", detail: { actions: ["Payment on hold", "Routed to AP reviewer for manual keying"], summary }, checks: [] }, email: null, summary, meta: {} };
  }
  const now = new Date().toISOString();
  // Final re-check against the ledger as it is NOW: another invoice may have used the PO balance (or
  // the same invoice may have been posted) while this one was being checked. Narrows the race window
  // from seconds to milliseconds; true serialisation would need a database lock.
  const recheck = d.decision === "APPROVED" ? await recheckBeforePosting(ctx) : [];
  if (recheck.length) {
    // The findings are returned as this stage's checks (runStages adds them to ctx.checks).
    ctx.decision = decide([...ctx.checks, ...recheck]);
    d = ctx.decision;
  }
  const approved = d.decision === "APPROVED";
  const plan = planLedger(ctx, approved, now);
  await writeLedger(ctx.workspaceId ?? "main", ctx.runId, plan.invoice, plan.consumption);
  const ifApproved = planLedger(ctx, true, now);
  const summary = explainDecision(ctx, plan);
  const email = approved ? null : await draftVendorEmail(ctx);

  const actions: string[] = [];
  if (recheck.length) actions.push("Final re-check before posting found a change since the checks ran — the invoice was held instead of posted.");
  if (approved) {
    actions.push(`Posted to the AP ledger as approved (${plan.invoice.id}).`);
    if (ctx.po) {
      const used = plan.consumption.map((c) => `line ${c.lineNo}: ${c.qty}`).join(", ");
      actions.push(`${ctx.po.poNumber} balance reduced (${used || "header-level"}).`);
    }
    const p = plan.payment;
    actions.push(`Payment scheduled for ${plan.invoice.paymentDueOn ?? "—"} (${describeTiming(p)}): ${describePayment(p)}, to the account on file (${ctx.vendor?.bankName} ${maskAccount(ctx.vendor?.bankAccount)}).`);
    if (p.tds) actions.push(`TDS of ${formatINR(p.tds)} recorded as payable to the government (deposit and Form 16A to the vendor follow the monthly TDS cycle).`);
  } else if (d.decision === "NEEDS_REVIEW") {
    const route = ROUTES[d.route ?? "ap_reviewer"];
    actions.push("Payment on hold — nothing is paid until a person decides.");
    actions.push(`Routed to ${route.label} (${route.owner}).`);
    actions.push(
      ctx.po && ctx.poSource !== "inferred"
        ? `Recorded as 'in review': it reserves its quantity on ${ctx.po.poNumber} (so no other invoice can claim it) and a re-sent copy is caught as a duplicate.`
        : "Recorded as 'in review' so a re-sent copy is caught as a duplicate.",
    );
    if (ctx.checks.some((c) => c.code === "BANK_DETAILS_CHANGED" || c.code === "BANK_ACCOUNT_OF_OTHER_VENDOR" || c.code === "INSTRUCTION_TEXT")) {
      actions.push("No email to the contacts printed on this invoice. Verification task: call the vendor on the number in the vendor master.");
    }
  } else {
    actions.push("Recorded as rejected — nothing posted for payment.");
  }
  if (email) actions.push(`Reply to vendor drafted (${email.by === "ai" ? "AI-written, from rule facts" : "template"}) — not sent until a person clicks send.`);

  return {
    out: {
      status: approved ? "pass" : d.decision === "REJECTED" ? "fail" : "warn",
      summary: approved
        ? `Posted · payment ${plan.invoice.paymentDueOn ?? "scheduled"}`
        : d.decision === "REJECTED"
          ? `Rejected · ${email ? "reply to vendor drafted" : "no payment"}`
          : `On hold → ${ROUTES[d.route ?? "ap_reviewer"].label} (${ROUTES[d.route ?? "ap_reviewer"].owner})`,
      detail: { actions, summary, email, ledgerId: plan.invoice.id, paymentDueOn: plan.invoice.paymentDueOn, payment: approved ? plan.payment : null, paymentIfApproved: ifApproved.payment },
      checks: recheck,
    },
    email,
    summary,
    meta: {
      planIfApproved: ifApproved.consumption,
      paymentDueIfApproved: ifApproved.invoice.paymentDueOn,
      paymentIfApproved: ifApproved.payment,
    },
  };
}

async function runStages(ctx: RunContext, keys: StageKey[], seqStart: number): Promise<{ email: VendorEmail | null; summary: string; meta: Partial<RunMeta>; stagesMs: Record<string, number> }> {
  let seq = seqStart;
  let email: VendorEmail | null = null;
  let summary = "";
  let meta: Partial<RunMeta> = {};
  const stagesMs: Record<string, number> = {};

  const fns: Record<StageKey, StageFn> = {
    receive: runReceive,
    read: runRead,
    validate: runValidate,
    vendor: runVendor,
    po_match: runPoMatch,
    risk: runRisk,
    decide: runDecide,
    act: async (c) => {
      const res = await act(c);
      email = res.email;
      summary = res.summary;
      meta = res.meta;
      return res.out;
    },
  };

  for (const key of keys) {
    const stage = STAGES.find((s) => s.key === key)!;
    const started = Date.now();
    const eventId = await startEvent({ runId: ctx.runId, attempt: ctx.attempt, seq: seq++, stage: key, title: stage.title });
    const needsReading = ["validate", "vendor", "po_match", "risk"].includes(key);
    if (needsReading && !ctx.extracted) {
      await finishEvent(eventId, { status: "skipped", summary: "Skipped — nothing reliable was read", detail: {}, startedAt: started });
      continue;
    }
    try {
      const out = await fns[key](ctx);
      ctx.checks.push(...out.checks);
      await finishEvent(eventId, { status: out.status ?? stageStatusFromChecks(out.checks), summary: out.summary, detail: { ...out.detail, checks: out.checks }, startedAt: started });
      stagesMs[key] = Date.now() - started;
      if (key === "read" && ctx.extracted) {
        const ex = ctx.extracted;
        await updateRun(ctx.runId, { vendorName: ex.vendor_name, invoiceNumber: ex.invoice_number, invoiceDate: ex.invoice_date, total: ex.total, extracted: ex });
      }
      // Validation may normalise the reading (e.g. GST-inclusive prices → taxable values); later stages
      // and reviewer re-checks must use the normalised values.
      if (key === "validate" && ctx.extracted) await updateRun(ctx.runId, { extracted: ctx.extracted });
      if (key === "vendor") await updateRun(ctx.runId, { vendorId: ctx.vendor?.id ?? null, vendorName: ctx.vendor?.legalName ?? ctx.extracted?.vendor_name ?? null });
      if (key === "po_match") await updateRun(ctx.runId, { poNumber: ctx.po?.poNumber ?? null });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await finishEvent(eventId, { status: "fail", summary: `System error: ${msg.slice(0, 200)}`, detail: { error: msg }, startedAt: started });
      throw err;
    }
  }
  return { email, summary, meta, stagesMs };
}

async function finalize(ctx: RunContext, res: { email: VendorEmail | null; summary: string; meta: Partial<RunMeta>; stagesMs: Record<string, number> }, prevMeta?: RunMeta) {
  const d = ctx.decision!;
  const naive = ctx.extracted ? (await import("./rules/decide")).naiveVerdict(ctx.extracted, ctx.ref, ctx.runId) : null;
  const meta: RunMeta = {
    ...(prevMeta ?? { policyVersion: POLICY.version }),
    ...res.meta,
    inspection: ctx.inspection ? { ...ctx.inspection, text: ctx.inspection.text.slice(0, 4000) } : prevMeta?.inspection,
    readMeta: ctx.readMeta ?? prevMeta?.readMeta,
    naive: prevMeta?.naive ?? naive,
    poSource: ctx.poSource ?? null,
    policyVersion: POLICY.version,
    stagesMs: { ...(prevMeta?.stagesMs ?? {}), ...res.stagesMs },
    // Buyer-routed items go to the person who raised the PO.
    routeOwner: d.route === "buyer" && ctx.po ? ctx.po.requester : d.route ? ROUTES[d.route].owner : null,
  };
  await updateRun(ctx.runId, {
    status: "completed",
    finishedAt: new Date().toISOString(),
    decision: d.decision,
    decidedBy: "rules",
    reviewState: d.decision === "NEEDS_REVIEW" ? "open" : null,
    route: d.route,
    headline: d.headline,
    summary: res.summary,
    atRisk: d.atRisk,
    checks: ctx.checks,
    vendorEmail: res.email,
    meta,
    poNumber: ctx.po?.poNumber ?? null,
  });
}

/** Full pipeline for a newly uploaded invoice. */
export async function executeRun(runId: string): Promise<void> {
  const run = await getRun(runId);
  if (!run) return;
  try {
    const data = await getRunFile(runId);
    if (!data) throw new Error("File missing");
    await ensureSeeded();
    const ref = await loadReference(run.workspaceId);
    const ctx: RunContext = {
      runId,
      workspaceId: run.workspaceId,
      preferCache: Boolean((run.meta as { preferCache?: boolean } | null)?.preferCache),
      attempt: run.attempt,
      today: todayIso(),
      file: { name: run.fileName, mime: run.mimeType, size: run.fileSize, hash: run.fileHash, bytes: new Uint8Array(Buffer.from(data, "base64")) },
      ref,
      checks: [],
    };
    await updateRun(runId, { status: "running" });
    const res = await runStages(ctx, STAGES.map((s) => s.key), 0);
    await finalize(ctx, res);
  } catch (err) {
    await failRun(runId, err);
  }
}

/** Reviewer confirmed the suggested PO: re-run from the vendor stage with that PO (no new AI reading). */
export async function rerunWithPo(runId: string, poNumber: string): Promise<void> {
  return rerunFrom(runId, "vendor", { poNumber });
}

/** Reviewer corrected the reading (already saved on the run): re-run every check from Validate. No new AI reading. */
export async function rerunAfterCorrection(runId: string): Promise<void> {
  return rerunFrom(runId, "validate", {});
}

async function rerunFrom(runId: string, from: "validate" | "vendor", opts: { poNumber?: string }): Promise<void> {
  const run = await getRun(runId);
  if (!run || !run.extracted) return;
  try {
    const data = await getRunFile(runId);
    const ref = await loadReference(run.workspaceId);
    const prevMeta = (run.meta ?? { policyVersion: POLICY.version }) as RunMeta;
    const keep = from === "validate" ? ["receive", "read"] : ["receive", "read", "validate"];
    const priorChecks = ((run.checks ?? []) as RunContext["checks"]).filter((c) => keep.includes(c.stage));
    const bytes = data ? new Uint8Array(Buffer.from(data, "base64")) : new Uint8Array();
    // A PO the reviewer already confirmed stays confirmed when the reading is corrected later.
    const poNumber = opts.poNumber ?? (prevMeta.poSource === "confirmed" && run.poNumber ? run.poNumber : undefined);
    let inspection = prevMeta.inspection;
    if (from === "validate" && inspection?.kind === "digital" && bytes.length) {
      // The stored inspection text is truncated; the grounding check needs the full text layer.
      const insp = await inspectPdf(bytes).catch(() => null);
      if (insp) inspection = { ...inspection, text: insp.text, hiddenText: insp.hiddenText };
    }
    const ctx: RunContext = {
      runId,
      workspaceId: run.workspaceId,
      attempt: run.attempt + 1,
      today: todayIso(),
      file: { name: run.fileName, mime: run.mimeType, size: run.fileSize, hash: run.fileHash, bytes },
      ref,
      inspection,
      readMeta: prevMeta.readMeta,
      extracted: ExtractedSchema.parse(run.extracted),
      checks: [...priorChecks, ...(prevMeta.paymentStopped ? [stoppedCheck(prevMeta.paymentStopped)] : [])],
      overrides: poNumber ? { poNumber } : undefined,
      corrections: prevMeta.corrections,
    };
    await updateRun(runId, { status: "running", attempt: ctx.attempt });
    const stages: StageKey[] = from === "validate" ? ["validate", "vendor", "po_match", "risk", "decide", "act"] : ["vendor", "po_match", "risk", "decide", "act"];
    const res = await runStages(ctx, stages, 100);
    await finalize(ctx, { ...res, meta: { ...res.meta, rerunFrom: from } }, prevMeta);
  } catch (err) {
    await failRun(runId, err);
  }
}

/** Keeps a stopped payment on hold through any later re-check: the rules can't release what a person stopped. */
function stoppedCheck(s: NonNullable<RunMeta["paymentStopped"]>): Check {
  return {
    code: "PAYMENT_STOPPED",
    stage: "decide",
    outcome: "review",
    route: "ap_reviewer",
    label: "Payment stopped",
    message: `Payment was stopped by ${s.by}: "${s.note}". Only a person can release it.`,
  };
}

async function failRun(runId: string, err: unknown) {
  const msg = err instanceof Error ? err.message : String(err);
  console.error(`[run ${runId}]`, err);
  await updateRun(runId, {
    status: "failed",
    error: msg.slice(0, 500),
    decision: "NEEDS_REVIEW",
    decidedBy: "rules",
    reviewState: "open",
    route: "ap_reviewer",
    headline: "The process hit a system error, so the invoice was sent to a person. Nothing was paid.",
    finishedAt: new Date().toISOString(),
  });
}

// ── reviewer actions ──
export type ReviewAction = "approve" | "reject" | "request_info" | "confirm_po" | "correct" | "stop_payment";

/** Which PO lines an approval would push past what's left (other approved + pending invoices excluded from "left"). */
async function overageIfApproved(run: RunRow, plan: PoConsumption[]): Promise<string[]> {
  if (!plan.length) return [];
  const ref = await loadReference(run.workspaceId);
  const usage = billedByLine(ref, run.id);
  const problems: string[] = [];
  for (const c of plan) {
    const line = ref.poLines.find((l) => l.poNumber === c.poNumber && l.lineNo === c.lineNo);
    if (!line) continue;
    const left = line.qty - (usage.get(`${c.poNumber}#${c.lineNo}`)?.qty ?? 0);
    if (c.qty > left + 1e-9) {
      problems.push(`${c.poNumber} line ${c.lineNo}: approving bills ${c.qty} but only ${Math.max(0, left)} is left (over by ${c.qty - Math.max(0, left)}, ${formatINR((c.qty - Math.max(0, left)) * line.unitPrice)} before GST)`);
    }
  }
  return problems;
}

/**
 * Stop the payment of an approved invoice before the payment run (e.g. goods returned, a dispute, a fraud
 * alert). The invoice goes back to review with its PO quantity still reserved; once the payment date has
 * passed the money has gone out, so the answer is a debit note / recovery instead.
 */
async function stopPayment(run: RunRow, opts: { note: string | null; actor: string }): Promise<{ ok: boolean; error?: string }> {
  if (run.decision !== "APPROVED" || run.status !== "completed") return { ok: false, error: "Only an approved invoice has a payment to stop." };
  const note = opts.note?.trim();
  if (!note) return { ok: false, error: "Give the reason for stopping the payment (it goes in the audit trail)." };
  const meta = (run.meta ?? {}) as RunMeta;
  const due = meta.paymentDueIfApproved ?? null;
  if (due && due < todayIso()) {
    return { ok: false, error: `The payment was due on ${due} and has gone out in that payment run. Raise a debit note or recovery with the vendor instead.` };
  }
  await addReviewAction({ runId: run.id, action: "stop_payment", note, actor: opts.actor });
  // Back to 'in review': it keeps reserving its PO quantity (so nothing else can claim it) and stays a duplicate guard.
  await setLedgerStatus(run.id, "in_review", null, meta.poSource === "inferred" ? [] : (meta.planIfApproved ?? []));
  await updateRun(run.id, {
    decision: "NEEDS_REVIEW",
    decidedBy: "reviewer",
    reviewState: "open",
    route: "ap_reviewer",
    headline: `Payment stopped by ${opts.actor}: ${note}. Back in review — approve, correct or reject it.`,
    meta: { ...meta, routeOwner: ROUTES.ap_reviewer.owner, paymentStopped: { by: opts.actor, note, at: new Date().toISOString() } },
  });
  return { ok: true };
}

export async function applyReview(
  run: RunRow,
  action: ReviewAction,
  opts: { note: string | null; poNumber?: string; actor: string; force?: boolean; corrections?: CorrectionInput[] },
): Promise<{ ok: boolean; error?: string; code?: string; rerun?: "po" | "correction" }> {
  if (run.status === "running" || run.status === "queued") return { ok: false, error: "Run is still in progress" };
  if (action === "stop_payment") return stopPayment(run, opts);
  if (run.decision !== "NEEDS_REVIEW" || run.reviewState === "resolved") return { ok: false, error: "This run is not waiting for review" };
  if (run.status === "failed" && (action === "approve" || action === "confirm_po")) {
    return { ok: false, error: "Processing didn't finish for this invoice — use Retry first (nothing can be approved without a complete check)." };
  }
  const meta = (run.meta ?? {}) as RunMeta;

  if (action === "confirm_po") {
    if (!opts.poNumber) return { ok: false, error: "poNumber required" };
    await addReviewAction({ runId: run.id, action, note: opts.note, payload: { poNumber: opts.poNumber }, actor: opts.actor });
    return { ok: true, rerun: "po" };
  }
  if (action === "correct") {
    if (run.status !== "completed" || !run.extracted) return { ok: false, error: "There is no completed reading to correct. Use Retry first." };
    const res = applyCorrections(ExtractedSchema.parse(run.extracted), opts.corrections ?? []);
    if (!res.ok) return { ok: false, error: res.error };
    await addReviewAction({ runId: run.id, action, note: opts.note, payload: { corrections: res.changes }, actor: opts.actor });
    // Save the corrected reading first; the re-run picks it up (and keeps every earlier correction).
    await updateRun(run.id, {
      extracted: res.extracted,
      invoiceNumber: res.extracted.invoice_number,
      invoiceDate: res.extracted.invoice_date,
      total: res.extracted.total,
      meta: { ...meta, corrections: [...(meta.corrections ?? []).filter((c) => !res.changes.some((n) => n.path === c.path)), ...res.changes] },
    });
    return { ok: true, rerun: "correction" };
  }
  if ((action === "approve" || action === "reject") && !opts.note?.trim()) {
    return { ok: false, error: "A note is required when a person overrides or decides" };
  }
  if (action === "approve" && !opts.force) {
    // Re-check against the ledger as it is now — things may have changed since the run.
    const over = await overageIfApproved(run, meta.planIfApproved ?? []);
    if (over.length) return { ok: false, code: "PO_EXCEEDED", error: `${over.join("; ")}.` };
  }
  await addReviewAction({ runId: run.id, action, note: opts.note, actor: opts.actor, payload: opts.force ? { overrodePoBalance: true } : undefined });

  if (action === "approve") {
    const due = meta.paymentDueIfApproved ?? (run.invoiceDate && isIsoDate(run.invoiceDate) ? addDays(run.invoiceDate, 30) : null);
    await setLedgerStatus(run.id, "approved", due, meta.planIfApproved ?? []);
    await updateRun(run.id, { decision: "APPROVED", decidedBy: "reviewer", reviewState: "resolved", headline: `Approved by reviewer: ${opts.note}`, summary: `${run.summary ?? ""}\n\nReviewer approved: "${opts.note}". Payment scheduled for ${due ?? "—"}${meta.paymentIfApproved ? `: ${describePayment(meta.paymentIfApproved)}` : ""}.` });
  } else if (action === "reject") {
    await setLedgerStatus(run.id, "rejected", null, []);
    await updateRun(run.id, { decision: "REJECTED", decidedBy: "reviewer", reviewState: "resolved", headline: `Rejected by reviewer: ${opts.note}` });
  } else if (action === "request_info") {
    await updateRun(run.id, { reviewState: "waiting_vendor" });
  }
  return { ok: true };
}
