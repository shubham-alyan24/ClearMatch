import type { Extracted } from "@/lib/extraction/types";
import { POLICY } from "@/lib/policy";
import { round2 } from "@/lib/util/money";

export interface TaxInclusiveLine {
  line: number;
  taxRate: number;
  printedRate: number | null;
  rateExTax: number | null;
  printedAmount: number | null;
  amountExTax: number | null;
}

export interface TaxInclusiveResult {
  inclusive: boolean;
  /** Why we concluded the prices include GST (shown in the run view). */
  reason: string | null;
  extracted: Extracted;
  lines: TaxInclusiveLine[];
}

const round4 = (n: number) => Math.round((n + Number.EPSILON) * 10_000) / 10_000;

/**
 * "Tax might be embedded or separated": some vendors print GST-inclusive rates. Compared raw against a
 * PO (which is always ex-tax), every line would look ~18% over-priced. We detect inclusive pricing from
 * the arithmetic — line amounts already add up to the grand total even though GST is printed separately —
 * and convert rates/amounts back to taxable values before any check runs. The AI's flag alone is not trusted.
 */
export function normalizeTaxInclusive(ex: Extracted): TaxInclusiveResult {
  const tol = POLICY.amountToleranceInr;
  const tax = (ex.cgst ?? 0) + (ex.sgst ?? 0) + (ex.igst ?? 0);
  const lineSum = ex.line_items.reduce((s, l) => s + (l.amount ?? 0), 0);
  const roundOff = ex.round_off ?? 0;
  const ratesKnown = ex.line_items.length > 0 && ex.line_items.every((l) => (l.tax_rate ?? 0) > 0);
  const total = ex.total;

  const linesEqualGrandTotal = total !== null && Math.abs(lineSum + roundOff - total) <= tol;
  const linesPlusTaxEqualGrandTotal = total !== null && Math.abs(lineSum + tax + roundOff - total) <= tol;

  let reason: string | null = null;
  if (ratesKnown && tax > 0 && linesEqualGrandTotal && !linesPlusTaxEqualGrandTotal) {
    reason = `Line amounts add up to the grand total (${round2(lineSum)}) even though GST of ${round2(tax)} is printed separately, so the printed rates include GST.`;
  } else if (ratesKnown && ex.amounts_include_tax === true && tax === 0 && linesEqualGrandTotal) {
    reason = "The invoice states prices are GST-inclusive and prints no separate GST; taxable values derived from the line GST rates.";
  }
  if (!reason) return { inclusive: false, reason: null, extracted: ex, lines: [] };

  const lines: TaxInclusiveLine[] = [];
  const lineItems = ex.line_items.map((l, i) => {
    const factor = 1 + (l.tax_rate ?? 0) / 100;
    const amountExTax = l.amount !== null ? round2(l.amount / factor) : null;
    const rateExTax = l.unit_price !== null ? round4(l.unit_price / factor) : amountExTax !== null && l.quantity ? round4(amountExTax / l.quantity) : null;
    lines.push({ line: i + 1, taxRate: l.tax_rate ?? 0, printedRate: l.unit_price, rateExTax, printedAmount: l.amount, amountExTax });
    return { ...l, unit_price: rateExTax, amount: amountExTax };
  });
  const exSum = round2(lineItems.reduce((s, l) => s + (l.amount ?? 0), 0));
  const subtotal = ex.subtotal !== null && Math.abs(ex.subtotal - exSum) <= tol ? ex.subtotal : exSum;

  return {
    inclusive: true,
    reason,
    extracted: { ...ex, line_items: lineItems, subtotal, amounts_include_tax: true },
    lines,
  };
}
