import { describe, expect, it } from "vitest";
import { checkGstin, gstinChecksumChar, makeGstin } from "@/lib/util/gstin";
import { normalizeCompanyName, normalizeDocNumber, normalizePoRef, poNumericTokens } from "@/lib/util/normalize";
import { companySimilarity, descriptionSimilarity } from "@/lib/util/fuzzy";
import { amountInWords } from "@/lib/util/words";
import { computeInvoiceTotals } from "@/lib/invoice-math";
import { normalizeTaxInclusive } from "@/lib/pipeline/rules/tax-inclusive";

describe("GSTIN", () => {
  it("validates a well-known example GSTIN", () => {
    expect(gstinChecksumChar("27AAPFU0939F1Z")).toBe("V");
    expect(checkGstin("27AAPFU0939F1ZV").valid).toBe(true);
  });
  it("catches a single misread character via the check digit", () => {
    const good = makeGstin("29", "AAKCA3915P");
    const misread = good.slice(0, 7) + (good[7] === "8" ? "3" : "8") + good.slice(8);
    expect(checkGstin(good).valid).toBe(true);
    const res = checkGstin(misread);
    expect(res.valid).toBe(false);
  });
  it("decodes state and PAN", () => {
    const res = checkGstin(makeGstin("36", "AAFCD5208H"));
    expect(res.valid && res.stateName).toBe("Telangana");
    expect(res.valid && res.pan).toBe("AAFCD5208H");
  });
});

describe("normalisation", () => {
  it("treats reformatted invoice numbers as the same", () => {
    expect(normalizeDocNumber("EVG/2026/0087")).toBe(normalizeDocNumber("EVG-2026-87"));
    expect(normalizeDocNumber("INV0042")).toBe(normalizeDocNumber("inv-42"));
  });
  it("keeps genuinely different numbers apart", () => {
    expect(normalizeDocNumber("INV-1-23")).not.toBe(normalizeDocNumber("INV-12-3"));
    expect(normalizeDocNumber("EVG/2026/0087")).not.toBe(normalizeDocNumber("EVG/2026/0102"));
  });
  it("normalises PO references", () => {
    expect(normalizePoRef("PO 2026/0150")).toBe(normalizePoRef("PO-2026-0150"));
    expect(normalizePoRef("P.O. No. 2026-0150")).toBe(normalizePoRef("PO-2026-0150"));
    expect(poNumericTokens("Your order 0150")).toEqual(["150"]);
  });
  it("strips legal suffixes from company names", () => {
    expect(normalizeCompanyName("M/s. Apex Office Supplies Pvt. Ltd.")).toBe("APEX OFFICE SUPPLIES");
    expect(companySimilarity("APEX OFFICE SUPPLIES PRIVATE LIMITED", "Apex Office Supplies Pvt Ltd")).toBe(1);
    expect(companySimilarity("Falcon Print House", "Apex Office Supplies Pvt Ltd")).toBeLessThan(0.5);
  });
  it("matches invoice wording to PO wording", () => {
    expect(descriptionSimilarity("Toner Cartridge 89A (compatible)", "Toner cartridge, LaserJet 89A compatible")).toBeGreaterThan(0.6);
    expect(descriptionSimilarity("Toner Cartridge 89A (compatible)", "Whiteboard markers, assorted colours, pack of 10")).toBeLessThan(0.3);
  });
});

describe("GST-inclusive pricing", () => {
  const base = {
    vendor_name: "X", vendor_gstin: null, vendor_address: null, buyer_name: null, buyer_gstin: null,
    invoice_number: "1", invoice_date: "2026-11-27", due_date: null, po_reference: null, service_period: null,
    currency: "INR", round_off: null, bank_account_name: null, bank_account_number: null, bank_ifsc: null,
    bank_name: null, notes: null, igst: null,
  };
  it("detects inclusive rates from the arithmetic and converts them", () => {
    const res = normalizeTaxInclusive({
      ...base,
      line_items: [
        { description: "Floor cleaner", hsn_sac: "3402", quantity: 20, unit: "can", unit_price: 531, amount: 10620, tax_rate: 18 },
        { description: "Hand wash", hsn_sac: "3401", quantity: 10, unit: "can", unit_price: 731.6, amount: 7316, tax_rate: 18 },
      ],
      subtotal: 15200, cgst: 1368, sgst: 1368, total: 17936, amounts_include_tax: null,
    });
    expect(res.inclusive).toBe(true);
    expect(res.extracted.line_items.map((l) => l.unit_price)).toEqual([450, 620]);
    expect(res.extracted.line_items.map((l) => l.amount)).toEqual([9000, 6200]);
    expect(res.extracted.subtotal).toBe(15200);
  });
  it("leaves normal (GST-exclusive) invoices alone, even if the AI wrongly flags them", () => {
    const res = normalizeTaxInclusive({
      ...base,
      line_items: [{ description: "Chair", hsn_sac: "9401", quantity: 2, unit: "nos", unit_price: 1000, amount: 2000, tax_rate: 18 }],
      subtotal: 2000, cgst: 180, sgst: 180, total: 2360, amounts_include_tax: true,
    });
    expect(res.inclusive).toBe(false);
    expect(res.extracted.line_items[0].unit_price).toBe(1000);
  });
});

describe("invoice maths", () => {
  it("adds up the happy-path invoice with a round-off", () => {
    const t = computeInvoiceTotals(
      [
        { qty: 200, unitPrice: 265, taxRate: 18 },
        { qty: 12, unitPrice: 3850, taxRate: 18 },
        { qty: 50, unitPrice: 179.5, taxRate: 18 },
      ],
      "intra",
      true,
    );
    expect(t.subtotal).toBe(108175);
    expect(t.cgst).toBe(9735.75);
    expect(t.total).toBe(127647);
    expect(t.roundOff).toBe(0.5);
  });
  it("writes amounts in Indian words", () => {
    expect(amountInWords(127647)).toBe("Rupees One Lakh Twenty Seven Thousand Six Hundred Forty Seven Only");
    expect(amountInWords(171100)).toBe("Rupees One Lakh Seventy One Thousand One Hundred Only");
  });
});
