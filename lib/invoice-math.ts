import { round2 } from "@/lib/util/money";

export interface MathLine {
  qty: number;
  unitPrice: number;
  taxRate: number;
}

export interface InvoiceTotals {
  lineAmounts: number[];
  subtotal: number;
  cgst: number | null;
  sgst: number | null;
  igst: number | null;
  roundOff: number | null;
  total: number;
}

/** How a GST invoice adds up: intra-state = CGST + SGST (half each), inter-state = IGST. */
export function computeInvoiceTotals(lines: MathLine[], taxMode: "intra" | "inter", roundOff: boolean): InvoiceTotals {
  const lineAmounts = lines.map((l) => round2(l.qty * l.unitPrice));
  const subtotal = round2(lineAmounts.reduce((a, b) => a + b, 0));
  const tax = round2(lines.reduce((sum, l, i) => sum + (lineAmounts[i] * l.taxRate) / 100, 0));
  const cgst = taxMode === "intra" ? round2(tax / 2) : null;
  const sgst = taxMode === "intra" ? round2(tax / 2) : null;
  const igst = taxMode === "inter" ? tax : null;
  const gross = round2(subtotal + (cgst ?? 0) + (sgst ?? 0) + (igst ?? 0));
  if (!roundOff) return { lineAmounts, subtotal, cgst, sgst, igst, roundOff: null, total: gross };
  const total = Math.round(gross);
  return { lineAmounts, subtotal, cgst, sgst, igst, roundOff: round2(total - gross), total };
}
