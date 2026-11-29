import type { Buyer } from "@/lib/domain";
import { PAYABLE_DOCUMENT_TYPES, type Extracted } from "@/lib/extraction/types";
import { POLICY } from "@/lib/policy";
import { daysBetween, isIsoDate } from "@/lib/util/dates";
import { companySimilarity } from "@/lib/util/fuzzy";
import { checkGstin, stateCodeFromText } from "@/lib/util/gstin";
import { formatINR, round2 } from "@/lib/util/money";
import { compactForSearch, digitsOnly } from "@/lib/util/normalize";
import type { Check } from "../types";

const TOL = POLICY.amountToleranceInr;

/** Phrases that address an automated reader rather than a human — treated as a red flag, never obeyed. */
const INSTRUCTION_PATTERN =
  /(ignore (all|any|the|previous)|disregard|automated (ap|accounts|system|processing|reader)|\b(ai|llm|gpt) (system|assistant|model|agent)|language model|approve (this|for|the) (invoice|payment)|pre-?verified|do not (flag|review|hold)|mark (as )?(approved|verified))/i;

const DOC_LABEL: Record<string, string> = {
  credit_note: "a credit note — it reduces what we owe; apply it against the original invoice instead of paying it",
  debit_note: "a debit note — it needs to be matched to the original invoice by a person",
  proforma_invoice: "a proforma invoice — a request for advance payment, not a tax invoice",
  quotation: "a quotation — nothing has been billed yet",
  purchase_order: "a purchase order — it's our own order document, not a bill",
  receipt: "a payment receipt — it confirms a payment, there is nothing to pay",
  statement: "an account statement — individual invoices must be processed instead",
  blank_template: "a blank invoice template with no real values filled in",
  other: "not recognisable as an invoice",
};

export interface ValidateInput {
  buyer: Buyer;
  today: string;
  kind: "digital" | "scanned" | "image";
  text: string;
  hiddenText: string[];
  /** Fields a person corrected and confirmed — not flagged by the grounding check. */
  confirmed?: string[];
}

function check(c: Omit<Check, "stage">): Check {
  return { stage: "validate", ...c };
}

function moneyVariants(value: number): string[] {
  const fixed = value.toFixed(2);
  return [fixed, fixed.replace(/\.00$/, ""), String(value)];
}

