/**
 * Smoke test for reviewer corrections, TDS/MSME payment details and the CSV exports, against a running
 * server (after `npm run eval`, which leaves the scenarios in the eval workspace).
 *   npx tsx scripts/check-batch1.ts
 */
import { BASE_URL, HEADERS, review, waitForRun } from "./client";

async function main() {
  const list = await (await fetch(`${BASE_URL}/api/runs`, { headers: HEADERS })).json();
  const runs = list.runs as { id: string; sampleId: string | null; decision: string }[];
  const find = (sample: string) => runs.find((r) => r.sampleId === sample);
  let ok = true;
  const expect = (cond: boolean, msg: string) => {
    console.log(`${cond ? "PASS" : "FAIL"}  ${msg}`);
    ok &&= cond;
  };

  // 1. Correction: missing invoice number + date filled in by a reviewer → all checks re-run
  const noref = find("bluecrest-noref");
  if (!noref) throw new Error("run `npm run eval` first (no bluecrest-noref run in the eval workspace)");
  const before = await waitForRun(noref.id);
  if (before.run.decision === "NEEDS_REVIEW") await review(noref.id, {
    action: "correct",
    note: "Vendor confirmed by email",
    corrections: [
      { path: "invoice_number", value: "BFW/1290/26-27" },
      { path: "invoice_date", value: "2026-11-26" },
    ],
  }); // throws if refused
  expect(true, "correction accepted");
  const after = await waitForRun(noref.id, before.run.decision === "NEEDS_REVIEW" ? before.run.attempt + 1 : 1);
  expect(after.run.decision === "APPROVED", `corrected invoice re-checked → ${after.run.decision} (${after.run.headline})`);
  expect((after.run.checks ?? []).some((c) => c.code === "CORRECTED_BY_REVIEWER"), "correction recorded as a check");

  // 2. TDS on the confirmed Kaveri invoice (contractor, 2% of the value before GST)
  const kaveri = find("kaveri-311");
  if (kaveri) {
    const k = await waitForRun(kaveri.id);
    const pay = (k.run.meta as { paymentIfApproved?: { tds: number; net: number } } | null)?.paymentIfApproved;
    expect(k.run.decision === "APPROVED" && pay?.tds === 2900 && pay?.net === 168200, `Kaveri: TDS ${pay?.tds}, net ${pay?.net}`);
  }

  // 3. Exports
  for (const kind of ["ledger", "runs"]) {
    const r = await fetch(`${BASE_URL}/api/export/${kind}`, { headers: HEADERS });
    const text = await r.text();
    const lines = text.trim().split("\r\n");
    expect(r.ok && (r.headers.get("content-type") ?? "").includes("text/csv") && lines.length > 3, `${kind}.csv: ${lines.length - 1} rows`);
    console.log(`      ${lines[0].replace("﻿", "").slice(0, 150)}`);
    console.log(`      ${lines[1].slice(0, 150)}`);
  }
  if (!ok) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
