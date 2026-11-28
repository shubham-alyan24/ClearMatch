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
import { POLICY, ROUTES } from "@/lib/policy";
import { addDays, isIsoDate, todayIso } from "@/lib/util/dates";
import { formatINR } from "@/lib/util/money";
import { maskAccount } from "@/lib/util/normalize";
import { draftVendorEmail, type VendorEmail } from "./email";
import { runRead, runReceive } from "./read";
import { explainDecision, planLedger, runDecide, runPoMatch, runRisk, runValidate, runVendor } from "./stages";
import { STAGES, stageStatusFromChecks, type Inspection, type ReadMeta, type RunContext, type StageKey, type StageOutput } from "./types";

type StageFn = (ctx: RunContext) => Promise<StageOutput> | StageOutput;

interface RunMeta {
  inspection?: Inspection;
  readMeta?: ReadMeta;
  naive?: unknown;
  poSource?: string | null;
  planIfApproved?: PoConsumption[];
  paymentDueIfApproved?: string | null;
  policyVersion: string;
  stagesMs?: Record<string, number>;
  routeOwner?: string | null;
}

async function act(ctx: RunContext): Promise<{ out: StageOutput; email: VendorEmail | null; summary: string; meta: Partial<RunMeta> }> {
  const d = ctx.decision!;
  if (!ctx.extracted) {
    const summary = `Needs review: the document could not be read. A person keys it manually. Payment on hold.`;
    return { out: { status: "warn", summary: "No reading → manual keying by AP reviewer", detail: { actions: ["Payment on hold", "Routed to AP reviewer for manual keying"], summary }, checks: [] }, email: null, summary, meta: {} };
  }
  const now = new Date().toISOString();
  const approved = d.decision === "APPROVED";
  const plan = planLedger(ctx, approved, now);
  await writeLedger(ctx.runId, plan.invoice, plan.consumption);
  const ifApproved = planLedger(ctx, true, now);
  const summary = explainDecision(ctx, plan);
  const email = d.decision === "APPROVED" ? null : await draftVendorEmail(ctx);

  const actions: string[] = [];
  if (approved) {
    actions.push(`Posted to the AP ledger as approved (${plan.invoice.id}).`);
    if (ctx.po) {
      const used = plan.consumption.map((c) => `line ${c.lineNo}: ${c.qty}`).join(", ");
      actions.push(`${ctx.po.poNumber} balance reduced (${used || "header-level"}).`);
    }
    actions.push(`Payment of ${formatINR(plan.invoice.total)} scheduled for ${plan.invoice.paymentDueOn ?? "—"} to the account on file (${ctx.vendor?.bankName} ${maskAccount(ctx.vendor?.bankAccount)}).`);
  } else if (d.decision === "NEEDS_REVIEW") {
    const route = ROUTES[d.route ?? "ap_reviewer"];
    actions.push("Payment on hold — nothing is paid until a person decides.");
    actions.push(`Routed to ${route.label} (${route.owner}).`);
    actions.push("Recorded in the ledger as 'in review' so a re-sent copy is caught as a duplicate.");
    if (ctx.checks.some((c) => c.code === "BANK_DETAILS_CHANGED" || c.code === "INSTRUCTION_TEXT")) {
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
      detail: { actions, summary, email, ledgerId: plan.invoice.id, paymentDueOn: plan.invoice.paymentDueOn },
      checks: [],
    },
    email,
    summary,
    meta: {
      planIfApproved: ifApproved.consumption,
      paymentDueIfApproved: ifApproved.invoice.paymentDueOn,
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
    const ref = await loadReference();
    const ctx: RunContext = {
      runId,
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
  const run = await getRun(runId);
  if (!run || !run.extracted) return;
  try {
    const data = await getRunFile(runId);
    const ref = await loadReference();
    const prevMeta = (run.meta ?? { policyVersion: POLICY.version }) as RunMeta;
    const priorChecks = ((run.checks ?? []) as RunContext["checks"]).filter((c) => ["receive", "read", "validate"].includes(c.stage));
    const ctx: RunContext = {
      runId,
      attempt: run.attempt + 1,
      today: todayIso(),
      file: { name: run.fileName, mime: run.mimeType, size: run.fileSize, hash: run.fileHash, bytes: data ? new Uint8Array(Buffer.from(data, "base64")) : new Uint8Array() },
      ref,
      inspection: prevMeta.inspection,
      readMeta: prevMeta.readMeta,
      extracted: ExtractedSchema.parse(run.extracted),
      checks: priorChecks,
      overrides: { poNumber },
    };
    await updateRun(runId, { status: "running", attempt: ctx.attempt });
    const res = await runStages(ctx, ["vendor", "po_match", "risk", "decide", "act"], 100);
    await finalize(ctx, res, prevMeta);
  } catch (err) {
    await failRun(runId, err);
  }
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
export type ReviewAction = "approve" | "reject" | "request_info" | "confirm_po";

export async function applyReview(run: RunRow, action: ReviewAction, opts: { note: string | null; poNumber?: string; actor: string }): Promise<{ ok: boolean; error?: string; rerun?: boolean }> {
  if (run.status === "running" || run.status === "queued") return { ok: false, error: "Run is still in progress" };
  if (run.decision !== "NEEDS_REVIEW" || run.reviewState === "resolved") return { ok: false, error: "This run is not waiting for review" };
  const meta = (run.meta ?? {}) as RunMeta;

  if (action === "confirm_po") {
    if (!opts.poNumber) return { ok: false, error: "poNumber required" };
    await addReviewAction({ runId: run.id, action, note: opts.note, payload: { poNumber: opts.poNumber }, actor: opts.actor });
    return { ok: true, rerun: true };
  }
  if ((action === "approve" || action === "reject") && !opts.note?.trim()) {
    return { ok: false, error: "A note is required when a person overrides or decides" };
  }
  await addReviewAction({ runId: run.id, action, note: opts.note, actor: opts.actor });

  if (action === "approve") {
    const due = meta.paymentDueIfApproved ?? (run.invoiceDate && isIsoDate(run.invoiceDate) ? addDays(run.invoiceDate, 30) : null);
    await setLedgerStatus(run.id, "approved", due, meta.planIfApproved ?? []);
    await updateRun(run.id, { decision: "APPROVED", decidedBy: "reviewer", reviewState: "resolved", headline: `Approved by reviewer: ${opts.note}`, summary: `${run.summary ?? ""}\n\nReviewer approved: "${opts.note}". Payment scheduled for ${due ?? "—"}.` });
  } else if (action === "reject") {
    await setLedgerStatus(run.id, "rejected", null, []);
    await updateRun(run.id, { decision: "REJECTED", decidedBy: "reviewer", reviewState: "resolved", headline: `Rejected by reviewer: ${opts.note}` });
  } else if (action === "request_info") {
    await updateRun(run.id, { reviewState: "waiting_vendor" });
  }
  return { ok: true };
}
