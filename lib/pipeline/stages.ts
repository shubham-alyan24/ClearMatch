// Pure stage logic (no I/O): the orchestrator wraps these with persistence, the golden tests call them directly.
import type { LedgerInvoice, PoConsumption } from "@/lib/domain";
import { ROUTES } from "@/lib/policy";
import { addDays, isIsoDate } from "@/lib/util/dates";
import { formatINR, round2 } from "@/lib/util/money";
import { normalizeDocNumber } from "@/lib/util/normalize";
import { decide, naiveVerdict } from "./rules/decide";
import { matchLines, remainingValue, resolvePo } from "./rules/po";
import { bankChecks, duplicateChecks } from "./rules/risk";
import { recoverUnlabelledTax } from "./rules/repair";
import { normalizeTaxInclusive } from "./rules/tax-inclusive";
import { validateExtraction } from "./rules/validate";
import { matchVendor, vendorKey } from "./rules/vendor";
import { stageStatusFromChecks, type Check, type RunContext, type StageOutput } from "./types";

function issues(checks: Check[]): Check[] {
  return checks.filter((c) => c.outcome === "review" || c.outcome === "reject");
}

export function runValidate(ctx: RunContext): StageOutput {
  // Tax embedded vs separated: bring GST-inclusive prices back to taxable values before any check.
  const taxIncl = normalizeTaxInclusive(ctx.extracted!);
  // Grounded repair of a known AI miss (an unlabelled "Tax" line on non-GST invoices).
  const repaired = recoverUnlabelledTax(taxIncl.extracted, ctx.inspection?.kind === "digital" ? ctx.inspection.text : "");
  ctx.extracted = repaired.extracted;
  const ex = ctx.extracted;
  const { checks: ruleChecks, detail } = validateExtraction(ex, {
    buyer: ctx.ref.buyer,
    today: ctx.today,
    kind: ctx.inspection?.kind ?? "digital",
    text: ctx.inspection?.text ?? "",
    hiddenText: ctx.inspection?.hiddenText ?? [],
  });
  if (repaired.recovered) {
    ruleChecks.unshift({
      code: "TAX_FROM_TEXT",
      stage: "validate",
      outcome: "info",
      label: "Tax amount",
      message: `The AI left out the tax line; the rules found "${repaired.recovered.label}" in the document text, and it exactly fills the gap between subtotal and total, so it was used.`,
    });
  }
  const checks: Check[] = taxIncl.inclusive
    ? [
        {
          code: "TAX_INCLUSIVE_CONVERTED",
          stage: "validate",
          outcome: "info",
          label: "GST-inclusive prices",
          message: `${taxIncl.reason} Rates converted to taxable values before comparing with the PO (e.g. line 1: ${taxIncl.lines[0]?.printedRate} incl. GST → ${taxIncl.lines[0]?.rateExTax} before GST).`,
          evidence: { lines: taxIncl.lines },
        },
        ...ruleChecks,
      ]
    : ruleChecks;
  const bad = issues(checks);
  return {
    status: stageStatusFromChecks(checks),
    summary: bad.length
      ? `${bad.length} issue(s): ${bad.map((c) => c.label).join(", ")}`
      : `${checks.length} checks passed — the reading is internally consistent${taxIncl.inclusive ? " (GST-inclusive prices converted)" : ""}`,
    detail: { ...detail, taxInclusive: taxIncl.inclusive ? { reason: taxIncl.reason, lines: taxIncl.lines } : null },
    checks,
  };
}

export function runVendor(ctx: RunContext): StageOutput {
  const ex = ctx.extracted!;
  const match = matchVendor(ex, ctx.ref.vendors);
  ctx.vendor = match.vendor;
  const v = match.vendor;
  return {
    status: stageStatusFromChecks(match.checks),
    summary: v
      ? `${v.legalName} (${v.id}) · matched on ${match.method === "gstin" ? "GSTIN" : "name"}${v.status === "blocked" ? " · BLOCKED" : ""}`
      : `Not in vendor master${match.candidates[0] ? ` (closest: ${match.candidates[0].name}, ${match.candidates[0].score.toFixed(2)})` : ""}`,
    detail: {
      vendor: v ? { id: v.id, name: v.legalName, gstin: v.gstin, status: v.status, terms: v.paymentTermsDays, state: v.stateName } : null,
      method: match.method,
      score: round2(match.score),
      candidates: match.candidates.map((c) => ({ ...c, score: round2(c.score) })),
    },
    checks: match.checks,
  };
}

