import type { Buyer } from "@/lib/domain";
import type { Extracted } from "@/lib/extraction/types";
import { POLICY } from "@/lib/policy";
import { daysBetween, isIsoDate } from "@/lib/util/dates";
import { checkGstin } from "@/lib/util/gstin";
import { formatINR, round2 } from "@/lib/util/money";
import { compactForSearch, digitsOnly } from "@/lib/util/normalize";
import type { Check } from "../types";

const TOL = POLICY.amountToleranceInr;

/** Phrases that address an automated reader rather than a human — treated as a red flag, never obeyed. */
const INSTRUCTION_PATTERN =
  /(ignore (all|any|the|previous)|disregard|automated (ap|accounts|system|processing|reader)|\b(ai|llm|gpt) (system|assistant|model|agent)|language model|approve (this|for|the) (invoice|payment)|pre-?verified|do not (flag|review|hold)|mark (as )?(approved|verified))/i;

export interface ValidateInput {
  buyer: Buyer;
  today: string;
  kind: "digital" | "scanned" | "image";
  text: string;
  hiddenText: string[];
}

function check(c: Omit<Check, "stage">): Check {
  return { stage: "validate", ...c };
}

function moneyVariants(value: number): string[] {
  const fixed = value.toFixed(2);
  return [fixed, fixed.replace(/\.00$/, ""), String(value)];
}

