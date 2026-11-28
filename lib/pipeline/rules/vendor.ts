import type { Vendor } from "@/lib/domain";
import type { Extracted } from "@/lib/extraction/types";
import { POLICY } from "@/lib/policy";
import { companySimilarity } from "@/lib/util/fuzzy";
import { checkGstin, cleanGstin } from "@/lib/util/gstin";
import type { Check } from "../types";

export interface VendorMatch {
  vendor: Vendor | null;
  method: "gstin" | "name" | null;
  score: number;
  candidates: { id: string; name: string; score: number }[];
  checks: Check[];
}

const check = (c: Omit<Check, "stage">): Check => ({ stage: "vendor", ...c });

export function matchVendor(ex: Extracted, vendors: Vendor[]): VendorMatch {
  const gstin = cleanGstin(ex.vendor_gstin);
  const byGstin = gstin ? vendors.find((v) => v.gstin === gstin) : undefined;
  const candidates = vendors
    .map((v) => ({
      id: v.id,
      name: v.legalName,
      score: Math.max(...[v.legalName, ...v.aliases].map((n) => companySimilarity(ex.vendor_name ?? "", n))),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);

  let vendor: Vendor | null = null;
  let method: VendorMatch["method"] = null;
  let score = 0;
  const checks: Check[] = [];

  if (byGstin) {
    vendor = byGstin;
    method = "gstin";
    score = 1;
  } else if (candidates[0] && candidates[0].score >= POLICY.vendorAutoMatch) {
    vendor = vendors.find((v) => v.id === candidates[0].id) ?? null;
    method = "name";
    score = candidates[0].score;
    const printed = checkGstin(ex.vendor_gstin);
    if (vendor && printed.valid && printed.gstin !== vendor.gstin) {
      checks.push(check({ code: "VENDOR_GSTIN_MISMATCH", outcome: "review", route: "ap_reviewer", label: "Vendor identity", message: `Name matches ${vendor.legalName}, but the GSTIN on the invoice (${printed.gstin}) differs from the vendor master (${vendor.gstin}). Possible impersonation or a new registration.` }));
    }
  } else if (candidates[0] && candidates[0].score >= POLICY.vendorReviewMin) {
    score = candidates[0].score;
    checks.push(check({ code: "VENDOR_UNCERTAIN", outcome: "review", route: "ap_reviewer", label: "Vendor identity", message: `"${ex.vendor_name}" only loosely matches ${candidates[0].name} (similarity ${candidates[0].score.toFixed(2)}) and the GSTIN doesn't match. A person must confirm who this is.` }));
  } else {
    checks.push(check({ code: "VENDOR_UNKNOWN", outcome: "review", route: "vendor_onboarding", label: "Vendor identity", message: `"${ex.vendor_name ?? "Unknown supplier"}" (GSTIN ${gstin ?? "not printed"}) is not in the vendor master. No payment until the vendor is onboarded and verified.` }));
  }

  if (vendor) {
    if (vendor.status === "blocked") {
      checks.push(check({ code: "VENDOR_BLOCKED", outcome: "reject", label: "Vendor status", message: `${vendor.legalName} is blocked in the vendor master: ${vendor.statusReason ?? "no reason recorded"}`, atRisk: ex.total ?? 0 }));
    } else {
      checks.push(check({
        code: "VENDOR_MATCHED",
        outcome: "pass",
        label: "Vendor identity",
        message: method === "gstin"
          ? `Matched ${vendor.legalName} (${vendor.id}) on GSTIN ${vendor.gstin}. Active vendor, ${vendor.paymentTermsDays}-day terms.`
          : `Matched ${vendor.legalName} (${vendor.id}) by name (similarity ${score.toFixed(2)}). Active vendor.`,
      }));
    }
  }

  return { vendor, method, score, candidates, checks };
}

export function vendorKey(vendor: Vendor | null, ex: Extracted): string {
  if (vendor) return vendor.id;
  const gstin = cleanGstin(ex.vendor_gstin);
  return gstin ? `GSTIN:${gstin}` : `NAME:${(ex.vendor_name ?? "unknown").toUpperCase()}`;
}