export function runPoMatch(ctx: RunContext): StageOutput {
  const ex = ctx.extracted!;
  const vendor = ctx.vendor;
  if (!vendor || vendor.status === "blocked") {
    ctx.po = null;
    ctx.poSource = null;
    return { status: "skipped", summary: vendor ? "Skipped — vendor is blocked" : "Skipped — vendor not identified", detail: {}, checks: [] };
  }
  const res = resolvePo(ex, vendor, ctx.ref, { overridePo: ctx.overrides?.poNumber, excludeRunId: ctx.runId });
  ctx.po = res.po;
  ctx.poSource = res.source;
  const checks = [...res.checks];
  let lineResult = null;
  if (res.po) {
    lineResult = matchLines(ex, res.po, ctx.ref, ctx.runId);
    ctx.lineMatches = lineResult.lines;
    checks.push(...lineResult.checks);
  }
  const po = res.po;
  const lineIssues = issues(lineResult?.checks ?? []);
  const summary = !po
    ? res.checks[0]?.message ?? "No PO"
    : res.source === "inferred"
      ? `No PO cited → suggested ${po.poNumber} (score ${res.candidates[0]?.score.toFixed(2)}) · awaiting confirmation`
      : `${po.poNumber} · ${lineResult?.mode === "header" ? "header-level match" : `${lineResult?.lines.filter((l) => l.status === "ok").length}/${lineResult?.lines.length} lines OK`}${lineIssues.length ? ` · ${lineIssues.map((c) => c.code.replace(/_/g, " ").toLowerCase()).join(", ")}` : ""}`;
  return {
    status: stageStatusFromChecks(checks),
    summary,
    detail: {
      po: po ? { poNumber: po.poNumber, title: po.title, kind: po.kind, requester: po.requester, poDate: po.poDate, remainingValue: remainingValue(po, ctx.ref, ctx.runId) } : null,
      source: res.source,
      candidates: res.candidates,
      mode: lineResult?.mode ?? null,
      lines: lineResult?.lines ?? [],
      previousInvoices: lineResult?.previousInvoices ?? [],
      goods: lineResult?.goods ?? null,
    },
    checks,
  };
}

export function runRisk(ctx: RunContext): StageOutput {
  const ex = ctx.extracted!;
  const key = vendorKey(ctx.vendor ?? null, ex);
  const checks = [...duplicateChecks(ex, key, ctx.ref, ctx.file.hash, ctx.runId), ...bankChecks(ex, ctx.vendor ?? null)];
  const bad = issues(checks);
  return {
    status: stageStatusFromChecks(checks),
    summary: bad.length ? bad.map((c) => c.label).join(" · ") : "No duplicates · bank details OK",
    detail: { vendorKey: key, normalizedNumber: normalizeDocNumber(ex.invoice_number) },
    checks,
  };
}

export function runDecide(ctx: RunContext): StageOutput {
  const result = decide(ctx.checks);
  ctx.decision = result;
  const naive = ctx.extracted ? naiveVerdict(ctx.extracted, ctx.ref, ctx.runId) : null;
  const counts = {
    pass: ctx.checks.filter((c) => c.outcome === "pass").length,
    info: ctx.checks.filter((c) => c.outcome === "info").length,
    review: ctx.checks.filter((c) => c.outcome === "review").length,
    reject: ctx.checks.filter((c) => c.outcome === "reject").length,
  };
  return {
    status: result.decision === "APPROVED" ? "pass" : result.decision === "REJECTED" ? "fail" : "warn",
    summary:
      result.decision === "APPROVED"
        ? `APPROVED · ${counts.pass} checks passed`
        : result.decision === "REJECTED"
          ? `REJECTED · ${counts.reject} blocking issue(s)`
          : `NEEDS REVIEW → ${ROUTES[result.route ?? "ap_reviewer"].label} · ${counts.review} issue(s)`,
    detail: { ...result, counts, naive, rule: "any reject → REJECTED · any review → NEEDS REVIEW (highest-priority owner) · else APPROVED" },
    checks: [],
  };
}

export interface LedgerPlan {
  invoice: LedgerInvoice;
  consumption: PoConsumption[];
}

/**
 * What gets written to the AP ledger for this decision. Approved invoices consume PO quantity; invoices
 * routed for review RESERVE it (only against a PO the vendor cited or a reviewer confirmed — never a
 * merely suggested one). Rejected invoices hold nothing.
 */
