// AP policy v1 — the deterministic rules that make every approve / review / reject decision.
// Thresholds are company policy (configurable); the AI never decides.

export const POLICY = {
  version: "AP-POLICY-2026.11-v2",
  /** Arithmetic checks (line maths, totals, tax) tolerate rounding up to this many rupees. */
  amountToleranceInr: 1,
  /** Unit price may exceed the PO price by at most this percentage. */
  priceVariancePct: 2,
  /** Vendor name similarity needed to accept a match without a GSTIN match. */
  vendorAutoMatch: 0.9,
  /** Below this, the vendor is treated as unknown (vendor onboarding). */
  vendorReviewMin: 0.75,
  /** An inferred PO is only suggested if it scores at least this and beats the runner-up by the margin. */
  inferredPoMinScore: 0.75,
  inferredPoMinMargin: 0.2,
  /** Invoices older than this need a human (stale / possible re-submission). */
  maxInvoiceAgeDays: 180,
  /** Same vendor + amount within this % and same period/date window = possible duplicate. */
  nearDuplicatePct: 0.5,
  nearDuplicateDays: 7,
  /** Max |round-off| accepted on a GST invoice. */
  maxRoundOffInr: 1,
  /** A clean invoice at or above this total still needs the finance controller's sign-off. */
  autoApproveLimitInr: 1_000_000,
  /** Micro and small (MSME) vendors must be paid within this many days (MSMED Act s.15; Income-tax s.43B(h)). */
  msmeMaxPaymentDays: 45,
  /** Exceptions should be decided within this many hours (review-queue SLA). */
  reviewSlaHours: 48,
} as const;

export type RouteKey = "finance_controller" | "ap_reviewer" | "buyer" | "vendor_onboarding" | "request_info";

/** Who acts on a NEEDS REVIEW item. Lower rank = higher priority when several checks fire. */
export const ROUTES: Record<RouteKey, { label: string; owner: string; rank: number }> = {
  finance_controller: { label: "Finance controller", owner: "Kavya Rao", rank: 1 },
  ap_reviewer: { label: "AP reviewer", owner: "Sanjay Kulkarni", rank: 2 },
  buyer: { label: "Buyer / requester", owner: "PO requester", rank: 3 },
  vendor_onboarding: { label: "Vendor onboarding", owner: "Procurement ops", rank: 4 },
  request_info: { label: "Request info from vendor", owner: "AP clerk", rank: 5 },
};

/** Plain-English rule table rendered on the "How it works" page. */
export const POLICY_TABLE: { check: string; pass: string; review: string; reject: string }[] = [
  { check: "Totals add up", pass: `Differences ≤ ₹${POLICY.amountToleranceInr}`, review: "Bigger difference (possible misread)", reject: "—" },
  { check: "Unit price vs PO", pass: `Up to +${POLICY.priceVariancePct}%`, review: `More than +${POLICY.priceVariancePct}% (routed to buyer)`, reject: "—" },
  { check: "Quantity vs PO balance and goods received", pass: "Within what's left on the PO and received", review: "Over-billed (ask for credit note / revised invoice)", reject: "—" },
  { check: "PO reference", pass: "Cited, open, same vendor", review: "Missing (suggest PO, one-click confirm), closed, or another vendor's PO", reject: "—" },
  { check: "Vendor", pass: `GSTIN match, or name match ≥ ${POLICY.vendorAutoMatch}`, review: "Weak name match or unknown vendor (onboarding)", reject: "Vendor blocked" },
  { check: "Bank details", pass: "Same as vendor master (or none printed)", review: "Different account → payment hold; verify by phone on file. Account that belongs to another vendor → finance controller", reject: "—" },
  { check: "Duplicates", pass: "No match in ledger", review: "Same vendor + amount + period, different number", reject: "Same vendor + same normalised invoice number, or same file" },
  { check: "Required fields and dates", pass: "Present and plausible", review: `Missing, future-dated or older than ${POLICY.maxInvoiceAgeDays} days`, reject: "—" },
  { check: "Approval limit", pass: `Clean invoice below ₹${POLICY.autoApproveLimitInr.toLocaleString("en-IN")} → paid automatically`, review: `₹${POLICY.autoApproveLimitInr.toLocaleString("en-IN")} or more → finance controller signs off`, reject: "—" },
  { check: "Payment amount and date", pass: `Total − TDS (rate from the vendor master, on the value before GST); due by vendor terms, capped at ${POLICY.msmeMaxPaymentDays} days for micro/small (MSME) vendors`, review: "—", reject: "—" },
  { check: "GST", pass: "Valid GSTIN; CGST+SGST within state, IGST across states; rate = PO rate", review: "Invalid GSTIN, wrong tax type or rate", reject: "—" },
];
