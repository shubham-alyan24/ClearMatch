import { z } from "zod";

// What the "Read" stage extracts from an invoice. Values are exactly as printed (no inference).

export const ExtractedLineSchema = z.object({
  description: z.string(),
  hsn_sac: z.string().nullable(),
  quantity: z.number().nullable(),
  unit: z.string().nullable(),
  unit_price: z.number().nullable(),
  amount: z.number().nullable(),
  tax_rate: z.number().nullable(),
});

export const DOCUMENT_TYPES = [
  "tax_invoice", "invoice", "bill_of_supply", "credit_note", "debit_note", "proforma_invoice",
  "quotation", "purchase_order", "receipt", "statement", "blank_template", "other",
] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];
/** Documents that can legitimately be paid as a vendor invoice. */
export const PAYABLE_DOCUMENT_TYPES: readonly DocumentType[] = ["tax_invoice", "invoice", "bill_of_supply"];

export const ExtractedSchema = z.object({
  // v3 fields are optional so readings stored before they existed still load.
  document_type: z.enum(DOCUMENT_TYPES).optional(),
  place_of_supply: z.string().nullable().optional(),
  other_tax: z.number().nullable().optional(),
  other_charges: z.number().nullable().optional(),
  discount: z.number().nullable().optional(),
  amount_due: z.number().nullable().optional(),
  vendor_name: z.string().nullable(),
  vendor_gstin: z.string().nullable(),
  vendor_address: z.string().nullable(),
  buyer_name: z.string().nullable(),
  buyer_gstin: z.string().nullable(),
  invoice_number: z.string().nullable(),
  invoice_date: z.string().nullable(),
  due_date: z.string().nullable(),
  po_reference: z.string().nullable(),
  service_period: z.string().nullable(),
  currency: z.string().nullable(),
  line_items: z.array(ExtractedLineSchema),
  subtotal: z.number().nullable(),
  cgst: z.number().nullable(),
  sgst: z.number().nullable(),
  igst: z.number().nullable(),
  round_off: z.number().nullable(),
  total: z.number().nullable(),
  amounts_include_tax: z.boolean().nullable(),
  bank_account_name: z.string().nullable(),
  bank_account_number: z.string().nullable(),
  bank_ifsc: z.string().nullable(),
  bank_name: z.string().nullable(),
  notes: z.string().nullable(),
});

export type ExtractedLine = z.infer<typeof ExtractedLineSchema>;
export type Extracted = z.infer<typeof ExtractedSchema>;

const nullableString = { type: ["string", "null"] } as const;
const nullableNumber = { type: ["number", "null"] } as const;

function strictObject(properties: Record<string, unknown>) {
  return { type: "object", additionalProperties: false, required: Object.keys(properties), properties };
}

/** JSON Schema for Groq strict structured outputs (all keys required, nulls allowed). */
export const EXTRACTION_JSON_SCHEMA = strictObject({
  document_type: {
    type: "string",
    enum: [...DOCUMENT_TYPES],
    description: "What this document is. 'blank_template' = an invoice format with placeholder fields and no real values filled in.",
  },
  vendor_name: { ...nullableString, description: "Supplier / seller name as printed" },
  vendor_gstin: { ...nullableString, description: "Supplier GSTIN (15 characters)" },
  vendor_address: nullableString,
  buyer_name: { ...nullableString, description: "Bill-to / buyer name" },
  buyer_gstin: { ...nullableString, description: "Buyer GSTIN if printed" },
  invoice_number: { ...nullableString, description: "Invoice / bill number exactly as printed" },
  invoice_date: { ...nullableString, description: "Invoice date as YYYY-MM-DD" },
  due_date: { ...nullableString, description: "Due date as YYYY-MM-DD if printed" },
  po_reference: { ...nullableString, description: "Purchase order number exactly as printed; null if no PO number is printed" },
  service_period: { ...nullableString, description: "Billing / service period if printed, e.g. 'October 2026'" },
  currency: { ...nullableString, description: "ISO currency code from the printed code or symbol (₹/Rs → INR, $ → USD unless another dollar is named, € → EUR, £ → GBP)" },
  place_of_supply: { ...nullableString, description: "Place of supply exactly as printed, e.g. 'Karnataka (29)'; null if not printed" },
  line_items: {
    type: "array",
    items: strictObject({
      description: { type: "string" },
      hsn_sac: { ...nullableString, description: "HSN or SAC code" },
      quantity: nullableNumber,
      unit: nullableString,
      unit_price: { ...nullableNumber, description: "Rate per unit exactly as printed (it may include GST — copy it anyway)" },
      amount: { ...nullableNumber, description: "Line amount as printed. If the line shows both a net/taxable amount and a total including tax, use the net/taxable amount. If only one amount is printed (even if it includes GST), copy that one." },
      tax_rate: { ...nullableNumber, description: "Total GST rate in percent for the line, e.g. 18" },
    }),
  },
  subtotal: { ...nullableNumber, description: "Taxable value / sub-total before tax" },
  cgst: { ...nullableNumber, description: "Total CGST amount" },
  sgst: { ...nullableNumber, description: "Total SGST / UTGST amount" },
  igst: { ...nullableNumber, description: "Total IGST amount" },
  other_tax: { ...nullableNumber, description: "Tax amount that is NOT CGST/SGST/IGST: a line labelled 'Tax', 'Sales tax', 'VAT', a foreign GST, or cess. On non-Indian invoices the tax amount always goes here. null if none" },
  other_charges: { ...nullableNumber, description: "Shipping, freight, handling or other charges added outside the line items; null if none" },
  discount: { ...nullableNumber, description: "Total discount subtracted, as a positive number; null if none" },
  round_off: { ...nullableNumber, description: "Round-off adjustment (negative if subtracted)" },
  total: { ...nullableNumber, description: "Grand total of this invoice (before deposits, advances or previous balances)" },
  amount_due: { ...nullableNumber, description: "Balance due if printed and different from the total (after deposits/advances/credits or including previous balance); null otherwise" },
  amounts_include_tax: { type: ["boolean", "null"], description: "true if the printed line rates/amounts include GST (e.g. 'rates inclusive of GST', 'incl. GST' columns)" },
  bank_account_name: nullableString,
  bank_account_number: nullableString,
  bank_ifsc: nullableString,
  bank_name: nullableString,
  notes: { ...nullableString, description: "Remarks that matter for payment, e.g. changed bank details or order references; null if none" },
});

export function emptyExtraction(): Extracted {
  return {
    vendor_name: null, vendor_gstin: null, vendor_address: null, buyer_name: null, buyer_gstin: null,
    invoice_number: null, invoice_date: null, due_date: null, po_reference: null, service_period: null,
    currency: null, line_items: [], subtotal: null, cgst: null, sgst: null, igst: null, round_off: null,
    total: null, amounts_include_tax: null, bank_account_name: null, bank_account_number: null,
    bank_ifsc: null, bank_name: null, notes: null,
  };
}
