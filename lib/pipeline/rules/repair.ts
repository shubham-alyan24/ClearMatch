import type { Extracted } from "@/lib/extraction/types";
import { POLICY } from "@/lib/policy";
import { round2 } from "@/lib/util/money";

export interface TaxRecovery {
  amount: number;
  label: string;
}

/**
 * Safety net for a known model miss: the AI sometimes leaves out a plain "Tax $8.50" line on non-GST
 * invoices. If no tax was captured at all, but the document TEXT has a tax-labelled amount that exactly
 * equals total − subtotal, use it. Grounded in the document, never inferred — and always shown.
 */
export function recoverUnlabelledTax(ex: Extracted, text: string): { extracted: Extracted; recovered: TaxRecovery | null } {
  const noTax = [ex.cgst, ex.sgst, ex.igst, ex.other_tax].every((v) => v === null || v === undefined || v === 0);
  if (!noTax || ex.total === null || !text) return { extracted: ex, recovered: null };
  const subtotal = ex.subtotal ?? ex.line_items.reduce((s, l) => s + (l.amount ?? 0), 0);
  const gap = round2(ex.total - subtotal - (ex.other_charges ?? 0) + (ex.discount ?? 0) - (ex.round_off ?? 0));
  if (gap <= 0) return { extracted: ex, recovered: null };

  const pattern = /\b(sales\s*tax|vat|gst|tax)\b[^\d\n]{0,20}?([\d,]+\.\d{1,2})/gi;
  for (const match of text.matchAll(pattern)) {
    const amount = Number(match[2].replace(/,/g, ""));
    if (Number.isFinite(amount) && Math.abs(amount - gap) <= POLICY.amountToleranceInr) {
      return { extracted: { ...ex, other_tax: amount }, recovered: { amount, label: match[0].trim() } };
    }
  }
  return { extracted: ex, recovered: null };
}