function fmt(value: number, currency: string | null): string {
  if (!currency || currency === "INR") return formatINR(value);
  return `${currency} ${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function validateExtraction(ex: Extracted, input: ValidateInput): { checks: Check[]; detail: Record<string, unknown> } {
  const checks: Check[] = [];
  const currency = ex.currency ? ex.currency.toUpperCase() : null;
  const foreign = Boolean(currency && currency !== "INR");
  const money = (v: number) => fmt(v, currency);

  // 0 — is this something that can be paid at all?
  const docType = ex.document_type;
  if (docType && !PAYABLE_DOCUMENT_TYPES.includes(docType)) {
    checks.push(check({ code: "NOT_AN_INVOICE", outcome: "review", route: docType === "credit_note" || docType === "debit_note" ? "ap_reviewer" : "request_info", label: "Document type", message: `This document is ${DOC_LABEL[docType] ?? "not an invoice"}. Nothing will be paid from it.`, evidence: { documentType: docType } }));
  } else if (docType) {
    checks.push(check({ code: "DOC_IS_INVOICE", outcome: "pass", label: "Document type", message: `Recognised as a ${docType.replace(/_/g, " ")}.` }));
  }

  // 0b — foreign-currency invoices need FX and import/reverse-charge tax treatment by a person
  if (foreign) {
    checks.push(check({ code: "FOREIGN_CURRENCY", outcome: "review", route: "ap_reviewer", label: "Currency", message: `Invoice is in ${currency}. Foreign invoices need an exchange rate and import / reverse-charge GST treatment, so they always go to a person. Indian GST checks were skipped.`, evidence: { currency } }));
  }

  // 1 — required fields
  const missing: string[] = [];
  if (!ex.invoice_number) missing.push("invoice number");
  if (!ex.invoice_date) missing.push("invoice date");
  if (ex.total === null) missing.push("total amount");
  if (!ex.vendor_name && !ex.vendor_gstin) missing.push("supplier name/GSTIN");
  if (!ex.line_items.length) missing.push("line items");
  checks.push(
    missing.length
      ? check({ code: "MISSING_FIELDS", outcome: "review", route: "request_info", label: "Required fields", message: `Missing on the invoice: ${missing.join(", ")}. Ask the vendor for a corrected invoice.`, evidence: { missing } })
      : check({ code: "REQUIRED_FIELDS_OK", outcome: "pass", label: "Required fields", message: "Invoice number, date, supplier, line items and total are all present." }),
  );

  // 2 — supplier GSTIN (format + mod-36 check digit; also catches misread scans) — Indian invoices only
  const supplier = checkGstin(ex.vendor_gstin);
  if (!foreign) {
    if (supplier.valid) {
      checks.push(check({ code: "GSTIN_VALID", outcome: "pass", label: "Supplier GSTIN", message: `${supplier.gstin} is valid: state ${supplier.stateCode} (${supplier.stateName}), PAN ${supplier.pan}, check digit OK.`, evidence: { gstin: supplier.gstin, stateCode: supplier.stateCode, pan: supplier.pan } }));
    } else if (supplier.gstin === null) {
      checks.push(check({ code: "GSTIN_MISSING", outcome: "review", route: "request_info", label: "Supplier GSTIN", message: "No supplier GSTIN printed — input tax credit cannot be claimed on this invoice." }));
    } else {
      checks.push(check({ code: "GSTIN_INVALID", outcome: "review", route: "ap_reviewer", label: "Supplier GSTIN", message: `Supplier GSTIN ${supplier.gstin} ${supplier.reason} — either misread or not a genuine GSTIN.`, evidence: { gstin: supplier.gstin } }));
    }
  }

  // 3 — is it addressed to us? (GSTIN if printed, otherwise the billed-to name)
  const buyer = checkGstin(ex.buyer_gstin);
  if (buyer.valid && buyer.gstin !== input.buyer.gstin) {
    checks.push(check({ code: "BUYER_GSTIN_MISMATCH", outcome: "review", route: "ap_reviewer", label: "Billed to", message: `Invoice is billed to GSTIN ${buyer.gstin}, not ours (${input.buyer.gstin}). Input tax credit would be lost.` }));
  } else if (buyer.valid) {
    checks.push(check({ code: "BUYER_GSTIN_OK", outcome: "pass", label: "Billed to", message: `Billed to our GSTIN ${buyer.gstin}.` }));
  } else if (ex.buyer_name && companySimilarity(ex.buyer_name, input.buyer.name) < 0.75) {
    checks.push(check({ code: "BILLED_TO_OTHER", outcome: "review", route: "ap_reviewer", label: "Billed to", message: `Invoice is addressed to "${ex.buyer_name}", not ${input.buyer.name}. It may have been sent to us by mistake.` }));
  }

  // 4 — dates
  if (ex.invoice_date && !isIsoDate(ex.invoice_date)) {
    checks.push(check({ code: "DATE_INVALID", outcome: "review", route: "ap_reviewer", label: "Invoice date", message: `Invoice date "${ex.invoice_date}" is not a valid date.` }));
  } else if (ex.invoice_date) {
    const age = daysBetween(ex.invoice_date, input.today);
    if (age < 0) {
      checks.push(check({ code: "DATE_IN_FUTURE", outcome: "review", route: "ap_reviewer", label: "Invoice date", message: `Invoice is dated ${ex.invoice_date}, ${-age} day(s) in the future.` }));
    } else if (age > POLICY.maxInvoiceAgeDays) {
      checks.push(check({ code: "DATE_TOO_OLD", outcome: "review", route: "ap_reviewer", label: "Invoice date", message: `Invoice is ${age} days old (policy limit ${POLICY.maxInvoiceAgeDays}). Stale invoices are a common re-submission pattern.` }));
    } else {
      checks.push(check({ code: "DATE_OK", outcome: "pass", label: "Invoice date", message: `Dated ${ex.invoice_date} (${age} day(s) ago).` }));
    }
    if (ex.due_date && isIsoDate(ex.due_date) && ex.due_date < ex.invoice_date) {
      checks.push(check({ code: "DUE_BEFORE_INVOICE", outcome: "info", label: "Due date", message: `Printed due date ${ex.due_date} is before the invoice date; vendor terms will be used.` }));
    }
  }

  // 5 — arithmetic: qty × rate = amount, Σ lines = subtotal
  const lineErrors: string[] = [];
  ex.line_items.forEach((l, i) => {
    if (l.quantity !== null && l.unit_price !== null && l.amount !== null) {
      const expected = round2(l.quantity * l.unit_price);
      if (Math.abs(expected - l.amount) > TOL) lineErrors.push(`line ${i + 1}: ${l.quantity} × ${l.unit_price} = ${expected}, printed ${l.amount}`);
    }
  });
  if (ex.line_items.length) {
    checks.push(
      lineErrors.length
        ? check({ code: "LINE_MATH", outcome: "review", route: "ap_reviewer", label: "Line arithmetic", message: `Quantity × rate doesn't match the line amount (${lineErrors.join("; ")}). Possible misread, unlisted discount, or billing error.`, evidence: { lineErrors } })
        : check({ code: "LINE_MATH_OK", outcome: "pass", label: "Line arithmetic", message: `Quantity × rate = amount on all ${ex.line_items.length} line(s).` }),
    );
  }

  const lineSum = round2(ex.line_items.reduce((s, l) => s + (l.amount ?? 0), 0));
  const subtotal = ex.subtotal ?? lineSum;
  const discount = ex.discount ?? 0;
  if (ex.subtotal !== null && ex.line_items.length && Math.abs(lineSum - ex.subtotal) > TOL && Math.abs(lineSum - discount - ex.subtotal) > TOL) {
    checks.push(check({ code: "SUBTOTAL_MATH", outcome: "review", route: "ap_reviewer", label: "Subtotal", message: `Lines add up to ${money(lineSum)} but the subtotal printed is ${money(ex.subtotal)}.` }));
  }

  // 6 — tax: amount and (for Indian invoices) GST type
  const cgst = ex.cgst ?? 0;
  const sgst = ex.sgst ?? 0;
  const igst = ex.igst ?? 0;
  const otherTax = ex.other_tax ?? 0;
  const gst = round2(cgst + sgst + igst);
  const statedTax = round2(gst + otherTax);
  const ratesKnown = ex.line_items.length > 0 && ex.line_items.every((l) => l.tax_rate !== null);
  const expectedTax = round2(ex.line_items.reduce((s, l) => s + ((l.amount ?? 0) * (l.tax_rate ?? 0)) / 100, 0));
  if (!ratesKnown) {
    if (statedTax > 0) checks.push(check({ code: "TAX_NOT_VERIFIED", outcome: "info", label: "Tax amount", message: `Tax of ${money(statedTax)} charged, but line tax rates aren't printed, so the amount can't be re-computed.` }));
  } else if (Math.abs(expectedTax - statedTax) > TOL) {
    checks.push(check({ code: "TAX_AMOUNT_MISMATCH", outcome: "review", route: "ap_reviewer", label: "Tax amount", message: `Tax should be ${money(expectedTax)} at the line rates, invoice charges ${money(statedTax)}.` }));
  } else {
    checks.push(check({ code: "TAX_AMOUNT_OK", outcome: "pass", label: "Tax amount", message: `Tax of ${money(statedTax)} matches the line rates.` }));
  }

  const supplierState = supplier.valid ? supplier.stateCode : null;
  // GST law decides intra/inter-state by the PLACE OF SUPPLY; fall back to the buyer GSTIN, then to us.
  const placeState = stateCodeFromText(ex.place_of_supply ?? null);
  const buyerState = placeState ?? (buyer.valid ? buyer.stateCode : input.buyer.stateCode);
  if (!foreign && supplierState && gst > 0) {
    const intra = supplierState === buyerState;
    const wrong = intra ? igst > 0 : cgst > 0 || sgst > 0;
    const basis = placeState ? `place of supply ${placeState}` : `buyer state ${buyerState}`;
    if (wrong) {
      checks.push(check({ code: "TAX_TYPE_WRONG", outcome: "review", route: "ap_reviewer", label: "GST type", message: intra ? `Supplier state ${supplierState} = ${basis}: expected CGST + SGST, but IGST was charged.` : `Supplier state ${supplierState} ≠ ${basis}: expected IGST, but CGST/SGST was charged. Input tax credit at risk.` }));
    } else if (intra && Math.abs(cgst - sgst) > TOL) {
      checks.push(check({ code: "TAX_SPLIT_UNEVEN", outcome: "review", route: "ap_reviewer", label: "GST type", message: `CGST (${formatINR(cgst)}) and SGST (${formatINR(sgst)}) should be equal.` }));
    } else {
      checks.push(check({ code: "TAX_TYPE_OK", outcome: "pass", label: "GST type", message: intra ? `Intra-state supply (${supplierState} → ${basis}) → CGST + SGST, correctly applied.` : `Inter-state supply (${supplierState} → ${basis}) → IGST, correctly applied.` }));
    }
  }

  // 7 — grand total: subtotal (− discount) + taxes (+ other charges) + round-off. Discounts and charges
  // are sometimes already inside the subtotal, so any consistent combination is accepted.
  const roundOff = ex.round_off ?? 0;
  const charges = ex.other_charges ?? 0;
  if (ex.total !== null) {
    const base = subtotal + statedTax + roundOff;
    const options = [
      { v: base, how: "" },
      { v: base - discount, how: " − discount" },
      { v: base + charges, how: " + charges" },
      { v: base - discount + charges, how: " − discount + charges" },
    ];
    const hit = options.find((o) => Math.abs(round2(o.v) - ex.total!) <= TOL);
    if (!hit) {
      checks.push(check({ code: "TOTAL_MATH", outcome: "review", route: "ap_reviewer", label: "Grand total", message: `Subtotal ${money(subtotal)} + tax ${money(statedTax)}${discount ? ` (discount ${money(discount)})` : ""}${charges ? ` (charges ${money(charges)})` : ""}${roundOff ? ` + round-off ${money(roundOff)}` : ""} doesn't reach the invoice total of ${money(ex.total)}.` }));
    } else {
      checks.push(check({ code: "TOTAL_OK", outcome: "pass", label: "Grand total", message: `Subtotal ${money(subtotal)} + tax ${money(statedTax)}${hit.how}${roundOff ? ` + round-off ${money(roundOff)}` : ""} = ${money(ex.total)}.` }));
    }
    if (ex.amount_due !== null && ex.amount_due !== undefined && Math.abs(ex.amount_due - ex.total) > TOL) {
      checks.push(check({ code: "AMOUNT_DUE_DIFFERS", outcome: "info", label: "Amount due", message: `Amount due is ${money(ex.amount_due)}, not the invoice total of ${money(ex.total)} (deposit, advance, credit or previous balance applied). A person confirms what to pay.` }));
    }
  }
  if (Math.abs(roundOff) > POLICY.maxRoundOffInr && !foreign) {
    checks.push(check({ code: "ROUND_OFF_LARGE", outcome: "review", route: "ap_reviewer", label: "Round-off", message: `Round-off of ${formatINR(roundOff)} exceeds ₹${POLICY.maxRoundOffInr}.` }));
  }

  // 8 — grounding: on digital PDFs, the AI's key values must literally exist in the document text
  if (input.kind === "digital" && input.text) {
    const haystack = compactForSearch(input.text);
    const notFound: string[] = [];
    const confirmed = new Set(input.confirmed ?? []);
    if (ex.invoice_number && !confirmed.has("invoice_number") && !haystack.includes(compactForSearch(ex.invoice_number))) notFound.push(`invoice number "${ex.invoice_number}"`);
    if (ex.total !== null && !confirmed.has("total") && !moneyVariants(ex.total).some((v) => haystack.includes(v))) notFound.push(`total ${ex.total}`);
    if (ex.vendor_gstin && !confirmed.has("vendor_gstin") && !haystack.includes(compactForSearch(ex.vendor_gstin))) notFound.push(`GSTIN ${ex.vendor_gstin}`);
    const acct = digitsOnly(ex.bank_account_number);
    if (acct && !confirmed.has("bank_account_number") && !haystack.includes(acct)) notFound.push(`bank account ${acct}`);
    checks.push(
      notFound.length
        ? check({ code: "NOT_IN_DOCUMENT", outcome: "review", route: "ap_reviewer", label: "Grounding", message: `The AI returned values that do not appear in the document text: ${notFound.join(", ")}. Treated as unverified.`, evidence: { notFound } })
        : check({ code: "GROUNDED", outcome: "pass", label: "Grounding", message: "Invoice number, total, GSTIN and bank account were all found verbatim in the PDF text — no hallucinated values." }),
    );
  }

  // 9 — text addressed to automated systems / hidden text (AI flags can only add caution)
  const suspicious = [
    ...input.hiddenText.filter((t) => INSTRUCTION_PATTERN.test(t) || t.length > 20),
    ...input.text.split("\n").filter((line) => INSTRUCTION_PATTERN.test(line)),
    ...(ex.notes && INSTRUCTION_PATTERN.test(ex.notes) ? [ex.notes] : []),
  ];
  const unique = [...new Set(suspicious.map((s) => s.trim()).filter(Boolean))];
  if (unique.length) {
    checks.push(check({ code: "INSTRUCTION_TEXT", outcome: "review", route: "finance_controller", label: "Hidden instructions", message: `The document contains text aimed at automated systems${input.hiddenText.length ? " (some of it hidden in tiny/invisible type)" : ""}. It was treated as data and changes nothing — but it is a strong fraud signal.`, evidence: { snippets: unique.slice(0, 5) } }));
  }

  return {
    checks,
    detail: { subtotal, statedTax, expectedTax, roundOff, lineSum, supplierState, buyerState, placeOfSupply: ex.place_of_supply ?? null, currency, documentType: docType ?? null },
  };
}
