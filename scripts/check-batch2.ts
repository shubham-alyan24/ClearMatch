/**
 * Smoke test for stop-payment and the payments-due view, against a running server
 * (after `npm run eval`, which leaves the scenarios in the eval workspace).
 *   npx tsx scripts/check-batch2.ts
 */
import { BASE_URL, HEADERS, review, waitForRun } from "./client";

interface Payments {
  totals: { count: number; gross: number; tds: number; net: number };
  next: { runId: string | null }[];
}

async function payments(): Promise<Payments> {
  return (await fetch(`${BASE_URL}/api/payments`, { headers: HEADERS })).json();
}

async function main() {
  let ok = true;
  const expect = (cond: boolean, msg: string) => {
    console.log(`${cond ? "PASS" : "FAIL"}  ${msg}`);
    ok &&= cond;
  };
  const list = await (await fetch(`${BASE_URL}/api/runs`, { headers: HEADERS })).json();
  const happy = (list.runs as { id: string; sampleId: string | null }[]).find((r) => r.sampleId === "apex-0412");
  if (!happy) throw new Error("run `npm run eval` first");

  const before = await payments();
  expect(before.totals.count > 0 && Math.abs(before.totals.gross - before.totals.tds - before.totals.net) < 0.01, `payments due: ${before.totals.count} invoices, net ${before.totals.net} (= gross − TDS)`);

  let run = await waitForRun(happy.id);
  if (run.run.decision !== "APPROVED") throw new Error(`apex-0412 is ${run.run.decision}; re-run the eval first`);
  await review(happy.id, { action: "stop_payment", note: "4 toner cartridges returned damaged", actor: "AP reviewer" });
  run = await waitForRun(happy.id);
  expect(run.run.decision === "NEEDS_REVIEW" && run.run.reviewState === "open", `stop payment → ${run.run.decision} (${run.run.headline})`);
  const during = await payments();
  expect(during.totals.count === before.totals.count - 1, `payment removed from the schedule (${before.totals.count} → ${during.totals.count})`);

  // A stopped payment can only be released by a person
  await review(happy.id, { action: "approve", note: "Replacement cartridges received", actor: "AP reviewer" });
  run = await waitForRun(happy.id);
  const after = await payments();
  expect(run.run.decision === "APPROVED" && run.run.decidedBy === "reviewer" && after.totals.count === before.totals.count, `reviewer released it → ${run.run.decision}, back on the schedule (${after.totals.count})`);
  if (!ok) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
