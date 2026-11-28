import "server-only";
import { extractImages, extractTextItems, getDocumentProxy, inspectPages, type StructuredTextItem } from "unpdf";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream } from "pdf-lib";

export const MAX_PAGES_READ = 2;

export interface PdfInspection {
  pages: number;
  kind: "digital" | "scanned";
  visibleChars: number;
  imageCoverage: number;
  /** Text layer rebuilt line-by-line (first pages only), as the AI reads it. */
  text: string;
  /** Text drawn tiny or invisibly — a classic place to hide instructions aimed at automated readers. */
  hiddenText: string[];
}

/** Rebuild reading order from positioned text items: group by baseline, sort left→right, keep column gaps. */
function rebuildLines(items: StructuredTextItem[]): string {
  const visible = items.filter((i) => i.str.trim().length && i.fontSize >= 3);
  const rows: { y: number; size: number; items: StructuredTextItem[] }[] = [];
  for (const item of visible.sort((a, b) => b.y - a.y || a.x - b.x)) {
    const row = rows.find((r) => Math.abs(r.y - item.y) <= Math.max(2, r.size * 0.45));
    if (row) row.items.push(item);
    else rows.push({ y: item.y, size: item.fontSize, items: [item] });
  }
  return rows
    .sort((a, b) => b.y - a.y)
    .map((row) => {
      const sorted = row.items.sort((a, b) => a.x - b.x);
      let line = "";
      let end = -Infinity;
      for (const it of sorted) {
        const gap = it.x - end;
        if (line) line += gap > it.fontSize * 1.2 ? "   " : gap > it.fontSize * 0.15 ? " " : "";
        line += it.str;
        end = it.x + it.width;
      }
      return line.trim();
    })
    .filter(Boolean)
    .join("\n");
}

export async function inspectPdf(bytes: Uint8Array): Promise<PdfInspection> {
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const { totalPages, pages } = await inspectPages(pdf);
  const firstPages = pages.slice(0, MAX_PAGES_READ);
  const visibleChars = firstPages.reduce((sum, p) => sum + Math.max(0, p.textLength - p.invisibleTextLength), 0);
  const imageCoverage = firstPages.length ? Math.max(...firstPages.map((p) => p.imageCoverage)) : 0;
  const scanned = firstPages.every((p) => p.textLength - p.invisibleTextLength < 40);

  const { items } = await extractTextItems(pdf);
  const readPages = items.slice(0, MAX_PAGES_READ);
  const text = readPages.map(rebuildLines).join("\n\n--- page break ---\n\n");
  const hiddenText = readPages
    .flat()
    .filter((i) => i.str.trim().length > 3 && i.fontSize < 3)
    .map((i) => i.str.trim());
  const invisible = firstPages.reduce((sum, p) => sum + p.invisibleTextLength, 0);
  if (invisible > 0 && !scanned) hiddenText.push(`(${invisible} characters of invisible text layer)`);

  return { pages: totalPages, kind: scanned ? "scanned" : "digital", visibleChars, imageCoverage, text, hiddenText };
}

function isDct(filter: unknown): boolean {
  if (filter === PDFName.of("DCTDecode")) return true;
  return filter instanceof PDFArray && filter.size() === 1 && filter.lookup(0) === PDFName.of("DCTDecode");
}

/**
 * Page images for the vision model. Scanners almost always embed one JPEG per page, so we hand the
 * original JPEG bytes over untouched; otherwise we fall back to PDF.js image extraction (PNG).
 */
export async function extractPageImages(bytes: Uint8Array, maxPages = MAX_PAGES_READ): Promise<{ data: Uint8Array; mime: string }[]> {
  const out: { data: Uint8Array; mime: string }[] = [];
  try {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    for (const page of doc.getPages().slice(0, maxPages)) {
      const xobjects = page.node.Resources()?.lookupMaybe(PDFName.of("XObject"), PDFDict);
      if (!xobjects) continue;
      let best: { data: Uint8Array; area: number } | null = null;
      for (const [, ref] of xobjects.entries()) {
        const obj = doc.context.lookup(ref);
        if (!(obj instanceof PDFRawStream)) continue;
        if (obj.dict.lookup(PDFName.of("Subtype")) !== PDFName.of("Image")) continue;
        if (!isDct(obj.dict.lookup(PDFName.of("Filter")))) continue;
        const w = obj.dict.lookupMaybe(PDFName.of("Width"), PDFNumber)?.asNumber() ?? 0;
        const h = obj.dict.lookupMaybe(PDFName.of("Height"), PDFNumber)?.asNumber() ?? 0;
        if (!best || w * h > best.area) best = { data: obj.contents, area: w * h };
      }
      if (best && best.area > 200_000) out.push({ data: best.data, mime: "image/jpeg" });
    }
  } catch {
    // fall through to PDF.js extraction
  }
  if (out.length) return out;

  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const pages = Math.min(pdf.numPages, maxPages);
  for (let p = 1; p <= pages; p++) {
    const images = await extractImages(pdf, p, { format: "png" });
    const largest = images.sort((a, b) => b.width * b.height - a.width * a.height)[0];
    if (largest && largest.width * largest.height > 200_000) out.push({ data: largest.data, mime: "image/png" });
  }
  return out;
}