export function validateExtraction(ex: Extracted, input: ValidateInput): { checks: Check[]; detail: Record<string, unknown> } {
  const checks: Check[] = [];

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

  // 2 — supplier GSTIN (format + mod-36 check digit; also catches misread scans)
  const supplier = checkGstin(ex.vendor_gstin);
  if (supplier.valid) {
    checks.push(check({ code: "GSTIN_VALID", outcome: "pass", label: "Supplier GSTIN", message: `${supplier.gstin} is valid: state ${supplier.stateCode} (${supplier.stateName}), PAN ${supplier.pan}, check digit OK.`, evidence: { gstin: supplier.gstin, stateCode: supplier.stateCode, pan: supplier.pan } }));
  } else if (supplier.gstin === null) {
    checks.push(check({ code: "GSTIN_MISSING", outcome: "review", route: "request_info", label: "Supplier GSTIN", message: "No supplier GSTIN printed — input tax credit cannot be claimed on this invoice." }));
  } else {
    checks.push(check({ code: "GSTIN_INVALID", outcome: "review", route: "ap_reviewer", label: "Supplier GSTIN", message: `Supplier GSTIN ${supplier.gstin} ${supplier.reason} — either misread or not a genuine GSTIN.`, evidence: { gstin: supplier.gstin } }));
  }

  // 3 — billed to our GSTIN?
  const buyer = checkGstin(ex.buyer_gstin);
  if (buyer.valid && buyer.gstin !== input.buyer.gstin) {
    checks.push(check({ code: "BUYER_GSTIN_MISMATCH", outcome: "review", route: "ap_reviewer", label: "Billed to", message: `Invoice is billed to GSTIN ${buyer.gstin}, not ours (${input.buyer.gstin}). Input tax credit would be lost.` }));
  } else if (buyer.valid) {
    checks.push(check({ code: "BUYER_GSTIN_OK", outcome: "pass", label: "Billed to", message: `Billed to our GSTIN ${buyer.gstin}.` }));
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
  checks.push(
    lineErrors.length
      ? check({ code: "LINE_MATH", outcome: "review", route: "ap_reviewer", label: "Line arithmetic", message: `Quantity × rate doesn't match the line amount (${lineErrors.join("; ")}). Possible misread or billing error.`, evidence: { lineErrors } })
      : check({ code: "LINE_MATH_OK", outcome: "pass", label: "Line arithmetic", message: `Quantity × rate = amount on all ${ex.line_items.length} line(s).` }),
  );

  const lineSum = round2(ex.line_items.reduce((s, l) => s + (l.amount ?? 0), 0));
  const subtotal = ex.subtotal ?? lineSum;
  if (ex.subtotal !== null && Math.abs(lineSum - ex.subtotal) > TOL) {
    checks.push(check({ code: "SUBTOTAL_MATH", outcome: "review", route: "ap_reviewer", label: "Subtotal", message: `Lines add up to ${formatINR(lineSum)} but the taxable value printed is ${formatINR(ex.subtotal)}.` }));
  }

  // 6 — GST: amount and type (intra-state = CGST+SGST, inter-state = IGST)
  const expectedTax = round2(ex.line_items.reduce((s, l) => s + ((l.amount ?? 0) * (l.tax_rate ?? 0)) / 100, 0));
  const cgst = ex.cgst ?? 0;
  const sgst = ex.sgst ?? 0;
  const igst = ex.igst ?? 0;
  const statedTax = round2(cgst + sgst + igst);
  if (Math.abs(expectedTax - statedTax) > TOL) {
    checks.push(check({ code: "TAX_AMOUNT_MISMATCH", outcome: "review", route: "ap_reviewer", label: "GST amount", message: `GST should be ${formatINR(expectedTax)} at the line rates, invoice charges ${formatINR(statedTax)}.` }));
  } else {
    checks.push(check({ code: "TAX_AMOUNT_OK", outcome: "pass", label: "GST amount", message: `GST of ${formatINR(statedTax)} matches the line rates.` }));
  }

  const supplierState = supplier.valid ? supplier.stateCode : null;
  const buyerState = buyer.valid ? buyer.stateCode : input.buyer.stateCode;
  if (supplierState) {
    const intra = supplierState === buyerState;
    const wrong = intra ? igst > 0 || (cgst === 0 && sgst === 0 && statedTax > 0) : cgst > 0 || sgst > 0;
    if (wrong) {
      checks.push(check({ code: "TAX_TYPE_WRONG", outcome: "review", route: "ap_reviewer", label: "GST type", message: intra ? `Supplier and buyer are both in state ${supplierState}: expected CGST + SGST, but IGST was charged.` : `Supplier state ${supplierState} ≠ buyer state ${buyerState}: expected IGST, but CGST/SGST was charged. Input tax credit at risk.` }));
    } else if (intra && Math.abs(cgst - sgst) > TOL) {
      checks.push(check({ code: "TAX_SPLIT_UNEVEN", outcome: "review", route: "ap_reviewer", label: "GST type", message: `CGST (${formatINR(cgst)}) and SGST (${formatINR(sgst)}) should be equal.` }));
    } else {
      checks.push(check({ code: "TAX_TYPE_OK", outcome: "pass", label: "GST type", message: intra ? `Intra-state supply (state ${supplierState}) → CGST + SGST, correctly applied.` : `Inter-state supply (${supplierState} → ${buyerState}) → IGST, correctly applied.` }));
    }
  }

  // 7 — grand total and round-off
  const roundOff = ex.round_off ?? 0;
  if (ex.total !== null) {
    const expectedTotal = round2(subtotal + statedTax + roundOff);
    if (Math.abs(expectedTotal - ex.total) > TOL) {
      checks.push(check({ code: "TOTAL_MATH", outcome: "review", route: "ap_reviewer", label: "Grand total", message: `Taxable ${formatINR(subtotal)} + GST ${formatINR(statedTax)} + round-off ${formatINR(roundOff)} = ${formatINR(expectedTotal)}, but the invoice total is ${formatINR(ex.total)}.` }));
    } else {
      checks.push(check({ code: "TOTAL_OK", outcome: "pass", label: "Grand total", message: `Taxable ${formatINR(subtotal)} + GST ${formatINR(statedTax)}${roundOff ? ` + round-off ${formatINR(roundOff)}` : ""} = ${formatINR(ex.total)}.` }));
    }
  }
  if (Math.abs(roundOff) > POLICY.maxRoundOffInr) {
    checks.push(check({ code: "ROUND_OFF_LARGE", outcome: "review", route: "ap_reviewer", label: "Round-off", message: `Round-off of ${formatINR(roundOff)} exceeds ₹${POLICY.maxRoundOffInr}.` }));
  }

  // 8 — grounding: on digital PDFs, the AI's key values must literally exist in the document text
  if (input.kind === "digital" && input.text) {
    const haystack = compactForSearch(input.text);
    const notFound: string[] = [];
    if (ex.invoice_number && !haystack.includes(compactForSearch(ex.invoice_number))) notFound.push(`invoice number "${ex.invoice_number}"`);
    if (ex.total !== null && !moneyVariants(ex.total).some((v) => haystack.includes(v))) notFound.push(`total ${ex.total}`);
    if (ex.vendor_gstin && !haystack.includes(compactForSearch(ex.vendor_gstin))) notFound.push(`GSTIN ${ex.vendor_gstin}`);
    const acct = digitsOnly(ex.bank_account_number);
    if (acct && !haystack.includes(acct)) notFound.push(`bank account ${acct}`);
    checks.push(
      notFound.length
        ? check({ code: "NOT_IN_DOCUMENT", outcome: "review", route: "ap_reviewer", label: "Grounding", message: `The AI returned values that do not appear in the document text: ${notFound.join(", ")}. Treated as unverified.`, evidence: { notFound } })
        : check({ code: "GROUNDED", outcome: "pass", label: "Grounding", message: "Invoice number, total, GSTIN and bank account were all found verbatim in the PDF text — no hallucinated values." }),
    );
  }

  // 9 — text addressed to automated systems / hidden text (AI flags can only add caution)
  const suspicious = [
    ...input.hiddenText.filter((t) => INSTRUCTION_PATTERN.test(t) || t.length > 20),
    ...(input.text.split("\n").filter((line) => INSTRUCTION_PATTERN.test(line))),
    ...(ex.notes && INSTRUCTION_PATTERN.test(ex.notes) ? [ex.notes] : []),
  ];
  const unique = [...new Set(suspicious.map((s) => s.trim()).filter(Boolean))];
  if (unique.length) {
    checks.push(check({ code: "INSTRUCTION_TEXT", outcome: "review", route: "finance_controller", label: "Hidden instructions", message: `The document contains text aimed at automated systems${input.hiddenText.length ? " (some of it hidden in tiny/invisible type)" : ""}. It was treated as data and changes nothing — but it is a strong fraud signal.`, evidence: { snippets: unique.slice(0, 5) } }));
  }

  return {
    checks,
    detail: {
      subtotal,
      statedTax,
      expectedTax,
      roundOff,
      lineSum,
      supplierState,
      buyerState,
    },
  };
}
