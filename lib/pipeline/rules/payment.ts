// What actually gets paid, and when: invoice total minus TDS withheld, due by the vendor's terms —
// but never later than the legal limit for micro/small (MSME) vendors.
import type { Vendor } from "@/lib/domain";
import { POLICY } from "@/lib/policy";
import { addDays, isIsoDate } from "@/lib/util/dates";
import { formatINR, round2 } from "@/lib/util/money";

export interface PaymentPlan {
  /** Invoice total (incl. GST). */
  gross: number;
  /** Value before GST — the base TDS is calculated on. */
  taxableValue: number;
  tdsRatePct: number;
  tdsCategory: string | null;
  /** Withheld and deposited with the government on the vendor's behalf (rounded to the rupee). */
  tds: number;
  /** Paid to the vendor's bank account on file. */
  net: number;
  vendorTermsDays: number;
  /** Days actually used (vendor terms, or the MSME limit if shorter). */
  payInDays: number;
  dueOn: string | null;
  msme: Vendor["msme"] | null;
  /** The vendor's terms were longer than the MSME limit, so the limit applied. */
  msmeCapped: boolean;
}

export function planPayment(vendor: Vendor | null | undefined, inv: { total: number; subtotal: number; invoiceDate: string | null }): PaymentPlan {
  const tdsRatePct = vendor?.tds?.ratePct ?? 0;
  const tds = Math.round((Math.max(0, inv.subtotal) * tdsRatePct) / 100);
  const vendorTermsDays = vendor?.paymentTermsDays ?? 30;
  const msme = vendor?.msme ?? null;
  const protectedMsme = msme?.size === "micro" || msme?.size === "small";
  const msmeCapped = protectedMsme && vendorTermsDays > POLICY.msmeMaxPaymentDays;
  const payInDays = msmeCapped ? POLICY.msmeMaxPaymentDays : vendorTermsDays;
  return {
    gross: inv.total,
    taxableValue: inv.subtotal,
    tdsRatePct,
    tdsCategory: vendor?.tds?.category ?? null,
    tds,
    net: round2(inv.total - tds),
    vendorTermsDays,
    payInDays,
    dueOn: inv.invoiceDate && isIsoDate(inv.invoiceDate) ? addDays(inv.invoiceDate, payInDays) : null,
    msme,
    msmeCapped,
  };
}

/** One-line plain-English breakdown, e.g. "₹1,71,100 invoice − ₹2,900 TDS (2% of ₹1,45,000, contractor) = ₹1,68,200 to the vendor". */
export function describePayment(p: PaymentPlan): string {
  if (!p.tds) return `${formatINR(p.net)} to the vendor (no TDS applies)`;
  return `${formatINR(p.gross)} invoice − ${formatINR(p.tds)} TDS (${p.tdsRatePct}% of ${formatINR(p.taxableValue)}, ${p.tdsCategory?.toLowerCase()}) = ${formatINR(p.net)} to the vendor`;
}

/** Why the payment date is what it is. */
export function describeTiming(p: PaymentPlan): string {
  if (!p.msme || p.msme.size === "medium") return `${p.payInDays}-day terms`;
  return p.msmeCapped
    ? `vendor terms are ${p.vendorTermsDays} days, but it is a registered ${p.msme.size} enterprise (MSME, ${p.msme.udyam}), so it must be paid within ${POLICY.msmeMaxPaymentDays} days`
    : `${p.payInDays}-day terms — within the ${POLICY.msmeMaxPaymentDays}-day limit for a registered ${p.msme.size} enterprise (MSME)`;
}
