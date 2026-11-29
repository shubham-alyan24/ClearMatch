import { NextResponse } from "next/server";
import { loadReference } from "@/lib/db/repo";
import { planPayment } from "@/lib/pipeline/rules/payment";
import { daysBetween, todayIso } from "@/lib/util/dates";
import { round2 } from "@/lib/util/money";
import { workspaceForRequest } from "@/lib/server/workspace";

const BUCKETS = [
  { key: "week1", label: "Next 7 days", from: 0, to: 7 },
  { key: "week2", label: "8–14 days", from: 8, to: 14 },
  { key: "week34", label: "15–28 days", from: 15, to: 28 },
  { key: "later", label: "Later", from: 29, to: Infinity },
] as const;

/** Cash view for the CFO: approved invoices waiting for their payment date, net of TDS. */
export async function GET() {
  const ws = await workspaceForRequest();
  const ref = await loadReference(ws);
  const today = todayIso();
  const vendors = new Map(ref.vendors.map((v) => [v.id, v]));
  const approved = ref.ledger.filter((i) => i.status === "approved" && i.paymentDueOn);
  const items = approved
    .map((i) => {
      const v = vendors.get(i.vendorId);
      const p = planPayment(v, { total: i.total, subtotal: i.subtotal, invoiceDate: i.invoiceDate });
      return {
        runId: i.runId,
        vendor: v?.legalName ?? i.vendorId,
        invoiceNumber: i.invoiceNumber,
        dueOn: i.paymentDueOn!,
        inDays: daysBetween(today, i.paymentDueOn!),
        gross: p.gross,
        tds: p.tds,
        net: p.net,
        msme: v?.msme && v.msme.size !== "medium" ? v.msme.size : null,
      };
    })
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  // Past the due date = went out in that payment run (the demo has no bank integration).
  const upcoming = items.filter((i) => i.inDays >= 0);
  const sum = (list: typeof items, k: "gross" | "tds" | "net") => round2(list.reduce((s, i) => s + i[k], 0));
  const buckets = BUCKETS.map((b) => {
    const list = upcoming.filter((i) => i.inDays >= b.from && i.inDays <= b.to);
    return { key: b.key, label: b.label, count: list.length, gross: sum(list, "gross"), tds: sum(list, "tds"), net: sum(list, "net") };
  });
  return NextResponse.json({
    today,
    buckets,
    totals: { count: upcoming.length, gross: sum(upcoming, "gross"), tds: sum(upcoming, "tds"), net: sum(upcoming, "net") },
    paidCount: items.length - upcoming.length,
    next: upcoming.slice(0, 5),
  });
}
