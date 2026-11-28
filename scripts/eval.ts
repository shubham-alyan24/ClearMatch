/**
 * Pre-flight check for the demo: resets the target, runs every demo scenario in order through the real
 * pipeline, and compares the decision + reason codes with what the scenario expects. Also scores the
 * AI's extraction field-by-field against the generator's ground truth.
 *
 *   npm run eval                                   (local dev server)
 *   BASE_URL=https://<app>.vercel.app npm run eval  (the live deployment)
 *   npm run eval -- --seed                          (also re-read the seed invoices)
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { DEMO_SAMPLES, SEED_SAMPLES, type SampleInvoice } from "@/lib/samples";
import { normalizePoRef } from "@/lib/util/normalize";
import { BASE_URL, resetDemo, review, sleep, submitSample, waitForRun, type RunResponse } from "./client";

const KEY_FIELDS = ["vendor_gstin", "invoice_number", "invoice_date", "po_reference", "subtotal", "cgst", "sgst", "igst", "round_off", "total", "bank_account_number", "bank_ifsc"] as const;

function fieldAccuracy(sample: SampleInvoice, extracted: Record<string, unknown> | null) {
  const truth = JSON.parse(readFileSync(path.join(process.cwd(), "samples", "truth", `${sample.id}.json`), "utf8"));
  if (!extracted) return { correct: 0, total: KEY_FIELDS.length, misses: ["(no extraction)"] };
  const misses: string[] = [];
  for (const f of KEY_FIELDS) {
    const a = extracted[f];
    const b = truth[f];
    // 0 and null both mean "not charged" for tax/round-off; PO references compare after normalisation.
    const zeroish = (v: unknown) => v === null || v === undefined || v === 0;
    const same =
      f === "po_reference"
        ? normalizePoRef(a as string | null) === normalizePoRef(b as string | null)
        : ["cgst", "sgst", "igst", "round_off"].includes(f) && zeroish(a) && zeroish(b)
          ? true
          : typeof b === "number"
            ? typeof a === "number" && Math.abs(a - b) < 0.01
            : (a ?? null) === (b ?? null);
    if (!same) misses.push(`${f}: got ${JSON.stringify(a)} want ${JSON.stringify(b)}`);
  }
  const lines = (extracted.line_items as unknown[] | undefined)?.length ?? 0;
  if (lines !== truth.line_items.length) misses.push(`line_items: got ${lines} want ${truth.line_items.length}`);
  return { correct: KEY_FIELDS.length + 1 - misses.length, total: KEY_FIELDS.length + 1, misses };
}

function flagged(res: RunResponse): string[] {
  return (res.run.checks ?? []).filter((c) => c.outcome === "review" || c.outcome === "reject").map((c) => c.code);
}

async function main() {
  const withSeed = process.argv.includes("--seed");
  console.log(`\nClearMatch eval → ${BASE_URL}\n`);
  const reset = await resetDemo(true);
  console.log(`Reset demo (restored ${reset.restoredRuns} seed runs)\n`);

  const rows: string[] = [];
  let allPass = true;
  let fieldsOk = 0;
  let fieldsTotal = 0;

  const samples = withSeed ? [...DEMO_SAMPLES, ...SEED_SAMPLES] : DEMO_SAMPLES;
  for (const s of samples) {
    const started = Date.now();
    const runId = await submitSample(s.id, "demo");
    let res = await waitForRun(runId);
    const codes = flagged(res);
    const firstDecision = res.run.decision;
    // Seed invoices re-run after the snapshot are (correctly) duplicates — only check extraction for them.
    const expectedDecision = s.kind === "seed" ? "REJECTED" : s.expected.decision;
    let pass = res.run.decision === expectedDecision && (s.kind === "seed" || s.expected.codes.every((c) => codes.includes(c)));
    let note = "";
    if (s.expected.afterConfirmPo && pass) {
      await review(runId, { action: "confirm_po", poNumber: s.expected.afterConfirmPo.poNumber, note: "Confirmed with facilities team" });
      res = await waitForRun(runId, 2);
      const ok2 = res.run.decision === s.expected.afterConfirmPo.decision;
      pass &&= ok2;
      note = ` → confirm ${s.expected.afterConfirmPo.poNumber} → ${res.run.decision}`;
    }
    const acc = fieldAccuracy(s, res.run.extracted);
    fieldsOk += acc.correct;
    fieldsTotal += acc.total;
    allPass &&= pass;
    const secs = ((Date.now() - started) / 1000).toFixed(1);
    rows.push(
      `${pass ? "PASS" : "FAIL"}  ${s.id.padEnd(20)} ${String(firstDecision).padEnd(13)} want ${expectedDecision.padEnd(13)} fields ${acc.correct}/${acc.total}  ${secs}s  ${res.run.meta?.readMeta?.model ?? ""}${res.run.meta?.readMeta?.cached ? " (cached)" : ""}${note}`,
    );
    console.log(rows[rows.length - 1]);
    if (!pass) console.log(`      flagged: ${codes.join(", ") || "—"} | ${res.run.headline}`);
    for (const m of acc.misses) console.log(`      field miss — ${m}`);
    await sleep(2500);
  }
  console.log(`\nDecisions: ${allPass ? "ALL PASS" : "SOME FAILED"} · Extraction accuracy: ${fieldsOk}/${fieldsTotal} fields (${((fieldsOk / fieldsTotal) * 100).toFixed(1)}%)\n`);
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
