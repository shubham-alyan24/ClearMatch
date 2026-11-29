// Shared bank account fraud signal.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { VENDORS, withTaxProfile } from "@/data/reference";
import type { Extracted } from "@/lib/extraction/types";
import { bankChecks } from "@/lib/pipeline/rules/risk";

const truth = (id: string): Extracted => JSON.parse(readFileSync(path.join(process.cwd(), "samples", "truth", `${id}.json`), "utf8"));
const vendors = VENDORS.map(withTaxProfile);
const apex = vendors.find((v) => v.id === "V-APEX")!;
const kaveri = vendors.find((v) => v.id === "V-KAVR")!;

describe("bank account that belongs to another vendor", () => {
  it("flags an invoice paying into another vendor's account, for the finance controller", () => {
    const ex = { ...truth("apex-0412"), bank_account_number: kaveri.bankAccount, bank_ifsc: kaveri.bankIfsc };
    const checks = bankChecks(ex, apex, vendors);
    const owner = checks.find((c) => c.code === "BANK_ACCOUNT_OF_OTHER_VENDOR");
    expect(owner?.outcome).toBe("review");
    expect(owner?.route).toBe("finance_controller");
    expect(owner?.message).toContain("Kaveri Facility Services");
    expect(checks.some((c) => c.code === "BANK_DETAILS_CHANGED")).toBe(true);
  });

  it("flags an unknown supplier using a known vendor's account", () => {
    const ex = { ...truth("apex-0412"), vendor_name: "Apex Supplies Co", bank_account_number: kaveri.bankAccount };
    expect(bankChecks(ex, null, vendors).map((c) => c.code)).toEqual(["BANK_ACCOUNT_OF_OTHER_VENDOR"]);
  });

  it("stays quiet when the account is the vendor's own", () => {
    const checks = bankChecks(truth("apex-0412"), apex, vendors);
    expect(checks.some((c) => c.code === "BANK_ACCOUNT_OF_OTHER_VENDOR")).toBe(false);
    expect(checks.some((c) => c.code === "BANK_MATCH")).toBe(true);
  });
});
