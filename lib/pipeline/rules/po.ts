import type { LedgerInvoice, PoLine, PurchaseOrder, ReferenceData, Vendor } from "@/lib/domain";
import type { Extracted } from "@/lib/extraction/types";
import { POLICY } from "@/lib/policy";
import { daysBetween, isIsoDate } from "@/lib/util/dates";
import { descriptionSimilarity } from "@/lib/util/fuzzy";
import { formatINR, pctDiff, round2 } from "@/lib/util/money";
import { normalizePoRef, poNumericTokens } from "@/lib/util/normalize";
import type { Check, LineMatch, PoCandidate } from "../types";

const check = (c: Omit<Check, "stage">): Check => ({ stage: "po_match", ...c });

export interface LineUsage {
  /** Committed = approved + pending review. This is what's no longer available on the PO line. */
  qty: number;
  approved: number;
  pending: number;
  invoices: string[];
  pendingInvoices: string[];
}

/**
 * How much of each PO line is already spoken for. Approved invoices consume it; invoices waiting in
 * review RESERVE it (so two pending invoices can't both claim the same balance). Rejected ones release it.
 */
export function billedByLine(ref: ReferenceData, excludeRunId?: string): Map<string, LineUsage> {
  const live = new Map(ref.ledger.filter((i) => i.status !== "rejected" && i.runId !== excludeRunId).map((i) => [i.id, i]));
  const out = new Map<string, LineUsage>();
  for (const c of ref.consumption) {
    const inv = live.get(c.invoiceId);
    if (!inv) continue;
    const key = `${c.poNumber}#${c.lineNo}`;
    const cur = out.get(key) ?? { qty: 0, approved: 0, pending: 0, invoices: [], pendingInvoices: [] };
    cur.qty += c.qty;
    if (inv.status === "approved") {
      cur.approved += c.qty;
      if (!cur.invoices.includes(inv.invoiceNumber)) cur.invoices.push(inv.invoiceNumber);
    } else {
      cur.pending += c.qty;
      if (!cur.pendingInvoices.includes(inv.invoiceNumber)) cur.pendingInvoices.push(inv.invoiceNumber);
    }
    out.set(key, cur);
  }
  return out;
}

export function receivedByLine(ref: ReferenceData): Map<string, { qty: number; grns: string[] }> {
  const out = new Map<string, { qty: number; grns: string[] }>();
  for (const r of ref.receipts) {
    const key = `${r.poNumber}#${r.lineNo}`;
    const cur = out.get(key) ?? { qty: 0, grns: [] };
    cur.qty += r.qtyReceived;
    if (!cur.grns.includes(r.grnNumber)) cur.grns.push(r.grnNumber);
    out.set(key, cur);
  }
  return out;
}

export function remainingValue(po: PurchaseOrder, ref: ReferenceData, excludeRunId?: string): number {
  const billed = billedByLine(ref, excludeRunId);
  return round2(
    ref.poLines
      .filter((l) => l.poNumber === po.poNumber)
      .reduce((s, l) => s + Math.max(0, l.qty - (billed.get(`${l.poNumber}#${l.lineNo}`)?.qty ?? 0)) * l.unitPrice, 0),
  );
}

function invoiceSubtotal(ex: Extracted): number {
  return ex.subtotal ?? round2(ex.line_items.reduce((s, l) => s + (l.amount ?? 0), 0));
}

