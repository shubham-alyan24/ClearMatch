"use client";

import { useState } from "react";
import { Download, Loader2, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { resetMyWorkspace } from "@/components/shell/workspace-chip";
import { usePoll } from "@/lib/client/use-poll";
import type { ReferenceData } from "@/lib/domain";
import { formatDate } from "@/lib/util/dates";
import { formatINR } from "@/lib/util/money";
import { maskAccount } from "@/lib/util/normalize";
import { cn } from "@/lib/utils";

const th = "px-3 py-2 text-left text-[11px] font-medium text-muted-foreground uppercase";
const td = "px-3 py-2 align-top";

export default function RecordsPage() {
  const { data } = usePoll<ReferenceData>("/api/records", 5000);
  const [busy, setBusy] = useState(false);

  const billed = (po: string, line: number) =>
    (data?.consumption ?? [])
      .filter((c) => c.poNumber === po && c.lineNo === line && data?.ledger.find((i) => i.id === c.invoiceId)?.status === "approved")
      .reduce((s, c) => s + c.qty, 0);
  const pending = (po: string, line: number) =>
    (data?.consumption ?? [])
      .filter((c) => c.poNumber === po && c.lineNo === line && data?.ledger.find((i) => i.id === c.invoiceId)?.status === "in_review")
      .reduce((s, c) => s + c.qty, 0);
  const received = (po: string, line: number) => (data?.receipts ?? []).filter((r) => r.poNumber === po && r.lineNo === line).reduce((s, r) => s + r.qtyReceived, 0);
  const vendorName = (id: string) => data?.vendors.find((v) => v.id === id)?.legalName ?? id.replace(/^GSTIN:/, "Unknown · ");

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 md:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Records</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            The procurement data ClearMatch checks against (an export from the buyer&apos;s ERP — shared, read-only) and the AP ledger it writes to (your workspace only).
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
        <Button variant="outline" nativeButton={false} render={<a href="/api/export/ledger" download />}>
          <Download className="size-4" /> Export ledger (Excel)
        </Button>
        <Button
          variant="outline"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            if (!(await resetMyWorkspace())) setBusy(false);
          }}
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : <RotateCcw className="size-4" />} Reset my workspace
        </Button>
        </div>
      </div>

      {!data ? (
        <p className="mt-8 text-muted-foreground">Loading…</p>
      ) : (
        <Tabs defaultValue="pos" className="mt-5">
          <TabsList>
            <TabsTrigger value="pos">Purchase orders</TabsTrigger>
            <TabsTrigger value="vendors">Vendor master</TabsTrigger>
            <TabsTrigger value="grn">Goods receipts</TabsTrigger>
            <TabsTrigger value="ledger">AP ledger</TabsTrigger>
          </TabsList>

          <TabsContent value="pos" className="mt-3 space-y-3">
            {data.purchaseOrders.map((po) => (
              <div key={po.poNumber} className="rounded-xl border bg-card p-4">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className="font-mono font-semibold">{po.poNumber}</span>
                  <span className="font-medium">{po.title}</span>
                  <span className="text-sm text-muted-foreground">{vendorName(po.vendorId)} · {formatDate(po.poDate)} · {po.kind} · {po.requester}</span>
                </div>
                <table className="mt-2 w-full table-fixed text-[13px]">
                  <thead><tr className="border-b"><th className={cn(th, "w-14")}>Line</th><th className={th}>Description</th><th className={cn(th, "w-28 text-right")}>Rate</th><th className={cn(th, "w-[38%]")}>Billed vs ordered</th></tr></thead>
                  <tbody className="tabular">
                    {data.poLines.filter((l) => l.poNumber === po.poNumber).map((l) => {
                      const b = billed(po.poNumber, l.lineNo);
                      const p = pending(po.poNumber, l.lineNo);
                      const rcv = received(po.poNumber, l.lineNo);
                      const pct = Math.min(100, (b / l.qty) * 100);
                      const pPct = Math.max(0, Math.min(100 - pct, (p / l.qty) * 100));
                      return (
                        <tr key={l.lineNo} className="border-b last:border-0">
                          <td className={td}>{l.lineNo}</td>
                          <td className={td}>{l.description} <span className="font-mono text-[11px] text-muted-foreground">{l.hsnSac}</span></td>
                          <td className={cn(td, "text-right")}>{formatINR(l.unitPrice)}</td>
                          <td className={td}>
                            <div className="flex h-2 gap-0.5 overflow-hidden rounded-full bg-primary/10">
                              {pct > 0 && <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} title={`Billed (approved): ${b}`} />}
                              {pPct > 0 && <div className="h-full rounded-full bg-warn" style={{ width: `${pPct}%` }} title={`Reserved by invoices in review: ${p}`} />}
                            </div>
                            <div className="mt-1 text-[11.5px] text-muted-foreground">
                              billed {b}{p ? <span className="text-warn-text"> + {p} in review</span> : null} of {l.qty} {l.unit}
                              {po.kind === "goods" ? ` · received ${rcv}` : ""} · {Math.max(0, l.qty - b - p)} left
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ))}
          </TabsContent>

          <TabsContent value="vendors" className="mt-3">
            <div className="overflow-x-auto rounded-xl border bg-card">
              <table className="w-full text-[13px]">
                <thead><tr className="border-b"><th className={th}>Vendor</th><th className={th}>GSTIN</th><th className={th}>Bank on file</th><th className={th}>Terms</th><th className={th}>Status</th></tr></thead>
                <tbody>
                  {data.vendors.map((v) => (
                    <tr key={v.id} className="border-b last:border-0">
                      <td className={td}><div className="font-medium">{v.legalName}</div><div className="text-[11.5px] text-muted-foreground">{v.id} · {v.stateName} · {v.phone}</div></td>
                      <td className={cn(td, "font-mono text-xs")}>{v.gstin}</td>
                      <td className={td}>{v.bankName} {maskAccount(v.bankAccount)}<div className="font-mono text-[11px] text-muted-foreground">{v.bankIfsc}</div></td>
                      <td className={td}>{v.paymentTermsDays} days</td>
                      <td className={td}>{v.status === "blocked" ? <span className="font-medium text-bad-text" title={v.statusReason ?? ""}>Blocked</span> : <span className="text-good-text">Active</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </TabsContent>

          <TabsContent value="grn" className="mt-3">
            <div className="overflow-x-auto rounded-xl border bg-card">
              <table className="w-full text-[13px]">
                <thead><tr className="border-b"><th className={th}>GRN</th><th className={th}>PO · line</th><th className={cn(th, "text-right")}>Qty received</th><th className={th}>Received on</th></tr></thead>
                <tbody className="tabular">
                  {data.receipts.map((r, i) => (
                    <tr key={i} className="border-b last:border-0"><td className={cn(td, "font-mono")}>{r.grnNumber}</td><td className={td}>{r.poNumber} · {r.lineNo}</td><td className={cn(td, "text-right")}>{r.qtyReceived}</td><td className={td}>{formatDate(r.receivedOn)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </TabsContent>

          <TabsContent value="ledger" className="mt-3">
            <div className="overflow-x-auto rounded-xl border bg-card">
              <table className="w-full text-[13px]">
                <thead><tr className="border-b"><th className={th}>Invoice</th><th className={th}>Vendor</th><th className={th}>PO</th><th className={cn(th, "text-right")}>Total</th><th className={th}>Status</th><th className={th}>Payment due</th></tr></thead>
                <tbody className="tabular">
                  {[...data.ledger].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((i) => (
                    <tr key={i.id} className="border-b last:border-0">
                      <td className={td}><span className="font-mono">{i.invoiceNumber}</span><div className="text-[11px] text-muted-foreground">{formatDate(i.invoiceDate)}{i.servicePeriod ? ` · ${i.servicePeriod}` : ""}</div></td>
                      <td className={td}>{vendorName(i.vendorId)}</td>
                      <td className={cn(td, "font-mono text-xs")}>{i.poNumber ?? "—"}</td>
                      <td className={cn(td, "text-right")}>{formatINR(i.total)}</td>
                      <td className={td}>
                        <span className={cn("font-medium", i.status === "approved" ? "text-good-text" : i.status === "rejected" ? "text-bad-text" : "text-warn-text")}>
                          {i.status === "approved" ? "Approved" : i.status === "rejected" ? "Rejected" : "In review"}
                        </span>
                      </td>
                      <td className={td}>{i.paymentDueOn ? formatDate(i.paymentDueOn) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </TabsContent>
        </Tabs>
      )}

    </div>
  );
}