export function planLedger(ctx: RunContext, approved: boolean, nowIso: string): LedgerPlan {
  const ex = ctx.extracted!;
  const decision = ctx.decision!;
  const id = `INV-${ctx.runId}`;
  const tax = round2((ex.cgst ?? 0) + (ex.sgst ?? 0) + (ex.igst ?? 0));
  const consumption: PoConsumption[] = [];
  const reserve = !approved && decision.decision === "NEEDS_REVIEW" && ctx.poSource !== "inferred";
  if ((approved || reserve) && ctx.po) {
    if (ctx.lineMatches?.length) {
      for (const lm of ctx.lineMatches) {
        if (lm.poLineNo === null || lm.qty === null) continue;
        consumption.push({ invoiceId: id, poNumber: ctx.po.poNumber, lineNo: lm.poLineNo, qty: lm.qty, amount: round2(lm.qty * (lm.unitPrice ?? 0)) });
      }
    } else {
      // header-level (bundled) match consumes what is left on each PO line
      const liveInvoices = new Set(ctx.ref.ledger.filter((i) => i.status !== "rejected" && i.runId !== ctx.runId).map((i) => i.id));
      for (const pl of ctx.ref.poLines.filter((l) => l.poNumber === ctx.po!.poNumber)) {
        const billed = ctx.ref.consumption
          .filter((c) => c.poNumber === pl.poNumber && c.lineNo === pl.lineNo && liveInvoices.has(c.invoiceId))
          .reduce((s, c) => s + c.qty, 0);
        const left = pl.qty - billed;
        if (left > 0) consumption.push({ invoiceId: id, poNumber: pl.poNumber, lineNo: pl.lineNo, qty: left, amount: round2(left * pl.unitPrice) });
      }
    }
  }
  const terms = ctx.vendor?.paymentTermsDays ?? 30;
  return {
    invoice: {
      id,
      runId: ctx.runId,
      vendorId: vendorKey(ctx.vendor ?? null, ex),
      invoiceNumber: ex.invoice_number ?? "(no number)",
      invoiceNumberNorm: normalizeDocNumber(ex.invoice_number),
      invoiceDate: ex.invoice_date,
      servicePeriod: ex.service_period,
      poNumber: ctx.po?.poNumber ?? null,
      subtotal: ex.subtotal ?? round2(ex.line_items.reduce((s, l) => s + (l.amount ?? 0), 0)),
      tax,
      total: ex.total ?? 0,
      status: approved ? "approved" : decision.decision === "REJECTED" ? "rejected" : "in_review",
      fileHash: ctx.file.hash,
      paymentDueOn: approved && ex.invoice_date && isIsoDate(ex.invoice_date) ? addDays(ex.invoice_date, terms) : null,
      createdAt: nowIso,
    },
    consumption,
  };
}

/** Deterministic plain-English explanation (the AI never writes the reason for a decision). */
export function explainDecision(ctx: RunContext, plan: LedgerPlan): string {
  const d = ctx.decision!;
  const ex = ctx.extracted!;
  const passes = ctx.checks.filter((c) => c.outcome === "pass").map((c) => c.label.toLowerCase());
  if (d.decision === "APPROVED") {
    return `Approved for payment. ${ex.invoice_number} from ${ctx.vendor?.legalName ?? ex.vendor_name} for ${formatINR(ex.total)} passed every check (${[...new Set(passes)].slice(0, 6).join(", ")}). ${plan.invoice.paymentDueOn ? `Payment scheduled for ${plan.invoice.paymentDueOn} (${ctx.vendor?.paymentTermsDays}-day terms) to the bank account on file.` : ""}`.trim();
  }
  // The headline (most important reason) is shown separately; the summary adds what else was found.
  const issuesFound = ctx.checks.filter((c) => (c.outcome === "review" || c.outcome === "reject") && c.message !== d.headline);
  const others = [...new Set(issuesFound.map((c) => c.label.toLowerCase()))];
  const passed = [...new Set(passes)].slice(0, 5);
  if (d.decision === "REJECTED") {
    return `Nothing was posted for payment.${others.length ? ` Also flagged: ${others.join(", ")}.` : ""}${passed.length ? ` Checks that passed: ${passed.join(", ")}.` : ""}`;
  }
  const route = ROUTES[d.route ?? "ap_reviewer"];
  return `Owner: ${route.label} (${route.owner}). Payment is on hold until they decide.${others.length ? ` Also open: ${others.join(", ")}.` : ""}${passed.length ? ` Checks that passed: ${passed.join(", ")}.` : ""}`;
}
