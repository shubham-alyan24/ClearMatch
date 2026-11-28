"use client";

import type { Extracted } from "@/lib/extraction/types";
import type { CheckView } from "@/lib/client/types";
import { OutcomeIcon } from "@/components/status";
import { cn } from "@/lib/utils";
import { formatINR } from "@/lib/util/money";
import { formatDate } from "@/lib/util/dates";

type Detail = Record<string, unknown>;

export function ChecksList({ checks }: { checks: CheckView[] }) {
  if (!checks?.length) return null;
  const order = { reject: 0, review: 1, info: 2, pass: 3 } as const;
  const sorted = [...checks].sort((a, b) => order[a.outcome] - order[b.outcome]);
  return (
    <ul className="space-y-1.5">
      {sorted.map((c, i) => (
        <li
          key={`${c.code}-${i}`}
          className={cn(
            "flex gap-2 rounded-md px-2.5 py-1.5 text-[13px] leading-snug",
            c.outcome === "reject" && "bg-bad-wash",
            c.outcome === "review" && "bg-warn-wash",
          )}
        >
          <OutcomeIcon outcome={c.outcome} />
          <span>
            <span className="font-medium">{c.label}</span>
            <span className="text-muted-foreground"> — </span>
            <span className={cn(c.outcome === "pass" || c.outcome === "info" ? "text-muted-foreground" : "text-foreground")}>{c.message}</span>
            <span className="ml-1.5 font-mono text-[10px] text-muted-foreground/70">{c.code}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function KV({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-[13px]">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="min-w-0 font-medium break-words">{v ?? <span className="text-muted-foreground">—</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

const nf = (n: unknown) => (typeof n === "number" ? n.toLocaleString("en-IN") : "—");
const inr = (n: unknown) => (typeof n === "number" ? formatINR(n) : "—");

function ExtractedFields({ ex }: { ex: Extracted }) {
  const tax = [ex.cgst ? `CGST ${inr(ex.cgst)}` : null, ex.sgst ? `SGST ${inr(ex.sgst)}` : null, ex.igst ? `IGST ${inr(ex.igst)}` : null].filter(Boolean).join(" + ");
  return (
    <div className="space-y-3">
      <KV
        rows={[
          ["Supplier", ex.vendor_name],
          ["Supplier GSTIN", ex.vendor_gstin && <span className="font-mono">{ex.vendor_gstin}</span>],
          ["Billed to", ex.buyer_name ? `${ex.buyer_name}${ex.buyer_gstin ? ` (${ex.buyer_gstin})` : ""}` : null],
          ["Invoice no.", ex.invoice_number && <span className="font-mono">{ex.invoice_number}</span>],
          ["Invoice date", ex.invoice_date ? formatDate(ex.invoice_date) : null],
          ["PO reference", ex.po_reference ?? <span className="text-warn-text">not printed</span>],
          ["Service period", ex.service_period],
          ["Taxable value", inr(ex.subtotal)],
          ["GST", tax || "—"],
          ["Round-off", ex.round_off ? inr(ex.round_off) : null],
          ["Total", <span key="t" className="text-base">{inr(ex.total)}</span>],
          ["Pay to", ex.bank_account_number ? `${ex.bank_name ?? ""} · A/c ${ex.bank_account_number} · ${ex.bank_ifsc ?? ""}` : null],
          ["Notes on invoice", ex.notes],
        ]}
      />
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full text-[12.5px]">
          <thead className="bg-muted/60 text-left text-[11px] text-muted-foreground uppercase">
            <tr>
              <th className="px-2 py-1.5">#</th>
              <th className="px-2 py-1.5">Description</th>
              <th className="px-2 py-1.5">HSN/SAC</th>
              <th className="px-2 py-1.5 text-right">Qty</th>
              <th className="px-2 py-1.5 text-right">Rate</th>
              <th className="px-2 py-1.5 text-right">GST</th>
              <th className="px-2 py-1.5 text-right">Amount</th>
            </tr>
          </thead>
          <tbody className="tabular">
            {ex.line_items.map((l, i) => (
              <tr key={i} className="border-t">
                <td className="px-2 py-1.5 text-muted-foreground">{i + 1}</td>
                <td className="px-2 py-1.5">{l.description}</td>
                <td className="px-2 py-1.5 font-mono">{l.hsn_sac ?? "—"}</td>
                <td className="px-2 py-1.5 text-right">{nf(l.quantity)} {l.unit}</td>
                <td className="px-2 py-1.5 text-right">{inr(l.unit_price)}</td>
                <td className="px-2 py-1.5 text-right">{l.tax_rate ?? "—"}%</td>
                <td className="px-2 py-1.5 text-right">{inr(l.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

interface LineRow {
  invoiceLine: number;
  description: string;
  qty: number | null;
  unitPrice: number | null;
  poLineNo: number | null;
  poDescription: string | null;
  poQty: number | null;
  poUnitPrice: number | null;
  billedBefore: number;
  pendingBefore?: number;
  remainingBefore: number | null;
  received: number | null;
  variancePct: number | null;
  status: string;
}

const LINE_STATUS: Record<string, { label: string; cls: string }> = {
  ok: { label: "OK", cls: "text-good-text" },
  price: { label: "Price above PO", cls: "text-warn-text" },
  over: { label: "Over-billed", cls: "text-warn-text" },
  not_received: { label: "Not received", cls: "text-warn-text" },
  tax: { label: "GST rate differs", cls: "text-warn-text" },
  unmatched: { label: "Not on PO", cls: "text-warn-text" },
};

function PoDetail({ d }: { d: Detail }) {
  const po = d.po as { poNumber: string; title: string; kind: string; requester: string; poDate: string; remainingValue: number } | null;
  const candidates = (d.candidates as { poNumber: string; title: string; score: number; amountFit: number; descriptionFit: number; dateFit: number; remainingValue: number }[]) ?? [];
  const lines = (d.lines as LineRow[]) ?? [];
  const previous = (d.previousInvoices as { invoiceNumber: string; date: string | null; qty: number }[]) ?? [];
  return (
    <div className="space-y-3">
      {po && (
        <KV
          rows={[
            ["Purchase order", <span key="p"><span className="font-mono">{po.poNumber}</span> — {po.title}</span>],
            ["How matched", d.source === "cited" ? "Cited on the invoice" : d.source === "confirmed" ? "Confirmed by a reviewer" : "Inferred (needs confirmation)"],
            ["Type", po.kind === "goods" ? "Goods — 3-way match (PO · receipt · invoice)" : "Services — 2-way match (PO · invoice)"],
            ["Requester", po.requester],
            ["Left on PO before this invoice", inr(po.remainingValue)],
          ]}
        />
      )}
      {candidates.length > 0 && (
        <div>
          <div className="mb-1 text-xs font-medium text-muted-foreground">Open POs for this vendor, scored (50% amount fit · 35% wording · 15% timing)</div>
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-[12.5px]">
              <thead className="bg-muted/60 text-left text-[11px] text-muted-foreground uppercase">
                <tr><th className="px-2 py-1.5">PO</th><th className="px-2 py-1.5">Title</th><th className="px-2 py-1.5 text-right">Left on PO</th><th className="px-2 py-1.5 text-right">Amount</th><th className="px-2 py-1.5 text-right">Wording</th><th className="px-2 py-1.5 text-right">Timing</th><th className="px-2 py-1.5 text-right">Score</th></tr>
              </thead>
              <tbody className="tabular">
                {candidates.map((c, i) => (
                  <tr key={c.poNumber} className={cn("border-t", i === 0 && "bg-primary/5 font-medium")}>
                    <td className="px-2 py-1.5 font-mono">{c.poNumber}</td>
                    <td className="px-2 py-1.5">{c.title}</td>
                    <td className="px-2 py-1.5 text-right">{inr(c.remainingValue)}</td>
                    <td className="px-2 py-1.5 text-right">{c.amountFit.toFixed(2)}</td>
                    <td className="px-2 py-1.5 text-right">{c.descriptionFit.toFixed(2)}</td>
                    <td className="px-2 py-1.5 text-right">{c.dateFit.toFixed(2)}</td>
                    <td className="px-2 py-1.5 text-right">{c.score.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {lines.length > 0 && (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-[12.5px]">
            <thead className="bg-muted/60 text-left text-[11px] text-muted-foreground uppercase">
              <tr>
                <th className="px-2 py-1.5">Invoice line → PO line</th>
                <th className="px-2 py-1.5 text-right">Billed now</th>
                <th className="px-2 py-1.5 text-right">Ordered</th>
                <th className="px-2 py-1.5 text-right">Billed before</th>
                <th className="px-2 py-1.5 text-right">Left</th>
                {d.goods ? <th className="px-2 py-1.5 text-right">Received</th> : null}
                <th className="px-2 py-1.5 text-right">Rate vs PO</th>
                <th className="px-2 py-1.5">Result</th>
              </tr>
            </thead>
            <tbody className="tabular">
              {lines.map((l) => (
                <tr key={l.invoiceLine} className="border-t align-top">
                  <td className="px-2 py-1.5">
                    <div>{l.invoiceLine}. {l.description}</div>
                    {l.poLineNo !== null && <div className="text-[11px] text-muted-foreground">→ PO line {l.poLineNo}: {l.poDescription}</div>}
                  </td>
                  <td className="px-2 py-1.5 text-right font-medium">{nf(l.qty)}</td>
                  <td className="px-2 py-1.5 text-right">{nf(l.poQty)}</td>
                  <td className="px-2 py-1.5 text-right">
                    {nf(l.billedBefore)}
                    {l.pendingBefore ? <div className="text-[11px] text-warn-text">+{nf(l.pendingBefore)} in review</div> : null}
                  </td>
                  <td className={cn("px-2 py-1.5 text-right", l.status === "over" && "font-semibold text-warn-text")}>{nf(l.remainingBefore)}</td>
                  {d.goods ? <td className="px-2 py-1.5 text-right">{nf(l.received)}</td> : null}
                  <td className="px-2 py-1.5 text-right">
                    {inr(l.unitPrice)}
                    <div className="text-[11px] text-muted-foreground">PO {inr(l.poUnitPrice)}{l.variancePct ? ` (${l.variancePct > 0 ? "+" : ""}${l.variancePct.toFixed(1)}%)` : ""}</div>
                  </td>
                  <td className={cn("px-2 py-1.5 font-medium whitespace-nowrap", LINE_STATUS[l.status]?.cls)}>{LINE_STATUS[l.status]?.label ?? l.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {previous.length > 0 && (
        <div className="text-[12.5px] text-muted-foreground">
          Earlier approved invoices on this PO: {previous.map((p) => `${p.invoiceNumber} (${formatDate(p.date)}, qty ${p.qty})`).join(" · ")}
        </div>
      )}
    </div>
  );
}

export function StageDetail({ stage, detail }: { stage: string; detail: Detail | null }) {
  const d = detail ?? {};
  const checks = (d.checks as CheckView[]) ?? [];
  switch (stage) {
    case "receive":
      return (
        <div className="space-y-3">
          <KV
            rows={[
              ["Route", d.kind === "digital" ? "Digital PDF → read the text layer" : d.kind === "scanned" ? "Scanned PDF → read the page image (vision)" : "Image → vision model"],
              ["Pages", nf(d.pages)],
              ["Visible text", `${nf(d.visibleChars)} characters`],
              ["Hidden / tiny text", d.hiddenTextFound ? <span className="text-warn-text">{String(d.hiddenTextFound)} fragment(s) — excluded from what the AI reads</span> : "none"],
              ["Size", `${nf(d.sizeKb)} KB`],
              ["SHA-256 fingerprint", <span key="h" className="font-mono text-xs">{String(d.sha256 ?? "").slice(0, 24)}…</span>],
            ]}
          />
          {typeof d.textPreview === "string" && d.textPreview && (
            <details className="rounded-md border bg-muted/30">
              <summary className="cursor-pointer px-3 py-1.5 text-xs text-muted-foreground">Text layer exactly as the AI receives it</summary>
              <pre className="max-h-64 overflow-auto px-3 pb-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap">{d.textPreview}</pre>
            </details>
          )}
          <ChecksList checks={checks} />
        </div>
      );
    case "read": {
      const ex = d.extracted as Extracted | undefined;
      const attempts = (d.attempts as { model: string; ok: boolean; ms: number; error?: string }[]) ?? [];
      return (
        <div className="space-y-3">
          {ex ? (
            <>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <span>Model: <b className="text-foreground">{String(d.model)}</b></span>
                <span>Method: {d.method === "vision" ? "vision (page image)" : "text layer"}</span>
                {!d.cached && <span>{((Number(d.ms) || 0) / 1000).toFixed(1)}s · {nf(d.tokens)} tokens</span>}
                {Boolean(d.cached) && <span className="text-warn-text">cached reading</span>}
                <span>Output: strict JSON schema, temperature 0 — the model transcribes, it never decides</span>
              </div>
              <ExtractedFields ex={ex} />
            </>
          ) : (
            <div className="text-sm text-bad-text">{String(d.error ?? "No reading")}</div>
          )}
          {attempts.length > 1 && (
            <div className="text-xs text-muted-foreground">
              Attempts: {attempts.map((a) => `${a.model} ${a.ok ? "✓" : `✗ (${a.error})`}`).join(" → ")}
            </div>
          )}
          <ChecksList checks={checks} />
        </div>
      );
    }
    case "vendor": {
      const v = d.vendor as { id: string; name: string; gstin: string; status: string; terms: number; state: string } | null;
      const cands = (d.candidates as { id: string; name: string; score: number }[]) ?? [];
      return (
        <div className="space-y-3">
          {v ? (
            <KV rows={[["Vendor master", `${v.name} (${v.id})`], ["GSTIN on file", <span key="g" className="font-mono">{v.gstin}</span>], ["State", v.state], ["Status", v.status], ["Payment terms", `${v.terms} days`], ["Matched on", d.method === "gstin" ? "GSTIN (exact)" : `name similarity ${Number(d.score).toFixed(2)}`]]} />
          ) : (
            <div className="text-[13px] text-muted-foreground">Closest names in the vendor master: {cands.map((c) => `${c.name} (${c.score.toFixed(2)})`).join(", ")}</div>
          )}
          <ChecksList checks={checks} />
        </div>
      );
    }
    case "validate": {
      const ti = d.taxInclusive as { reason: string; lines: { line: number; taxRate: number; printedRate: number | null; rateExTax: number | null; printedAmount: number | null; amountExTax: number | null }[] } | null;
      return (
        <div className="space-y-3">
          {ti && (
            <div className="rounded-md border">
              <div className="border-b bg-muted/50 px-3 py-1.5 text-xs font-medium">GST-inclusive prices converted to taxable values before any comparison</div>
              <table className="w-full text-[12.5px] tabular">
                <thead className="text-left text-[11px] text-muted-foreground uppercase">
                  <tr><th className="px-3 py-1.5">Line</th><th className="px-3 py-1.5 text-right">Printed rate (incl. GST)</th><th className="px-3 py-1.5 text-right">GST</th><th className="px-3 py-1.5 text-right">Rate before GST</th><th className="px-3 py-1.5 text-right">Amount before GST</th></tr>
                </thead>
                <tbody>
                  {ti.lines.map((l) => (
                    <tr key={l.line} className="border-t">
                      <td className="px-3 py-1.5">{l.line}</td>
                      <td className="px-3 py-1.5 text-right">{inr(l.printedRate)}</td>
                      <td className="px-3 py-1.5 text-right">{l.taxRate}%</td>
                      <td className="px-3 py-1.5 text-right font-medium">{inr(l.rateExTax)}</td>
                      <td className="px-3 py-1.5 text-right">{inr(l.amountExTax)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <ChecksList checks={checks} />
        </div>
      );
    }
    case "po_match":
      return (
        <div className="space-y-3">
          <PoDetail d={d} />
          <ChecksList checks={checks} />
        </div>
      );
    case "decide": {
      const counts = d.counts as { pass: number; info: number; review: number; reject: number } | undefined;
      return (
        <div className="space-y-2 text-[13px]">
          <div className="rounded-md bg-muted/50 px-3 py-2 font-mono text-[12px]">{String(d.rule ?? "")}</div>
          {counts && (
            <div className="text-muted-foreground">
              {counts.pass} passed · {counts.info} notes · {counts.review} need review · {counts.reject} blocking
            </div>
          )}
        </div>
      );
    }
    case "act": {
      const actions = (d.actions as string[]) ?? [];
      return (
        <ul className="list-disc space-y-1 pl-5 text-[13px]">
          {actions.map((a, i) => (
            <li key={i}>{a}</li>
          ))}
        </ul>
      );
    }
    default:
      return <ChecksList checks={checks} />;
  }
}
