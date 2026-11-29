import type { LedgerInvoice, ReferenceData, Vendor } from "@/lib/domain";
import type { Extracted } from "@/lib/extraction/types";
import { POLICY } from "@/lib/policy";
import { daysBetween, formatDate, isIsoDate } from "@/lib/util/dates";
import { formatINR } from "@/lib/util/money";
import { digitsOnly, maskAccount, normalizeDocNumber, normalizeIfsc } from "@/lib/util/normalize";
import type { Check } from "../types";

const check = (c: Omit<Check, "stage">): Check => ({ stage: "risk", ...c });

function describeOriginal(inv: LedgerInvoice): string {
  const status = inv.status === "approved" ? `approved${inv.paymentDueOn ? `, payment scheduled ${formatDate(inv.paymentDueOn)}` : ""}` : "currently in review";
  return `${inv.invoiceNumber} dated ${formatDate(inv.invoiceDate)} for ${formatINR(inv.total)} (${status})`;
}

export function duplicateChecks(ex: Extracted, vendorKey: string, ref: ReferenceData, fileHash: string, runId: string): Check[] {
  const ledger = ref.ledger.filter((i) => i.status !== "rejected" && i.runId !== runId);
  const total = ex.total ?? 0;

  const sameFile = ledger.find((i) => i.fileHash === fileHash);
  if (sameFile) {
    return [check({ code: "DUPLICATE_FILE", outcome: "reject", label: "Duplicate", message: `This exact file was already processed as ${describeOriginal(sameFile)}. Paying again would be a duplicate payment.`, atRisk: total, evidence: { original: sameFile } })];
  }

  const norm = normalizeDocNumber(ex.invoice_number);
  const sameNumber = norm ? ledger.find((i) => i.vendorId === vendorKey && i.invoiceNumberNorm === norm) : undefined;
  if (sameNumber) {
    const formattingOnly = sameNumber.invoiceNumber !== ex.invoice_number;
    return [check({
      code: "DUPLICATE_INVOICE",
      outcome: "reject",
      label: "Duplicate",
      message: `Same invoice as ${describeOriginal(sameNumber)}.${formattingOnly ? ` The numbers differ only in formatting: "${ex.invoice_number}" vs "${sameNumber.invoiceNumber}" (both normalise to ${norm}).` : ""}`,
      atRisk: total,
      evidence: { original: sameNumber, normalized: norm },
    })];
  }

  const checks: Check[] = [];
  const sameVendorSameAmount = ledger.filter(
    (i) => i.vendorId === vendorKey && total > 0 && Math.abs(i.total - total) <= (total * POLICY.nearDuplicatePct) / 100,
  );
  for (const other of sameVendorSameAmount) {
    const samePeriod = Boolean(ex.service_period && other.servicePeriod && ex.service_period.toLowerCase() === other.servicePeriod.toLowerCase());
    const closeDates = Boolean(ex.invoice_date && other.invoiceDate && isIsoDate(ex.invoice_date) && isIsoDate(other.invoiceDate) && Math.abs(daysBetween(other.invoiceDate, ex.invoice_date)) <= POLICY.nearDuplicateDays);
    const differentPeriod = Boolean(ex.service_period && other.servicePeriod && !samePeriod);
    if ((samePeriod || closeDates) && !differentPeriod) {
      checks.push(check({ code: "POSSIBLE_DUPLICATE", outcome: "review", route: "ap_reviewer", label: "Duplicate", message: `Different number, but same vendor, same amount and ${samePeriod ? `same service period (${ex.service_period})` : "invoice dates within a week"} as ${describeOriginal(other)}. Likely re-billing — confirm before paying.`, atRisk: total, evidence: { original: other } }));
    } else {
      checks.push(check({ code: "RECURRING_AMOUNT", outcome: "info", label: "Duplicate", message: `Same amount as ${other.invoiceNumber}${other.servicePeriod ? ` (${other.servicePeriod})` : ""}, but ${ex.service_period ? `a different service period (${ex.service_period})` : "dated far apart"} — a recurring charge, not a duplicate.` }));
    }
  }
  if (!checks.some((c) => c.outcome === "review")) {
    checks.unshift(check({ code: "NO_DUPLICATE", outcome: "pass", label: "Duplicate", message: `No earlier invoice with this number (normalised: ${norm || "—"}), file fingerprint or amount-and-period.` }));
  }
  return checks;
}

export function bankChecks(ex: Extracted, vendor: Vendor | null, allVendors: Vendor[] = []): Check[] {
  const account = digitsOnly(ex.bank_account_number);
  const ifsc = normalizeIfsc(ex.bank_ifsc);
  // The account printed on the invoice belongs to a DIFFERENT vendor in the master: a classic sign of
  // payment diversion or a fake/duplicate vendor (one bank account behind two supplier names).
  const owner = account ? allVendors.find((v) => v.id !== vendor?.id && digitsOnly(v.bankAccount) === account) : undefined;
  const ownerCheck: Check[] = owner
    ? [check({
        code: "BANK_ACCOUNT_OF_OTHER_VENDOR",
        outcome: "review",
        route: "finance_controller",
        label: "Bank account owner",
        message: `The bank account on this invoice (${maskAccount(account)}) belongs to ${owner.legalName} (${owner.id}) in the vendor master, not to ${vendor?.legalName ?? ex.vendor_name ?? "this vendor"}. One account behind two supplier names is a fraud signal (payment diversion or a fake vendor). Payment held for the finance controller.`,
        atRisk: ex.total ?? 0,
        evidence: { account: maskAccount(account), belongsTo: owner.id },
      })]
    : [];
  if (!vendor) return ownerCheck;
  if (!account && !ifsc) {
    return [check({ code: "NO_BANK_DETAILS", outcome: "info", label: "Bank details", message: `No bank details printed — payment goes to the account on file (${vendor.bankName} ${maskAccount(vendor.bankAccount)}).` })];
  }
  const accountMismatch = account && account !== digitsOnly(vendor.bankAccount);
  const ifscMismatch = ifsc && ifsc !== normalizeIfsc(vendor.bankIfsc);
  if (accountMismatch || ifscMismatch) {
    return [check({
      code: "BANK_DETAILS_CHANGED",
      outcome: "review",
      route: "finance_controller",
      label: "Bank details",
      message: `Invoice asks for payment to ${ex.bank_name ?? "a different bank"} ${maskAccount(account)} (IFSC ${ifsc || "—"}), but the vendor master has ${vendor.bankName} ${maskAccount(vendor.bankAccount)} (IFSC ${vendor.bankIfsc}). Payment held. Verify by calling ${vendor.phone} — the number on file, never one printed on the invoice. Bank details only change through the vendor-master process.`,
      atRisk: ex.total ?? 0,
      evidence: {
        invoice: { bank: ex.bank_name, account: maskAccount(account), ifsc },
        master: { bank: vendor.bankName, account: maskAccount(vendor.bankAccount), ifsc: vendor.bankIfsc },
        phoneOnFile: vendor.phone,
      },
    }), ...ownerCheck];
  }
  return [check({ code: "BANK_MATCH", outcome: "pass", label: "Bank details", message: `Bank account ${maskAccount(account)} (IFSC ${ifsc}) matches the vendor master.` })];
}