/** Score the vendor's open POs when the invoice cites none. Deterministic: amount fit, wording, timing. */
export function scorePoCandidates(ex: Extracted, vendor: Vendor, ref: ReferenceData, excludeRunId?: string): PoCandidate[] {
  const subtotal = invoiceSubtotal(ex);
  const billed = billedByLine(ref, excludeRunId);
  return ref.purchaseOrders
    .filter((po) => po.vendorId === vendor.id && po.status === "open")
    .map((po) => {
      const lines = ref.poLines.filter((l) => l.poNumber === po.poNumber);
      const remaining = remainingValue(po, ref, excludeRunId);
      let amountFit = 0;
      if (remaining > 0) {
        if (Math.abs(subtotal - remaining) <= POLICY.amountToleranceInr) amountFit = 1;
        else if (lines.some((l) => {
          const left = l.qty - (billed.get(`${l.poNumber}#${l.lineNo}`)?.qty ?? 0);
          const k = Math.round(subtotal / l.unitPrice);
          return k >= 1 && k <= left && Math.abs(k * l.unitPrice - subtotal) <= POLICY.amountToleranceInr;
        })) amountFit = 0.9;
        else if (subtotal < remaining) amountFit = 0.5;
      }
      const descriptionFit = ex.line_items.length
        ? ex.line_items.reduce((s, il) => s + Math.max(0, ...lines.map((pl) => descriptionSimilarity(il.description, pl.description))), 0) / ex.line_items.length
        : 0;
      const dateFit = ex.invoice_date && isIsoDate(ex.invoice_date) && po.poDate <= ex.invoice_date && daysBetween(po.poDate, ex.invoice_date) <= 120 ? 1 : 0.4;
      const score = round2(0.5 * amountFit + 0.35 * descriptionFit + 0.15 * dateFit);
      return { poNumber: po.poNumber, title: po.title, score, amountFit, descriptionFit: round2(descriptionFit), dateFit, remainingValue: remaining };
    })
    .sort((a, b) => b.score - a.score);
}

export interface PoResolution {
  po: PurchaseOrder | null;
  source: "cited" | "confirmed" | "inferred" | null;
  candidates: PoCandidate[];
  checks: Check[];
}

export function resolvePo(ex: Extracted, vendor: Vendor, ref: ReferenceData, opts: { overridePo?: string; excludeRunId?: string } = {}): PoResolution {
  const checks: Check[] = [];
  if (opts.overridePo) {
    const po = ref.purchaseOrders.find((p) => p.poNumber === opts.overridePo) ?? null;
    if (po) {
      checks.push(check({ code: "PO_CONFIRMED", outcome: "pass", label: "Purchase order", message: `${po.poNumber} confirmed by a reviewer for this invoice (${po.title}).` }));
      return { po, source: "confirmed", candidates: [], checks };
    }
  }

  if (ex.po_reference) {
    const norm = normalizePoRef(ex.po_reference);
    let po = ref.purchaseOrders.find((p) => normalizePoRef(p.poNumber) === norm) ?? null;
    if (!po) {
      const nums = poNumericTokens(ex.po_reference);
      const tailMatches = ref.purchaseOrders.filter((p) => {
        const pn = poNumericTokens(p.poNumber);
        return nums.length > 0 && nums.every((n, i) => pn[pn.length - nums.length + i] === n);
      });
      po = tailMatches.find((p) => p.vendorId === vendor.id) ?? (tailMatches.length === 1 ? tailMatches[0] : null);
    }
    if (!po) {
      checks.push(check({ code: "PO_NOT_FOUND", outcome: "review", route: "ap_reviewer", label: "Purchase order", message: `Invoice cites "${ex.po_reference}", which doesn't exist in the PO register.` }));
      return { po: null, source: null, candidates: scorePoCandidates(ex, vendor, ref, opts.excludeRunId), checks };
    }
    if (po.vendorId !== vendor.id) {
      checks.push(check({ code: "PO_OTHER_VENDOR", outcome: "review", route: "ap_reviewer", label: "Purchase order", message: `"${ex.po_reference}" resolves to ${po.poNumber}, which belongs to a different vendor.` }));
      return { po: null, source: null, candidates: [], checks };
    }
    if (po.status !== "open") {
      checks.push(check({ code: "PO_CLOSED", outcome: "review", route: "buyer", label: "Purchase order", message: `${po.poNumber} is closed — nothing more should be billed against it.` }));
    } else {
      const exact = ex.po_reference.trim().toUpperCase() === po.poNumber;
      checks.push(check({ code: "PO_MATCHED", outcome: "pass", label: "Purchase order", message: exact ? `Cites ${po.poNumber} (${po.title}), open, same vendor.` : `Cites "${ex.po_reference}" → normalised to ${po.poNumber} (${po.title}), open, same vendor.` }));
    }
    return { po, source: "cited", candidates: [], checks };
  }

  const candidates = scorePoCandidates(ex, vendor, ref, opts.excludeRunId);
  const [top, next] = candidates;
  if (top && top.score >= POLICY.inferredPoMinScore && top.score - (next?.score ?? 0) >= POLICY.inferredPoMinMargin) {
    const po = ref.purchaseOrders.find((p) => p.poNumber === top.poNumber) ?? null;
    checks.push(check({
      code: "PO_INFERRED",
      outcome: "review",
      route: "ap_reviewer",
      label: "Purchase order",
      message: `No PO number on the invoice. Best match is ${top.poNumber} (score ${top.score.toFixed(2)}${next ? ` vs ${next.score.toFixed(2)} for ${next.poNumber}` : ""}). Policy: never pay against an inferred PO — a reviewer confirms with one click.`,
      evidence: { suggested: top.poNumber, candidates },
    }));
    return { po, source: "inferred", candidates, checks };
  }
  checks.push(check({ code: "PO_MISSING", outcome: "review", route: "request_info", label: "Purchase order", message: candidates.length ? `No PO number on the invoice and no open PO is a confident match (best ${candidates[0].poNumber} at ${candidates[0].score.toFixed(2)}). Ask the vendor for the PO number.` : "No PO number on the invoice and the vendor has no open POs. Ask the vendor / buyer for the PO.", evidence: { candidates } }));
  return { po: null, source: null, candidates, checks };
}

