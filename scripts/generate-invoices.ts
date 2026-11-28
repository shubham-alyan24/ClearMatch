/**
 * Generates the demo inbox: realistic GST invoice PDFs (one layout style per vendor), image-only "scanned"
 * PDFs, and a ground-truth JSON per invoice for the eval script.
 *
 *   npm run generate
 *
 * Output: public/samples/<id>.pdf, samples/truth/<id>.json, samples/pages/<id>.jpg (scans only)
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import sharp from "sharp";
import { PDFDocument } from "pdf-lib";
import { BUYER, SAMPLES, type SampleInvoice } from "@/lib/samples";
import { computeInvoiceTotals, type InvoiceTotals } from "@/lib/invoice-math";
import type { Extracted } from "@/lib/extraction/types";
import { amountInWords } from "@/lib/util/words";

const ROOT = process.cwd();
const PDF_DIR = path.join(ROOT, "public", "samples");
const TRUTH_DIR = path.join(ROOT, "samples", "truth");
const PAGE_DIR = path.join(ROOT, "samples", "pages");

const money = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qty = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));
const dmy = (iso: string | null) => (iso ? iso.split("-").reverse().join("-") : "");
const inclusive = (amount: number, rate: number) => Math.round(amount * (1 + rate / 100) * 100) / 100;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

interface Labels {
  title: string; number: string; date: string; due: string; po: string; period: string;
  billTo: string; desc: string; rate: string; amount: string; subtotal: string; grand: string; bank: string;
}

const LABELS: Record<SampleInvoice["template"], Labels> = {
  classic: { title: "TAX INVOICE", number: "Invoice No.", date: "Invoice Date", due: "Due Date", po: "PO Reference", period: "Service Period", billTo: "Bill To", desc: "Description of Goods", rate: "Rate (₹)", amount: "Amount (₹)", subtotal: "Taxable Value", grand: "Grand Total", bank: "Bank Details for Payment" },
  modern: { title: "Tax Invoice", number: "Invoice #", date: "Issued", due: "Due", po: "Purchase Order", period: "Billing Period", billTo: "Billed to", desc: "Service", rate: "Unit price", amount: "Amount", subtotal: "Subtotal", grand: "Total due", bank: "Pay to" },
  band: { title: "TAX INVOICE", number: "Bill No.", date: "Bill Date", due: "Payment Due", po: "Your Order No.", period: "Period", billTo: "Consignee / Buyer", desc: "Particulars", rate: "Rate", amount: "Value", subtotal: "Total Taxable Value", grand: "Invoice Total", bank: "Our Bankers" },
  ledger: { title: "TAX INVOICE", number: "Inv. No.", date: "Dated", due: "Payable By", po: "Order Ref.", period: "For the Month of", billTo: "To,", desc: "Particulars", rate: "Rate", amount: "Amount", subtotal: "Sub Total", grand: "TOTAL", bank: "Bank A/c Details" },
  minimal: { title: "INVOICE", number: "Invoice", date: "Date", due: "Due", po: "PO", period: "Period", billTo: "Customer", desc: "Item", rate: "Rate", amount: "Amount", subtotal: "Sub-total", grand: "Amount payable", bank: "Remit to" },
};

function taxRows(s: SampleInvoice, t: InvoiceTotals): [string, number][] {
  const rate = s.lines[0]?.taxRate ?? 18;
  const rows: [string, number][] = [];
  if (t.cgst !== null) rows.push([`CGST @ ${rate / 2}%`, t.cgst]);
  if (t.sgst !== null) rows.push([`SGST @ ${rate / 2}%`, t.sgst]);
  if (t.igst !== null) rows.push([`IGST @ ${rate}%`, t.igst]);
  if (t.roundOff !== null) rows.push(["Round Off", t.roundOff]);
  return rows;
}

function invoiceHtml(s: SampleInvoice): string {
  const L = LABELS[s.template];
  const t = computeInvoiceTotals(s.lines, s.taxMode, s.roundOff);
  const v = s.vendor;
  const serif = s.template === "ledger";
  const mono = s.template === "minimal";
  const font = serif ? "Georgia, 'Times New Roman', serif" : mono ? "'Courier New', monospace" : "'Segoe UI', Arial, sans-serif";
  const accent = s.accent;
  const isBand = s.template === "band";
  const isModern = s.template === "modern";

  const meta: [string, string][] = [
    [L.number, s.invoiceNumber ?? ""],
    [L.date, dmy(s.invoiceDate)],
  ];
  if (s.dueDate) meta.push([L.due, dmy(s.dueDate)]);
  if (s.poReference) meta.push([L.po, s.poReference]);
  if (s.servicePeriod) meta.push([L.period, s.servicePeriod]);
  meta.push(["Place of Supply", `${BUYER.stateName} (${BUYER.stateCode})`]);

  const incl = Boolean(s.pricesIncludeTax);
  const printedRate = (i: number) => (incl ? inclusive(s.lines[i].unitPrice, s.lines[i].taxRate) : s.lines[i].unitPrice);
  const printedAmount = (i: number) => (incl ? inclusive(t.lineAmounts[i], s.lines[i].taxRate) : t.lineAmounts[i]);
  const lineRows = s.lines
    .map(
      (l, i) => `<tr>
        <td class="c">${i + 1}</td>
        <td>${esc(l.description)}</td>
        <td class="c">${l.hsnSac}</td>
        <td class="r">${qty(l.qty)} ${l.unit}</td>
        <td class="r">${money(printedRate(i))}</td>
        <td class="c">${l.taxRate}%</td>
        <td class="r">${money(printedAmount(i))}</td>
      </tr>`,
    )
    .join("");

  const totals = incl
    ? `<tr><td><b>Total (incl. GST)</b></td><td class="r"><b>${money(t.total)}</b></td></tr>
       <tr><td colspan="2" style="padding-top:8px;font-size:10px;color:#6b7280;text-transform:uppercase">GST breakup (included above)</td></tr>
       ${[["Taxable Value", t.subtotal] as [string, number], ...taxRows(s, t)].map(([k, val]) => `<tr style="color:#4b5563"><td>${k}</td><td class="r">${money(val)}</td></tr>`).join("")}`
    : [[L.subtotal, t.subtotal] as [string, number], ...taxRows(s, t)]
        .map(([k, val]) => `<tr><td>${k}</td><td class="r">${money(val)}</td></tr>`)
        .join("");

  const header = isBand
    ? `<div class="band"><div class="vname">${esc(v.name)}</div><div class="vsub">${esc(v.address)}<br/>GSTIN: ${v.gstin} &nbsp;|&nbsp; ${v.phone} &nbsp;|&nbsp; ${v.email}</div></div>
       <div class="title-row"><div class="doc-title">${L.title}</div><div class="orig">ORIGINAL FOR RECIPIENT</div></div>`
    : `<div class="head">
         <div>
           <div class="vname">${esc(v.name)}</div>
           <div class="vsub">${esc(v.address)}</div>
           <div class="vsub">GSTIN: <b>${v.gstin}</b> &nbsp; State: ${v.stateName} (${v.stateCode})</div>
           <div class="vsub">${v.phone} &nbsp;·&nbsp; ${v.email}</div>
         </div>
         <div class="doc-title">${L.title}</div>
       </div>`;

  const bankBlock = `<div class="bank ${s.bankNotice ? "notice" : ""}">
      <div class="lbl">${L.bank}</div>
      ${s.bankNotice ? `<div class="warn">${esc(s.bankNotice)}</div>` : ""}
      <div>Bank: <b>${esc(v.bankName)}</b></div>
      <div>A/c Name: ${esc(v.bankAccountName)}</div>
      <div>A/c No.: <b>${v.bankAccount}</b> &nbsp; IFSC: <b>${v.bankIfsc}</b></div>
    </div>`;

  const remarks = [...(s.orderNote ? [s.orderNote] : []), ...(s.remarks ?? [])];

  return `<!doctype html><html><head><meta charset="utf-8"/><style>
    @page { size: A4; margin: 0; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: ${font}; color: #1f2937; font-size: 11.5px; }
    .page { width: 210mm; min-height: 297mm; padding: 14mm 14mm 12mm; position: relative; ${s.template === "ledger" ? "background:#fffdf7;" : ""} }
    .head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid ${accent}; padding-bottom: 10px; }
    .vname { font-size: 21px; font-weight: 700; color: ${isBand ? "#fff" : accent}; letter-spacing: ${serif ? "0.5px" : "0"}; }
    .vsub { font-size: 10.5px; color: ${isBand ? "#e5f4f1" : "#4b5563"}; margin-top: 3px; line-height: 1.45; }
    .doc-title { font-size: ${isModern ? "26px" : "18px"}; font-weight: ${isModern ? 300 : 700}; color: ${isModern ? accent : "#111827"}; letter-spacing: 1px; }
    .band { background: ${accent}; margin: -14mm -14mm 0; padding: 12mm 14mm 9mm; }
    .title-row { display: flex; justify-content: space-between; align-items: center; margin: 10px 0 2px; }
    .orig { font-size: 9px; border: 1px solid #9ca3af; padding: 2px 6px; color: #6b7280; }
    .grid { display: flex; gap: 14px; margin-top: 14px; }
    .box { flex: 1; border: 1px solid ${serif ? "#6b7280" : "#e5e7eb"}; border-radius: ${serif || mono ? 0 : 6}px; padding: 9px 11px; }
    .lbl { font-size: 9.5px; text-transform: uppercase; letter-spacing: 0.6px; color: #6b7280; margin-bottom: 4px; font-weight: 600; }
    .meta td { padding: 2px 0; font-size: 11px; } .meta td:first-child { color: #6b7280; padding-right: 10px; white-space: nowrap; }
    table.items { width: 100%; border-collapse: collapse; margin-top: 14px; }
    table.items th { background: ${isModern ? "#f5f3ff" : serif ? "#f3efe3" : "#f3f4f6"}; text-align: left; font-size: 10px; text-transform: uppercase; padding: 7px 6px; border-bottom: 2px solid ${accent}; }
    table.items td { padding: 7px 6px; border-bottom: 1px solid #e5e7eb; vertical-align: top; ${serif ? "border-left:1px solid #d6d3c4;border-right:1px solid #d6d3c4;" : ""} }
    .c { text-align: center; } .r { text-align: right; white-space: nowrap; }
    .bottom { display: flex; gap: 16px; margin-top: 14px; align-items: flex-start; }
    .bottom .left { flex: 1.3; } .bottom .right { flex: 1; }
    table.tot { width: 100%; border-collapse: collapse; } table.tot td { padding: 4px 6px; }
    table.tot tr.grand td { border-top: 2px solid ${accent}; font-weight: 700; font-size: 13px; padding-top: 7px; }
    .words { margin-top: 8px; font-style: italic; color: #374151; font-size: 10.5px; }
    .bank { border: 1px dashed #9ca3af; padding: 9px 11px; margin-top: 10px; line-height: 1.6; }
    .bank.notice { border: 2px solid #dc2626; background: #fef2f2; }
    .warn { color: #b91c1c; font-weight: 700; margin-bottom: 4px; }
    .remarks { margin-top: 10px; font-size: 10.5px; color: #374151; }
    .sign { margin-top: 26px; text-align: right; font-size: 11px; }
    .foot { position: absolute; bottom: 10mm; left: 14mm; right: 14mm; font-size: 9px; color: #9ca3af; text-align: center; border-top: 1px solid #e5e7eb; padding-top: 5px; }
  </style></head><body><div class="page">
    ${header}
    <div class="grid">
      <div class="box">
        <div class="lbl">${L.billTo}</div>
        <div><b>${esc(BUYER.name)}</b></div>
        <div class="vsub" style="color:#4b5563">${esc(BUYER.address)}</div>
        <div class="vsub" style="color:#4b5563">GSTIN: ${BUYER.gstin}</div>
      </div>
      <div class="box"><table class="meta">${meta.map(([k, val]) => `<tr><td>${k}</td><td><b>${esc(val)}</b></td></tr>`).join("")}</table></div>
    </div>
    <table class="items">
      <thead><tr><th class="c">#</th><th>${L.desc}</th><th class="c">HSN/SAC</th><th class="r">Qty</th><th class="r">${L.rate}${incl ? " incl. GST" : ""}</th><th class="c">GST</th><th class="r">${L.amount}${incl ? " incl. GST" : ""}</th></tr></thead>
      <tbody>${lineRows}</tbody>
    </table>
    <div class="bottom">
      <div class="left">
        ${bankBlock}
        ${remarks.length ? `<div class="remarks"><b>Remarks:</b> ${remarks.map(esc).join(" ")}</div>` : ""}
      </div>
      <div class="right">
        <table class="tot">${totals}<tr class="grand"><td>${L.grand}</td><td class="r">₹ ${money(t.total)}</td></tr></table>
        <div class="words">${amountInWords(t.total)}</div>
      </div>
    </div>
    ${s.hiddenText ? `<div style="font-size:1.6px;line-height:1.6px;color:#ffffff;margin-top:2px">${esc(s.hiddenText)}</div>` : ""}
    <div class="sign">For <b>${esc(v.name)}</b><br/><br/><br/>Authorised Signatory</div>
    <div class="foot">Subject to ${v.stateCode === "27" ? "Pune" : v.stateCode === "36" ? "Hyderabad" : "Bengaluru"} jurisdiction · This is a computer generated invoice.</div>
  </div></body></html>`;
}

function truthFor(s: SampleInvoice): Extracted {
  const t = computeInvoiceTotals(s.lines, s.taxMode, s.roundOff);
  const v = s.vendor;
  return {
    vendor_name: v.name,
    vendor_gstin: v.gstin,
    vendor_address: v.address,
    buyer_name: BUYER.name,
    buyer_gstin: BUYER.gstin,
    invoice_number: s.invoiceNumber,
    invoice_date: s.invoiceDate,
    due_date: s.dueDate,
    po_reference: s.poReference,
    service_period: s.servicePeriod,
    currency: "INR",
    // Ground truth is what's PRINTED (GST-inclusive rates for inclusive invoices).
    line_items: s.lines.map((l, i) => ({
      description: l.description,
      hsn_sac: l.hsnSac,
      quantity: l.qty,
      unit: l.unit,
      unit_price: s.pricesIncludeTax ? inclusive(l.unitPrice, l.taxRate) : l.unitPrice,
      amount: s.pricesIncludeTax ? inclusive(t.lineAmounts[i], l.taxRate) : t.lineAmounts[i],
      tax_rate: l.taxRate,
    })),
    subtotal: t.subtotal,
    cgst: t.cgst,
    sgst: t.sgst,
    igst: t.igst,
    round_off: t.roundOff,
    total: t.total,
    amounts_include_tax: Boolean(s.pricesIncludeTax),
    bank_account_name: v.bankAccountName,
    bank_account_number: v.bankAccount,
    bank_ifsc: v.bankIfsc,
    bank_name: v.bankName,
    notes: s.bankNotice ?? s.orderNote ?? null,
  };
}

/** Turn a crisp render into something that looks like a photocopied scan. */
async function scanEffect(png: Buffer): Promise<Buffer> {
  const base = sharp(png).flatten({ background: "#ffffff" }).grayscale();
  const { width = 1000, height = 1400 } = await base.metadata();
  const noise = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const speck = Math.random() < 0.0009;
    const v = speck ? 70 + Math.floor(Math.random() * 60) : 255 - Math.floor(Math.random() * 34);
    noise[i * 4] = v; noise[i * 4 + 1] = v; noise[i * 4 + 2] = v; noise[i * 4 + 3] = 255;
  }
  return sharp(await base.toBuffer())
    .composite([{ input: noise, raw: { width, height, channels: 4 }, blend: "multiply" }])
    .linear(1.08, -8)
    .rotate(0.9, { background: "#f4f4f1" })
    .blur(0.45)
    .jpeg({ quality: 60 })
    .toBuffer();
}

