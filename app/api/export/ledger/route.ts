import type { NextRequest } from "next/server";
import { loadReference } from "@/lib/db/repo";
import { planPayment } from "@/lib/pipeline/rules/payment";
import { csvResponse, stamp } from "@/lib/server/csv";
import { workspaceForRequest } from "@/lib/server/workspace";

/** The workspace's AP ledger as CSV — the shape an accounts team imports into Excel / Tally / their ERP. */
export async function GET(req: NextRequest) {
  const ws = await workspaceForRequest();
  const ref = await loadReference(ws);
  const origin = req.nextUrl.origin;
  const vendors = new Map(ref.vendors.map((v) => [v.id, v]));
  const rows = [...ref.ledger]
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .map((i) => {
      const v = vendors.get(i.vendorId);
      const pay = i.status === "approved" ? planPayment(v, { total: i.total, subtotal: i.subtotal, invoiceDate: i.invoiceDate }) : null;
      return [
        i.id,
        i.status === "in_review" ? "in review" : i.status,
        v?.legalName ?? i.vendorId,
        v?.gstin ?? "",
        i.invoiceNumber,
        i.invoiceDate,
        i.poNumber,
        i.subtotal,
        i.tax,
        i.total,
        pay ? pay.tdsRatePct : "",
        pay ? pay.tds : "",
        pay ? pay.net : "",
        i.paymentDueOn,
        v?.msme ? `${v.msme.size} (${v.msme.udyam})` : "",
        i.runId ? `${origin}/runs/${i.runId}` : "",
      ];
    });
  return csvResponse(
    `clearmatch-ledger-${stamp()}.csv`,
    ["Ledger ID", "Status", "Vendor", "Vendor GSTIN", "Invoice no.", "Invoice date", "PO", "Taxable value (INR)", "GST (INR)", "Invoice total (INR)", "TDS %", "TDS (INR)", "Net payable (INR)", "Payment due", "MSME", "Run link"],
    rows,
  );
}
