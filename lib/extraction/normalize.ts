import { cleanGstin } from "@/lib/util/gstin";
import { isIsoDate } from "@/lib/util/dates";
import { normalizeIfsc } from "@/lib/util/normalize";
import type { Extracted } from "./types";

const MONTHS: Record<string, string> = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12" };

/** Deterministic clean-up of the AI's output: dates to ISO, IDs upper-cased, blanks to null. */
export function toIsoDate(value: string | null): string | null {
  if (!value) return null;
  const v: string = value.trim();
  const alreadyIso: boolean = isIsoDate(v);
  if (alreadyIso) return v;
  let m = v.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (m) {
    const iso = `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
    return isIsoDate(iso) ? iso : v;
  }
  m = v.match(/^(\d{1,2})[\s-]([A-Za-z]{3})[A-Za-z]*[\s-,]+(\d{4})$/);
  if (m && MONTHS[m[2].toLowerCase()]) {
    const iso = `${m[3]}-${MONTHS[m[2].toLowerCase()]}-${m[1].padStart(2, "0")}`;
    return isIsoDate(iso) ? iso : v;
  }
  return v;
}

const blank = (s: string | null) => (s && s.trim() && !/^(null|n\/a|na|-|—)$/i.test(s.trim()) ? s.trim() : null);
const num = (n: number | null) => (n === null || !Number.isFinite(n) ? null : n);

export function normalizeExtraction(ex: Extracted): Extracted {
  return {
    ...ex,
    vendor_name: blank(ex.vendor_name),
    vendor_gstin: cleanGstin(blank(ex.vendor_gstin)),
    vendor_address: blank(ex.vendor_address),
    buyer_name: blank(ex.buyer_name),
    buyer_gstin: cleanGstin(blank(ex.buyer_gstin)),
    invoice_number: blank(ex.invoice_number),
    invoice_date: toIsoDate(blank(ex.invoice_date)),
    due_date: toIsoDate(blank(ex.due_date)),
    po_reference: blank(ex.po_reference),
    service_period: blank(ex.service_period),
    currency: blank(ex.currency)?.toUpperCase() ?? null,
    line_items: ex.line_items.map((l) => ({
      ...l,
      description: l.description.trim(),
      hsn_sac: blank(l.hsn_sac),
      unit: blank(l.unit),
      quantity: num(l.quantity),
      unit_price: num(l.unit_price),
      amount: num(l.amount),
      tax_rate: num(l.tax_rate),
    })),
    subtotal: num(ex.subtotal),
    cgst: num(ex.cgst),
    sgst: num(ex.sgst),
    igst: num(ex.igst),
    round_off: num(ex.round_off),
    total: num(ex.total),
    place_of_supply: blank(ex.place_of_supply ?? null),
    other_tax: num(ex.other_tax ?? null),
    other_charges: num(ex.other_charges ?? null),
    discount: ex.discount === null || ex.discount === undefined ? null : num(Math.abs(ex.discount)),
    amount_due: num(ex.amount_due ?? null),
    bank_account_name: blank(ex.bank_account_name),
    bank_account_number: blank(ex.bank_account_number)?.replace(/\s+/g, "") ?? null,
    bank_ifsc: blank(ex.bank_ifsc) ? normalizeIfsc(ex.bank_ifsc) : null,
    bank_name: blank(ex.bank_name),
    notes: blank(ex.notes),
  };
}