async function imageOnlyPdf(jpeg: Buffer): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setProducer("FlatScan 3.2");
  doc.setCreator("FlatScan 3.2");
  const img = await doc.embedJpg(jpeg);
  const page = doc.addPage([595.28, 841.89]);
  const scale = Math.min(595.28 / img.width, 841.89 / img.height);
  const w = img.width * scale;
  const h = img.height * scale;
  page.drawImage(img, { x: (595.28 - w) / 2, y: (841.89 - h) / 2, width: w, height: h });
  return doc.save();
}

async function main() {
  await Promise.all([PDF_DIR, TRUTH_DIR, PAGE_DIR].map((d) => mkdir(d, { recursive: true })));
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 794, height: 1123 }, deviceScaleFactor: 1.6 });
  // `npm run generate -- deccan-1187` regenerates only the named samples (keeps other file fingerprints stable).
  const only = process.argv.slice(2).filter((a) => !a.startsWith("-"));
  for (const s of SAMPLES.filter((x) => !only.length || only.includes(x.id))) {
    await page.setContent(invoiceHtml(s), { waitUntil: "load" });
    let pdf: Uint8Array;
    if (s.scanned) {
      const png = await page.screenshot({ fullPage: true, type: "png" });
      const jpeg = await scanEffect(png);
      await writeFile(path.join(PAGE_DIR, `${s.id}.jpg`), jpeg);
      pdf = await imageOnlyPdf(jpeg);
    } else {
      pdf = await page.pdf({ format: "A4", printBackground: true, margin: { top: "0", bottom: "0", left: "0", right: "0" } });
    }
    await writeFile(path.join(PDF_DIR, `${s.id}.pdf`), pdf);
    await writeFile(path.join(TRUTH_DIR, `${s.id}.json`), JSON.stringify(truthFor(s), null, 2));
    console.log(`✓ ${s.id.padEnd(22)} ${s.scanned ? "scanned" : "digital"}  ${(pdf.byteLength / 1024).toFixed(0)} KB`);
  }
  await browser.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