export interface LineMatchResult {
  mode: "lines" | "header";
  lines: LineMatch[];
  checks: Check[];
  previousInvoices: { invoiceNumber: string; date: string | null; qty: number }[];
  goods: boolean;
}

/** Line-level match: price vs PO, quantity vs what's left on the PO, and (for goods) what was received. */
export function matchLines(ex: Extracted, po: PurchaseOrder, ref: ReferenceData, excludeRunId?: string): LineMatchResult {
  const checks: Check[] = [];
  const poLines: PoLine[] = ref.poLines.filter((l) => l.poNumber === po.poNumber).sort((a, b) => a.lineNo - b.lineNo);
  const billed = billedByLine(ref, excludeRunId);
  const received = receivedByLine(ref);
  const goods = po.kind === "goods";

  const previousInvoices = ref.ledger
    .filter((i: LedgerInvoice) => i.status === "approved" && i.poNumber === po.poNumber && i.runId !== excludeRunId)
    .map((i) => ({
      invoiceNumber: i.invoiceNumber,
      date: i.invoiceDate,
      qty: ref.consumption.filter((c) => c.invoiceId === i.id).reduce((s, c) => s + c.qty, 0),
    }));

  // Bundled invoice: one line against a multi-line PO → compare at header level.
  if (ex.line_items.length === 1 && poLines.length > 1) {
    const subtotal = invoiceSubtotal(ex);
    const remaining = remainingValue(po, ref, excludeRunId);
    const ok = subtotal <= remaining + POLICY.amountToleranceInr;
    checks.push(check({
      code: ok ? "BUNDLED_MATCH" : "PO_VALUE_EXCEEDED",
      outcome: ok ? "info" : "review",
      route: ok ? undefined : "ap_reviewer",
      label: "PO value",
      message: ok
        ? `Invoice bundles the PO's ${poLines.length} items into one line, so it's matched at header level: ${formatINR(subtotal)} within the ${formatINR(remaining)} left on ${po.poNumber}.`
        : `Bundled invoice of ${formatINR(subtotal)} exceeds the ${formatINR(remaining)} left on ${po.poNumber}.`,
    }));
    if (goods) {
      // Value of goods received but not yet billed must cover the bundled amount.
      const receivedValue = round2(
        poLines.reduce((s, l) => {
          const key = `${l.poNumber}#${l.lineNo}`;
          return s + Math.max(0, (received.get(key)?.qty ?? 0) - (billed.get(key)?.qty ?? 0)) * l.unitPrice;
        }, 0),
      );
      checks.push(
        subtotal <= receivedValue + POLICY.amountToleranceInr
          ? check({ code: "BUNDLED_RECEIVED_OK", outcome: "pass", label: "Goods received", message: `Goods received but not yet billed are worth ${formatINR(receivedValue)} — covers the bundled ${formatINR(subtotal)}.` })
          : check({ code: "QTY_NOT_RECEIVED", outcome: "review", route: "buyer", label: "Goods received", message: `Only ${formatINR(receivedValue)} of goods are received-but-unbilled, but the bundled invoice is ${formatINR(subtotal)}. Hold until the goods are received.` }),
      );
    }
    return { mode: "header", lines: [], checks, previousInvoices, goods };
  }

  const used = new Set<number>();
  const lines: LineMatch[] = ex.line_items.map((il, i) => {
    const scored = poLines
      .filter((pl) => !used.has(pl.lineNo))
      .map((pl) => {
        const sim = descriptionSimilarity(il.description, pl.description);
        const hsn = il.hsn_sac && il.hsn_sac.replace(/\D/g, "") === pl.hsnSac ? 0.25 : 0;
        const price = il.unit_price !== null && Math.abs(pctDiff(il.unit_price, pl.unitPrice)) <= 10 ? 0.15 : 0;
        return { line: pl, score: 0.6 * sim + hsn + price, sim };
      })
      .sort((a, b) => b.score - a.score);
    const best: { line: PoLine; score: number; sim: number } | null = scored[0] ?? null;
    const base = { invoiceLine: i + 1, description: il.description, qty: il.quantity, unitPrice: il.unit_price, amount: il.amount, taxRate: il.tax_rate };
    if (!best || best.score < 0.45) {
      return { ...base, poLineNo: null, poDescription: null, similarity: best?.sim ?? 0, poQty: null, poUnitPrice: null, poTaxRate: null, billedBefore: 0, pendingBefore: 0, remainingBefore: null, received: null, variancePct: null, status: "unmatched" as const };
    }
    used.add(best.line.lineNo);
    const key = `${po.poNumber}#${best.line.lineNo}`;
    const usage = billed.get(key);
    return {
      ...base,
      poLineNo: best.line.lineNo,
      poDescription: best.line.description,
      similarity: round2(best.sim),
      poQty: best.line.qty,
      poUnitPrice: best.line.unitPrice,
      poTaxRate: best.line.taxRate,
      billedBefore: usage?.approved ?? 0,
      pendingBefore: usage?.pending ?? 0,
      remainingBefore: round2(best.line.qty - (usage?.qty ?? 0)),
      received: goods ? (received.get(key)?.qty ?? 0) : null,
      variancePct: il.unit_price !== null ? round2(pctDiff(il.unit_price, best.line.unitPrice)) : null,
      status: "ok" as const,
    };
  });

  for (const lm of lines) {
    if (lm.status === "unmatched") {
      checks.push(check({ code: "LINE_NOT_ON_PO", outcome: "review", route: "buyer", label: `Line ${lm.invoiceLine}`, message: `"${lm.description}" doesn't correspond to any open line on ${po.poNumber}.` }));
      continue;
    }
    const taxMult = 1 + (lm.taxRate ?? lm.poTaxRate ?? 0) / 100;
    if (lm.variancePct !== null && lm.variancePct > POLICY.priceVariancePct) {
      lm.status = "price";
      const excess = round2(((lm.unitPrice ?? 0) - (lm.poUnitPrice ?? 0)) * (lm.qty ?? 0) * taxMult);
      checks.push(check({ code: "PRICE_ABOVE_PO", outcome: "review", route: "buyer", label: `Line ${lm.invoiceLine} price`, message: `Billed at ${formatINR(lm.unitPrice)} vs PO price ${formatINR(lm.poUnitPrice)} (+${lm.variancePct.toFixed(1)}%, tolerance ${POLICY.priceVariancePct}%). Excess incl. GST: ${formatINR(excess)}. Buyer to approve the new price or ask for a credit note.`, atRisk: excess }));
    } else if (lm.variancePct !== null && lm.variancePct > 0.01) {
      checks.push(check({ code: "PRICE_WITHIN_TOLERANCE", outcome: "info", label: `Line ${lm.invoiceLine} price`, message: `Price is ${lm.variancePct.toFixed(2)}% above PO — within the ${POLICY.priceVariancePct}% tolerance.` }));
    }
    if (lm.taxRate !== null && lm.poTaxRate !== null && Math.abs(lm.taxRate - lm.poTaxRate) > 0.01) {
      lm.status = "tax";
      checks.push(check({ code: "TAX_RATE_MISMATCH", outcome: "review", route: "ap_reviewer", label: `Line ${lm.invoiceLine} GST rate`, message: `GST charged at ${lm.taxRate}% but the PO line carries ${lm.poTaxRate}%.` }));
    }
    const qty = lm.qty ?? 0;
    if (lm.remainingBefore !== null && qty > lm.remainingBefore + 1e-9) {
      lm.status = "over";
      const over = round2(qty - Math.max(0, lm.remainingBefore));
      const overValue = round2(over * (lm.poUnitPrice ?? 0));
      const usage = billed.get(`${po.poNumber}#${lm.poLineNo}`);
      const billedInvoices = usage?.invoices ?? [];
      const pendingInvoices = usage?.pendingInvoices ?? [];
      const pendingNote = lm.pendingBefore ? ` + ${lm.pendingBefore} reserved by invoice(s) still in review (${pendingInvoices.join(", ")})` : "";
      checks.push(check({
        code: "QTY_OVER_PO",
        outcome: "review",
        route: "ap_reviewer",
        label: `Line ${lm.invoiceLine} quantity`,
        message: `Bills ${qty} but ${po.poNumber} line ${lm.poLineNo} ordered ${lm.poQty}, already billed ${lm.billedBefore}${billedInvoices.length ? ` (${billedInvoices.join(", ")})` : ""}${pendingNote} → only ${Math.max(0, lm.remainingBefore)} left. Over-billed by ${over} (${formatINR(overValue)} + GST ${formatINR(round2(overValue * (taxMult - 1)))}). Ask for a revised invoice or credit note.`,
        atRisk: round2(overValue * taxMult),
        evidence: { ordered: lm.poQty, billedBefore: lm.billedBefore, pendingBefore: lm.pendingBefore, remaining: lm.remainingBefore, invoiced: qty, over },
      }));
    } else if (goods && lm.received !== null && qty > lm.received - lm.billedBefore - lm.pendingBefore + 1e-9) {
      lm.status = "not_received";
      const unbilled = Math.max(0, lm.received - lm.billedBefore - lm.pendingBefore);
      checks.push(check({ code: "QTY_NOT_RECEIVED", outcome: "review", route: "buyer", label: `Line ${lm.invoiceLine} receipt`, message: `Bills ${qty} but only ${lm.received} received in total and ${lm.billedBefore + lm.pendingBefore} already billed or reserved → ${unbilled} received-but-unbilled. Hold until goods are received.` }));
    }
  }

  if (lines.length && lines.every((l) => l.status === "ok")) {
    const grns = [...new Set(lines.flatMap((l) => received.get(`${po.poNumber}#${l.poLineNo}`)?.grns ?? []))];
    checks.push(check({
      code: "PO_LINES_OK",
      outcome: "pass",
      label: "Lines vs PO",
      message: `${lines.length}/${lines.length} line(s) match ${po.poNumber}: prices within tolerance, quantities within what's left${goods ? ` and received (${grns.join(", ") || "GRN"})` : " (services: 2-way match, no goods receipt needed)"}.`,
    }));
  }

  return { mode: "lines", lines, checks, previousInvoices, goods };
}
