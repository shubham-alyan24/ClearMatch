import "server-only";

type Cell = string | number | null | undefined;

function esc(v: Cell): string {
  if (v === null || v === undefined) return "";
  const s = typeof v === "number" ? String(Math.round(v * 100) / 100) : v;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV that Excel opens cleanly (UTF-8 BOM so ₹ and names survive, CRLF line ends). */
export function csvResponse(filename: string, header: string[], rows: Cell[][]): Response {
  const body = "﻿" + [header, ...rows].map((r) => r.map(esc).join(",")).join("\r\n") + "\r\n";
  return new Response(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}

export function stamp(): string {
  return new Date().toISOString().slice(0, 10);
}
