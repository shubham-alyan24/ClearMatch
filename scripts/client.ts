// Tiny HTTP client used by the eval and snapshot scripts. Talks to the real API (local or deployed).
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";

/** The reset passcode: env var first, then the (gitignored) .env.local, then the local-dev default. */
function passcode(): string {
  if (process.env.ADMIN_PASSCODE) return process.env.ADMIN_PASSCODE;
  const envFile = path.join(process.cwd(), ".env.local");
  if (existsSync(envFile)) {
    const line = readFileSync(envFile, "utf8").split(/\r?\n/).find((l) => l.startsWith("ADMIN_PASSCODE="));
    if (line) return line.slice("ADMIN_PASSCODE=".length).trim().replace(/^"|"$/g, "");
  }
  return "kestrel";
}

export const BASE_URL = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
export const PASSCODE = passcode();
/** Scripts work in their own sandbox workspace so they never touch a visitor's data. */
export const WORKSPACE = process.env.WORKSPACE ?? "ws-eval";
/** Every request: our workspace cookie + the admin header (exempts scripts from the hourly sandbox limit). */
export const HEADERS: Record<string, string> = { Cookie: `cm_ws=${WORKSPACE}`, "x-admin-passcode": PASSCODE };

export interface RunResponse {
  run: {
    id: string;
    status: string;
    decision: string | null;
    decidedBy?: string | null;
    reviewState?: string | null;
    headline: string | null;
    checks: { code: string; outcome: string; message: string }[] | null;
    extracted: Record<string, unknown> | null;
    meta: { readMeta?: { model?: string; ms?: number; cached?: boolean } } | null;
    attempt: number;
  };
  events: { stage: string; status: string; summary: string; attempt: number }[];
}

/** Reset the script's own workspace (with or without the seed history). */
export async function resetDemo(snapshot: boolean) {
  const res = await fetch(`${BASE_URL}/api/workspace/reset`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...HEADERS },
    body: JSON.stringify({ snapshot }),
  });
  if (!res.ok) throw new Error(`reset failed: ${res.status} ${await res.text()}`);
  return res.json();
}

export async function submitSample(id: string, source: "demo" | "seed"): Promise<string> {
  const bytes = await readFile(path.join(process.cwd(), "public", "samples", `${id}.pdf`));
  const form = new FormData();
  form.append("file", new Blob([bytes], { type: "application/pdf" }), `${id}.pdf`);
  form.append("source", source);
  form.append("sampleId", id);
  const res = await fetch(`${BASE_URL}/api/runs`, { method: "POST", body: form, headers: HEADERS });
  if (!res.ok) throw new Error(`submit ${id} failed: ${res.status} ${await res.text()}`);
  return ((await res.json()) as { id: string }).id;
}

export async function waitForRun(runId: string, minAttempt = 1, timeoutMs = 180_000): Promise<RunResponse> {
  const started = Date.now();
  for (;;) {
    const res = await fetch(`${BASE_URL}/api/runs/${runId}`, { headers: HEADERS });
    const body = (await res.json()) as RunResponse;
    if ((body.run.status === "completed" || body.run.status === "failed") && body.run.attempt >= minAttempt) return body;
    if (Date.now() - started > timeoutMs) throw new Error(`run ${runId} timed out (status ${body.run.status})`);
    await new Promise((r) => setTimeout(r, 1000));
  }
}

export async function review(runId: string, body: Record<string, unknown>) {
  const res = await fetch(`${BASE_URL}/api/runs/${runId}/review`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...HEADERS },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`review failed: ${res.status} ${await res.text()}`);
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
