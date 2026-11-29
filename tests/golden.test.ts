// Golden test: every scenario, in demo order, through the real rule chain using ground-truth extractions.
// Proves the decision logic independently of the AI reading step.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BUYER, GOODS_RECEIPTS, PO_LINES, PURCHASE_ORDERS, VENDORS, withTaxProfile } from "@/data/reference";
import type { ReferenceData } from "@/lib/domain";
import type { Extracted } from "@/lib/extraction/types";
import { DEMO_SAMPLES, SEED_SAMPLES, type SampleInvoice } from "@/lib/samples";
import { planLedger, runDecide, runPoMatch, runRisk, runValidate, runVendor } from "@/lib/pipeline/stages";
import type { RunContext, StageOutput } from "@/lib/pipeline/types";

const truth = (id: string): Extracted => JSON.parse(readFileSync(path.join(process.cwd(), "samples", "truth", `${id}.json`), "utf8"));

function freshRef(): ReferenceData {
  return {
    buyer: BUYER,
    vendors: VENDORS.map(withTaxProfile),
    purchaseOrders: PURCHASE_ORDERS,
    poLines: PO_LINES,
    receipts: GOODS_RECEIPTS,
    ledger: [],
    consumption: [],
  };
}

function evaluate(sample: SampleInvoice, ref: ReferenceData, overridePo?: string): RunContext {
  const ctx: RunContext = {
    runId: `run-${sample.id}`,
    attempt: overridePo ? 2 : 1,
    today: "2026-11-29",
    file: { name: `${sample.id}.pdf`, mime: "application/pdf", size: 1, hash: `hash-${sample.id}`, bytes: new Uint8Array() },
    ref,
    inspection: { kind: "scanned", pages: 1, text: "", hiddenText: sample.hiddenText ? [sample.hiddenText] : [], visibleChars: 0 },
    extracted: truth(sample.id),
    checks: [],
    overrides: overridePo ? { poNumber: overridePo } : undefined,
  };
  for (const stage of [runValidate, runVendor, runPoMatch, runRisk] as ((c: RunContext) => StageOutput)[]) {
    ctx.checks.push(...stage(ctx).checks);
  }
  runDecide(ctx);
  return ctx;
}

function post(ctx: RunContext, ref: ReferenceData) {
  const plan = planLedger(ctx, ctx.decision!.decision === "APPROVED", "2026-11-29T10:00:00Z");
  ref.ledger = ref.ledger.filter((i) => i.runId !== ctx.runId);
  ref.consumption = ref.consumption.filter((c) => c.invoiceId !== plan.invoice.id);
  ref.ledger.push(plan.invoice);
  ref.consumption.push(...plan.consumption);
}

describe("golden scenarios (seed batch, then demo)", () => {
  const ref = freshRef();
  for (const sample of [...SEED_SAMPLES, ...DEMO_SAMPLES]) {
    it(`${sample.id}: ${sample.tag} → ${sample.expected.decision}`, () => {
      const ctx = evaluate(sample, ref);
      const flagged = ctx.checks.filter((c) => c.outcome === "review" || c.outcome === "reject").map((c) => c.code);
      expect(ctx.decision!.decision, `checks: ${JSON.stringify(ctx.checks.filter((c) => c.outcome !== "pass").map((c) => [c.code, c.message]))}`).toBe(sample.expected.decision);
      for (const code of sample.expected.codes) expect(flagged).toContain(code);
      if (sample.expected.decision === "APPROVED") expect(flagged).toEqual([]);
      post(ctx, ref);

      if (sample.expected.afterConfirmPo) {
        const again = evaluate(sample, ref, sample.expected.afterConfirmPo.poNumber);
        expect(again.decision!.decision).toBe(sample.expected.afterConfirmPo.decision);
        post(again, ref);
      }
    });
  }

  it("an invoice waiting in review reserves PO budget; rejecting it releases the budget", () => {
    const base = DEMO_SAMPLES.find((s) => s.id === "bluecrest-1219")!;
    // bluecrest-1219 (50 chairs) is in review and reserves 50 → nothing is left on PO-2026-0150 (100 − 60 − 50).
    const third = { ...base, id: "bluecrest-1219" };
    const ex = truth(third.id);
    const thirdCtx: RunContext = {
      runId: "run-third",
      attempt: 1,
      today: "2026-11-29",
      file: { name: "x.pdf", mime: "application/pdf", size: 1, hash: "hash-third", bytes: new Uint8Array() },
      ref,
      inspection: { kind: "scanned", pages: 1, text: "", hiddenText: [], visibleChars: 0 },
      extracted: { ...ex, invoice_number: "BFW/1300/26-27", line_items: [{ ...ex.line_items[0], quantity: 30, amount: 30 * 7490 }], subtotal: 224700, igst: 40446, total: 265146 },
      checks: [],
    };
    for (const stage of [runValidate, runVendor, runPoMatch, runRisk]) thirdCtx.checks.push(...stage(thirdCtx).checks);
    runDecide(thirdCtx);
    const over = thirdCtx.checks.find((c) => c.code === "QTY_OVER_PO");
    expect(over?.message).toContain("reserved by invoice(s) still in review");

    // Reviewer rejects bluecrest-1219 → its reservation is released → 40 left again → 30 fits.
    const released = { ...ref, ledger: ref.ledger.map((i) => (i.runId === "run-bluecrest-1219" ? { ...i, status: "rejected" as const } : i)) };
    const again: RunContext = { ...thirdCtx, ref: released, checks: [] };
    for (const stage of [runValidate, runVendor, runPoMatch, runRisk]) again.checks.push(...stage(again).checks);
    runDecide(again);
    expect(again.checks.some((c) => c.code === "QTY_OVER_PO")).toBe(false);
  });

  it("re-running the approved happy-path invoice is caught as a duplicate", () => {
    const happy = DEMO_SAMPLES[0];
    const ctx = evaluate({ ...happy, id: happy.id }, ref);
    // same file hash as before → exact-file duplicate
    ctx.runId = "run-again";
    const again = evaluate(happy, { ...ref, ledger: ref.ledger.map((i) => ({ ...i, runId: i.runId === `run-${happy.id}` ? "older-run" : i.runId })) });
    expect(again.decision!.decision).toBe("REJECTED");
  });
});
