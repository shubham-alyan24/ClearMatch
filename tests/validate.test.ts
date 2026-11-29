// Real-world robustness rules found by running public invoices through the pipeline.
import { describe, expect, it } from "vitest";
import { BUYER } from "@/data/reference";
import type { Extracted } from "@/lib/extraction/types";
import { recoverUnlabelledTax } from "@/lib/pipeline/rules/repair";
import { validateExtraction } from "@/lib/pipeline/rules/validate";
import { makeGstin, stateCodeFromText } from "@/lib/util/gstin";

const input = { buyer: BUYER, today: "2026-11-29", kind: "scanned" as const, text: "", hiddenText: [] };

function ex(over: Partial<Extracted>): Extracted {
  return {
    document_type: "tax_invoice",
    vendor_name: "Some Vendor", vendor_gstin: null, vendor_address: null, buyer_name: BUYER.name, buyer_gstin: null,
    invoice_number: "INV-1", invoice_date: "2026-11-20", due_date: null, po_reference: null, service_period: null,
    currency: "INR", place_of_supply: null,
    line_items: [{ description: "Widget", hsn_sac: null, quantity: 2, unit: "nos", unit_price: 50, amount: 100, tax_rate: null }],
    subtotal: 100, cgst: null, sgst: null, igst: null, other_tax: null, other_charges: null, discount: null,
    round_off: null, total: 100, amount_due: null, amounts_include_tax: null,
    bank_account_name: null, bank_account_number: null, bank_ifsc: null, bank_name: null, notes: null,
    ...over,
  };
}
const codes = (e: Extracted) => validateExtraction(e, input).checks.filter((c) => c.outcome === "review" || c.outcome === "reject").map((c) => c.code);

describe("real-world validation", () => {
  it("routes foreign-currency invoices to a person without misleading GST findings", () => {
    const c = codes(ex({ currency: "USD", other_tax: 10, total: 110 }));
    expect(c).toContain("FOREIGN_CURRENCY");
    expect(c).not.toContain("GSTIN_MISSING");
    expect(c).not.toContain("TOTAL_MATH");
  });

  it("accepts totals that include shipping or a discount", () => {
    expect(codes(ex({ other_charges: 15, total: 115 }))).not.toContain("TOTAL_MATH");
    expect(codes(ex({ discount: 20, total: 80 }))).not.toContain("TOTAL_MATH");
    expect(codes(ex({ total: 140 }))).toContain("TOTAL_MATH");
  });

  it("flags documents that are not invoices", () => {
    expect(codes(ex({ document_type: "quotation" }))).toContain("NOT_AN_INVOICE");
    expect(codes(ex({ document_type: "credit_note" }))).toContain("NOT_AN_INVOICE");
    expect(codes(ex({ document_type: "tax_invoice" }))).not.toContain("NOT_AN_INVOICE");
  });

  it("flags invoices addressed to someone else", () => {
    expect(codes(ex({ buyer_name: "Ramesh Kumar" }))).toContain("BILLED_TO_OTHER");
    expect(codes(ex({ buyer_name: "KESTREL LIVING PRIVATE LIMITED" }))).not.toContain("BILLED_TO_OTHER");
  });

  it("decides CGST+SGST vs IGST by the printed place of supply", () => {
    const gujaratSupplier = makeGstin("24", "AABCA1234F");
    const base = { vendor_gstin: gujaratSupplier, line_items: [{ description: "Item", hsn_sac: null, quantity: 1, unit: null, unit_price: 100, amount: 100, tax_rate: 18 }], subtotal: 100 };
    // Supplier in Gujarat, place of supply Gujarat → intra-state → CGST+SGST is correct (even though we are in Karnataka)
    expect(codes(ex({ ...base, place_of_supply: "GUJARAT", cgst: 9, sgst: 9, total: 118 }))).not.toContain("TAX_TYPE_WRONG");
    // Same invoice, no place of supply printed → judged against our state (29) → IGST expected
    expect(codes(ex({ ...base, cgst: 9, sgst: 9, total: 118 }))).toContain("TAX_TYPE_WRONG");
  });

  it("recovers a tax line the AI left out — only when the text proves it", () => {
    const missed = ex({ currency: "USD", subtotal: 85, total: 93.5, line_items: [{ description: "Web design", hsn_sac: null, quantity: 1, unit: null, unit_price: 85, amount: 85, tax_rate: null }] });
    const text = "Sub Total $85.00\nTax $8.50\nTotal $93.50";
    expect(recoverUnlabelledTax(missed, text).extracted.other_tax).toBe(8.5);
    // A tax-labelled number that doesn't fill the gap is ignored
    expect(recoverUnlabelledTax(missed, "Tax ID 12.34\nTotal $93.50").recovered).toBeNull();
  });

  it("reads state codes from printed place-of-supply text", () => {
    expect(stateCodeFromText("Karnataka (29)")).toBe("29");
    expect(stateCodeFromText("29-Karnataka")).toBe("29");
    expect(stateCodeFromText("GUJARAT")).toBe("24");
    expect(stateCodeFromText("Somewhere")).toBeNull();
  });
});
