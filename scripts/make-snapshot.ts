/**
 * Builds data/snapshot.json: runs the seed batch through the REAL pipeline (real AI reading, real rules)
 * on a clean database, then exports the resulting runs + ledger. "Reset demo" restores it without AI calls.
 *
 *   npm run snapshot            (dev server must be running)
 */
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { SEED_SAMPLES } from "@/lib/samples";
import { BASE_URL, HEADERS, PASSCODE, resetDemo, sleep, submitSample, waitForRun, WORKSPACE } from "./client";

async function main() {
  console.log(`Building snapshot against ${BASE_URL}`);
  await resetDemo(false);
  let ok = true;
  for (const s of SEED_SAMPLES) {
    const id = await submitSample(s.id, "seed");
    const res = await waitForRun(id);
    const pass = res.run.decision === s.expected.decision;
    ok &&= pass;
    console.log(`${pass ? "✓" : "✗"} ${s.id.padEnd(18)} ${String(res.run.decision).padEnd(13)} ${res.run.meta?.readMeta?.model ?? ""}  ${res.run.headline?.slice(0, 90)}`);
    await sleep(2500); // stay polite with the free-tier rate limit
  }
  if (!ok) {
    console.error("Seed batch did not produce the expected decisions — snapshot NOT written.");
    process.exit(1);
  }
  const res = await fetch(`${BASE_URL}/api/admin/export?passcode=${encodeURIComponent(PASSCODE)}&workspace=${encodeURIComponent(WORKSPACE)}`, { headers: HEADERS });
  const snapshot = await res.json();
  await writeFile(path.join(process.cwd(), "data", "snapshot.json"), JSON.stringify(snapshot));
  console.log(`Wrote data/snapshot.json (${snapshot.runs.length} runs, ${snapshot.events.length} events).`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
