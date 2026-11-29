// Reviewer corrections to the AI's reading. Shared by the UI (which fields can be edited) and the server
// (applying them). A correction never calls the AI again: the corrected reading goes back through the checks.
import type { Extracted } from "@/lib/extraction/types";

export type FieldType = "text" | "date" | "number";

export const HEADER_FIELDS: { field: keyof Extracted; label: string; type: FieldType }[] = [
  { field: "invoice_number", label: "Invoice number", type: "text" },
  { field: "invoice_date", label: "Invoice date", type: "date" },
  { field: "po_reference", label: "PO reference", type: "text" },
  { field: "vendor_gstin", label: "Vendor GSTIN", type: "text" },
  { field: "subtotal", label: "Subtotal (before GST)", type: "number" },
  { field: "cgst", label: "CGST", type: "number" },
  { field: "sgst", label: "SGST", type: "number" },
  { field: "igst", label: "IGST", type: "number" },
  { field: "total", label: "Invoice total", type: "number" },
  { field: "bank_account_number", label: "Bank account", type: "text" },
  { field: "bank_ifsc", label: "IFSC", type: "text" },
];

export const LINE_FIELDS: { field: "quantity" | "unit_price" | "amount"; label: string }[] = [
  { field: "quantity", label: "Qty" },
  { field: "unit_price", label: "Rate" },
  { field: "amount", label: "Amount" },
];

/** A path is a header field name, or `line_items.<index>.<quantity|unit_price|amount>`. */
export interface CorrectionInput {
  path: string;
  value: string | number | null;
}

export interface Correction {
  path: string;
  label: string;
  from: string | number | null;
  to: string | number | null;
}

/** Fields the grounding check must not flag once a person has confirmed them. */
export const GROUNDED_FIELDS = ["invoice_number", "total", "vendor_gstin", "bank_account_number"] as const;

function coerce(type: FieldType, raw: string | number | null): { ok: true; value: string | number | null } | { ok: false; error: string } {
  if (raw === null || (typeof raw === "string" && raw.trim() === "")) return { ok: true, value: null };
  if (type === "number") {
    const n = typeof raw === "number" ? raw : Number(String(raw).replace(/[₹,\s]/g, ""));
    return Number.isFinite(n) ? { ok: true, value: Math.round(n * 100) / 100 } : { ok: false, error: `"${raw}" is not a number` };
  }
  const s = String(raw).trim();
  if (type === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(s)) return { ok: false, error: `Dates must be YYYY-MM-DD (got "${s}")` };
  return { ok: true, value: s.slice(0, 120) };
}

/** Apply corrections to a copy of the reading. Unknown paths and unchanged values are rejected / skipped. */
export function applyCorrections(ex: Extracted, inputs: CorrectionInput[]): { ok: true; extracted: Extracted; changes: Correction[] } | { ok: false; error: string } {
  const next: Extracted = { ...ex, line_items: ex.line_items.map((l) => ({ ...l })) };
  const changes: Correction[] = [];
  for (const input of inputs.slice(0, 40)) {
    const line = /^line_items\.(\d+)\.(quantity|unit_price|amount)$/.exec(input.path);
    if (line) {
      const idx = Number(line[1]);
      const key = line[2] as "quantity" | "unit_price" | "amount";
      const item = next.line_items[idx];
      if (!item) return { ok: false, error: `There is no line ${idx + 1} on this invoice` };
      const v = coerce("number", input.value);
      if (!v.ok) return v;
      if (item[key] === v.value) continue;
      changes.push({ path: input.path, label: `Line ${idx + 1} ${LINE_FIELDS.find((f) => f.field === key)!.label.toLowerCase()}`, from: item[key], to: v.value });
      item[key] = v.value as number | null;
      continue;
    }
    const def = HEADER_FIELDS.find((f) => f.field === input.path);
    if (!def) return { ok: false, error: `"${input.path}" can't be corrected here` };
    const v = coerce(def.type, input.value);
    if (!v.ok) return v;
    const current = ex[def.field] as string | number | null;
    if (current === v.value) continue;
    changes.push({ path: input.path, label: def.label, from: current, to: v.value });
    (next as Record<string, unknown>)[def.field] = v.value;
  }
  if (!changes.length) return { ok: false, error: "Nothing changed — edit at least one value" };
  return { ok: true, extracted: next, changes };
}

export function describeCorrection(c: Correction): string {
  const show = (v: string | number | null) => (v === null || v === "" ? "blank" : String(v));
  return `${c.label}: ${show(c.from)} → ${show(c.to)}`;
}
