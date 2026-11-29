// Reviewer corrections, the approval limit, and the payment rules (TDS, MSME).
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BUYER, GOODS_RECEIPTS, PO_LINES, PURCHASE_ORDERS, VENDORS, withTaxProfile } from "@/data/reference";
import type { ReferenceData, Vendor } from "@/lib/domain";
import type { Extracted } from "@/lib/extraction/types";
import { applyCorrections } from "@/lib/pipeline/corrections";
import { planPayment } from "@/lib/pipeline/rules/payment";
import { validateExtraction } from "@/lib/pipeline/rules/validate";
import { planLedger, runDecide, runPoMatch, runRisk, runValidate, runVendor } from "@/lib/pipeline/stages";
import type { RunContext } from "@/lib/pipeline/types";

const truth = (id: string): Extracted => JSON.parse(readFileSync(path.join(process.cwd(), "samples", "truth", `${id}.json`), "utf8"));
const vendor = (id: string): Vendor => withTaxProfile(VENDORS.find((v) => v.id === id)!);
const ref = (): ReferenceData => ({ buyer: BUYER, vendors: VENDORS.map(withTaxProfile), purchaseOrders: PURCHASE_ORDERS, poLines: PO_LINES, receipts: GOODS_RECEIPTS, ledger: [], consumption: [] });

function run(extracted: Extracted, over: Partial<RunContext> = {}): RunContext {
  const ctx: RunContext = {
    runId: "run-test",
    attempt: 1,
    today: "2026-11-29",
    file: { name: "x.pdf", mime: "application/pdf", size: 1, hash: "hash-test", bytes: new Uint8Array() },
    ref: ref(),
    inspection: { kind: "scanned", pages: 1, text: "", hiddenText: [], visibleChars: 0 },
    extracted,
    checks: [],
    ...over,
  };
  for (const stage of [runValidate, runVendor, runPoMatch, runRisk]) ctx.checks.push(...stage(ctx).checks);
  ctx.checks.push(...runDecide(ctx).checks);
  return ctx;
}

describe("payment: TDS and the MSME limit", () => {
  it("withholds TDS on the value before GST and pays the net amount", () => {
    const p = planPayment(vendor("V-KAVR"), { total: 171100, subtotal: 145000, invoiceDate: "2026-11-24" });
    expect(p.tds).toBe(2900);
    expect(p.net).toBe(168200);
    expect(p.dueOn).toBe("2026-12-09"); // 15-day terms
  });

  it("pays goods vendors in full when no TDS applies", () => {
    const p = planPayment(vendor("V-APEX"), { total: 127647, subtotal: 108175, invoiceDate: "2026-11-20" });
    expect(p.tds).toBe(0);
    expect(p.net).toBe(127647);
  });

  it("caps payment terms at 45 days for micro and small enterprises", () => {
    const longTerms = { ...vendor("V-BLUE"), paymentTermsDays: 60 };
    const p = planPayment(longTerms, { total: 1000, subtotal: 847.46, invoiceDate: "2026-11-01" });
    expect(p.msmeCapped).toBe(true);
    expect(p.payInDays).toBe(45);
    expect(p.dueOn).toBe("2026-12-16");
    const medium = planPayment({ ...longTerms, msme: { size: "medium", udyam: "UDYAM-X" } }, { total: 1000, subtotal: 847.46, invoiceDate: "2026-11-01" });
    expect(medium.msmeCapped).toBe(false);
    expect(medium.payInDays).toBe(60);
  });

  it("the ledger plan schedules the net payment for an approved invoice", () => {
    const ctx = run(truth("apex-0412"));
    expect(ctx.decision!.decision).toBe("APPROVED");
    const plan = planLedger(ctx, true, "2026-11-29T10:00:00Z");
    expect(plan.payment.net).toBe(127647);
    expect(plan.invoice.paymentDueOn).toBe(plan.payment.dueOn);
  });
});

describe("approval limit", () => {
  it("sends a clean invoice at or above the limit to the finance controller", () => {
    const ctx: RunContext = { ...run(truth("apex-0412")), checks: [] };
    ctx.extracted = { ...ctx.extracted!, total: 1_250_000 };
    const out = runDecide(ctx);
    expect(ctx.decision!.decision).toBe("NEEDS_REVIEW");
    expect(ctx.decision!.route).toBe("finance_controller");
    expect(out.checks[0].code).toBe("APPROVAL_LIMIT");
  });

  it("records a passing limit check on a normal approval", () => {
    const ctx = run(truth("apex-0412"));
    expect(ctx.checks.some((c) => c.code === "WITHIN_APPROVAL_LIMIT" && c.outcome === "pass")).toBe(true);
  });

  it("does not add the limit when the invoice already needs review", () => {
    const ctx = run(truth("kaveri-311")); // no PO cited → needs review regardless of amount
    expect(ctx.decision!.decision).toBe("NEEDS_REVIEW");
    expect(ctx.checks.some((c) => c.code.includes("APPROVAL_LIMIT"))).toBe(false);
  });
});

describe("reviewer corrections", () => {
  it("applies header and line corrections, parsing Indian number formats", () => {
    const res = applyCorrections(truth("apex-0412"), [
      { path: "total", value: "1,27,650.50" },
      { path: "line_items.1.quantity", value: "11" },
    ]);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.extracted.total).toBe(127650.5);
    expect(res.extracted.line_items[1].quantity).toBe(11);
    expect(res.changes.map((c) => c.label)).toEqual(["Invoice total", "Line 2 qty"]);
  });

  it("refuses unknown fields, bad dates and no-op edits", () => {
    const ex = truth("apex-0412");
    expect(applyCorrections(ex, [{ path: "vendor_name", value: "X" }]).ok).toBe(false);
    expect(applyCorrections(ex, [{ path: "invoice_date", value: "20/11/2026" }]).ok).toBe(false);
    expect(applyCorrections(ex, [{ path: "total", value: ex.total }]).ok).toBe(false);
    expect(applyCorrections(ex, [{ path: "line_items.9.amount", value: 1 }]).ok).toBe(false);
  });

  it("missing number and date filled in by a reviewer → every check re-runs and the invoice passes", () => {
    const before = run(truth("bluecrest-noref"));
    expect(before.decision!.decision).toBe("NEEDS_REVIEW");
    expect(before.checks.some((c) => c.code === "MISSING_FIELDS")).toBe(true);

    const fixed = applyCorrections(truth("bluecrest-noref"), [
      { path: "invoice_number", value: "BFW/1290/26-27" },
      { path: "invoice_date", value: "2026-11-26" },
    ]);
    if (!fixed.ok) throw new Error(fixed.error);
    const after = run(fixed.extracted, { corrections: fixed.changes });
    expect(after.checks.some((c) => c.code === "MISSING_FIELDS")).toBe(false);
    expect(after.checks.find((c) => c.code === "CORRECTED_BY_REVIEWER")?.outcome).toBe("info");
    expect(after.decision!.decision).toBe("APPROVED");
  });

  it("values a reviewer confirmed are not flagged by the grounding check", () => {
    const ex = truth("apex-0412");
    const input = { buyer: BUYER, today: "2026-11-29", kind: "digital" as const, text: "unrelated text", hiddenText: [] };
    const flagged = (confirmed?: string[]) => validateExtraction(ex, { ...input, confirmed }).checks.some((c) => c.code === "NOT_IN_DOCUMENT");
    expect(flagged()).toBe(true);
    expect(flagged(["invoice_number", "total", "vendor_gstin", "bank_account_number"])).toBe(false);
  });
});
