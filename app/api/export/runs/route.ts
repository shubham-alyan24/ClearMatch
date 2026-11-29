import type { NextRequest } from "next/server";
import { listRuns } from "@/lib/db/repo";
import { ROUTES, type RouteKey } from "@/lib/policy";
import { csvResponse, stamp } from "@/lib/server/csv";
import { workspaceForRequest } from "@/lib/server/workspace";

const DECISION: Record<string, string> = { APPROVED: "Approved", NEEDS_REVIEW: "Needs review", REJECTED: "Rejected" };

/** Every processed invoice with its decision and reason — for reporting or handing to an auditor. */
export async function GET(req: NextRequest) {
  const ws = await workspaceForRequest();
  const runs = await listRuns(ws, 1000);
  const origin = req.nextUrl.origin;
  const rows = runs.map((r) => [
    new Date(r.createdAt).toISOString().replace("T", " ").slice(0, 16),
    r.fileName,
    r.vendorName,
    r.invoiceNumber,
    r.invoiceDate,
    r.poNumber,
    r.total,
    r.status === "completed" || r.status === "failed" ? (DECISION[r.decision ?? ""] ?? "") : "Processing",
    r.decidedBy === "reviewer" ? "Reviewer" : r.decision ? "Rules" : "",
    r.route ? ROUTES[r.route as RouteKey]?.label ?? r.route : "",
    r.reviewState === "waiting_vendor" ? "Waiting for vendor" : r.reviewState === "open" ? "Open" : r.reviewState === "resolved" ? "Resolved" : "",
    r.atRisk,
    r.headline,
    `${origin}/runs/${r.id}`,
  ]);
  return csvResponse(
    `clearmatch-runs-${stamp()}.csv`,
    ["Received (UTC)", "File", "Vendor", "Invoice no.", "Invoice date", "PO", "Total (INR)", "Decision", "Decided by", "Owner", "Review state", "At risk (INR)", "Reason", "Run link"],
    rows,
  );
}
