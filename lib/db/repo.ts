import "server-only";
import { and, asc, desc, eq, gte, inArray, lt, ne, sql } from "drizzle-orm";
import { BUYER, GOODS_RECEIPTS, PO_LINES, PURCHASE_ORDERS, VENDORS, withTaxProfile } from "@/data/reference";
import type { LedgerInvoice, PoConsumption, ReferenceData } from "@/lib/domain";
import { getDb, schema } from "./client";

const { vendors, purchaseOrders, poLines, goodsReceipts, invoices, poConsumption, runs, runFiles, runEvents, reviewActions, extractionCache, workspaces, usageEvents } = schema;

export type RunRow = typeof runs.$inferSelect;
export type RunEventRow = typeof runEvents.$inferSelect;
export type ReviewActionRow = typeof reviewActions.$inferSelect;

/** The workspace that existed before sandboxes: admin/legacy data. */
export const MAIN_WORKSPACE = "main";

function randomId(prefix: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return `${prefix}${Array.from(bytes, (b) => (b % 36).toString(36)).join("")}`;
}

// ── reference data (shared, read-only) + the workspace's own ledger ──
export async function loadReference(workspaceId: string = MAIN_WORKSPACE): Promise<ReferenceData> {
  const db = await getDb();
  const [v, po, pl, gr, inv, cons] = await Promise.all([
    db.select().from(vendors),
    db.select().from(purchaseOrders),
    db.select().from(poLines),
    db.select().from(goodsReceipts),
    db.select().from(invoices).where(eq(invoices.workspaceId, workspaceId)),
    db.select().from(poConsumption).where(eq(poConsumption.workspaceId, workspaceId)),
  ]);
  return {
    buyer: BUYER,
    vendors: v.map((x) => withTaxProfile({ ...x, aliases: x.aliases ?? [], status: x.status as "active" | "blocked" })),
    purchaseOrders: po,
    poLines: pl.map(({ id: _id, ...rest }) => rest),
    receipts: gr.map(({ id: _id, ...rest }) => rest),
    ledger: inv.map(({ workspaceId: _ws, ...i }) => ({ ...i, createdAt: String(i.createdAt) })) as LedgerInvoice[],
    consumption: cons.map(({ id: _id, workspaceId: _ws, ...rest }) => rest),
  };
}

async function seedReference() {
  const db = await getDb();
  await db.insert(vendors).values(VENDORS);
  await db.insert(purchaseOrders).values(PURCHASE_ORDERS);
  await db.insert(poLines).values(PO_LINES.map((l) => ({ ...l, id: `${l.poNumber}#${l.lineNo}` })));
  await db.insert(goodsReceipts).values(GOODS_RECEIPTS.map((g) => ({ ...g, id: `${g.grnNumber}#${g.poNumber}#${g.lineNo}` })));
}

export async function ensureSeeded(): Promise<void> {
  const db = await getDb();
  const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(vendors);
  if (Number(count) === 0) await seedReference();
}

// ── snapshot (seed-batch runs captured from real pipeline output) ──
export interface Snapshot {
  runs: RunRow[];
  events: RunEventRow[];
  reviewActions: ReviewActionRow[];
  invoices: (typeof invoices.$inferSelect)[];
  consumption: (typeof poConsumption.$inferSelect)[];
}

export async function exportSnapshot(workspaceId: string = MAIN_WORKSPACE): Promise<Snapshot> {
  const db = await getDb();
  const r = await db.select().from(runs).where(eq(runs.workspaceId, workspaceId)).orderBy(asc(runs.createdAt));
  const ids = r.map((x) => x.id);
  const [e, ra, inv, cons] = await Promise.all([
    ids.length ? db.select().from(runEvents).where(inArray(runEvents.runId, ids)).orderBy(asc(runEvents.id)) : Promise.resolve([]),
    ids.length ? db.select().from(reviewActions).where(inArray(reviewActions.runId, ids)).orderBy(asc(reviewActions.id)) : Promise.resolve([]),
    db.select().from(invoices).where(eq(invoices.workspaceId, workspaceId)),
    db.select().from(poConsumption).where(eq(poConsumption.workspaceId, workspaceId)),
  ]);
  return { runs: r, events: e, reviewActions: ra, invoices: inv, consumption: cons };
}

/** Copy the seed history into a workspace with fresh ids, shifted so it looks like it happened just now. */
async function importSnapshot(workspaceId: string, snapshot: Snapshot): Promise<void> {
  if (!snapshot.runs.length) return;
  const db = await getDb();
  const latest = Math.max(...snapshot.runs.map((r) => new Date(r.createdAt).getTime()), 0);
  const shift = latest ? Date.now() - 20 * 60_000 - latest : 0;
  const move = (v: string | null) => (v ? new Date(new Date(v).getTime() + shift).toISOString() : v);
  const runId = new Map(snapshot.runs.map((r) => [r.id, randomId("r")]));
  const invId = new Map(snapshot.invoices.map((i) => [i.id, i.runId && runId.has(i.runId) ? `INV-${runId.get(i.runId)}` : `${i.id}-${randomId("")}`]));

  await db.insert(runs).values(snapshot.runs.map((r) => ({ ...r, id: runId.get(r.id)!, workspaceId, createdAt: move(r.createdAt)!, finishedAt: move(r.finishedAt) })));
  for (let i = 0; i < snapshot.events.length; i += 100) {
    await db.insert(runEvents).values(
      snapshot.events.slice(i, i + 100).map(({ id: _id, ...e }) => ({ ...e, runId: runId.get(e.runId) ?? e.runId, startedAt: move(e.startedAt)!, endedAt: move(e.endedAt) })),
    );
  }
  if (snapshot.reviewActions.length) {
    await db.insert(reviewActions).values(snapshot.reviewActions.map(({ id: _id, ...a }) => ({ ...a, runId: runId.get(a.runId) ?? a.runId, createdAt: move(a.createdAt)! })));
  }
  if (snapshot.invoices.length) {
    await db.insert(invoices).values(snapshot.invoices.map((i) => ({ ...i, id: invId.get(i.id)!, runId: i.runId ? (runId.get(i.runId) ?? i.runId) : null, workspaceId, createdAt: move(i.createdAt)! })));
  }
  if (snapshot.consumption.length) {
    await db.insert(poConsumption).values(snapshot.consumption.map(({ id: _id, ...c }) => ({ ...c, invoiceId: invId.get(c.invoiceId) ?? c.invoiceId, workspaceId })));
  }
}

/** Admin: wipe everything, reseed reference data, and restore the seed history into the main workspace. */
export async function resetDemo(snapshot: Snapshot | null): Promise<void> {
  const db = await getDb();
  await db.execute(sql.raw(`TRUNCATE ${schema.RESETTABLE_TABLES.join(", ")} RESTART IDENTITY`));
  await seedReference();
  await db.insert(workspaces).values({ id: MAIN_WORKSPACE });
  if (snapshot) await importSnapshot(MAIN_WORKSPACE, snapshot);
}

/** Wipe ONE workspace's runs and ledger, then (optionally) restore the seed history into it. */
export async function resetWorkspace(workspaceId: string, snapshot: Snapshot | null): Promise<void> {
  const db = await getDb();
  const ids = (await db.select({ id: runs.id }).from(runs).where(eq(runs.workspaceId, workspaceId))).map((r) => r.id);
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    await db.delete(runEvents).where(inArray(runEvents.runId, chunk));
    await db.delete(runFiles).where(inArray(runFiles.runId, chunk));
    await db.delete(reviewActions).where(inArray(reviewActions.runId, chunk));
  }
  await db.delete(runs).where(eq(runs.workspaceId, workspaceId));
  await db.delete(poConsumption).where(eq(poConsumption.workspaceId, workspaceId));
  await db.delete(invoices).where(eq(invoices.workspaceId, workspaceId));
  if (snapshot) await importSnapshot(workspaceId, snapshot);
}

// ── sandbox workspaces ──
/**
 * Make sure the workspace exists. A brand-new sandbox gets its own copy of the seed history, so every
 * visitor starts from the same state and nobody sees anyone else's uploads.
 */
export async function ensureWorkspace(workspaceId: string, snapshot: Snapshot | null): Promise<{ created: boolean }> {
  const db = await getDb();
  const inserted = await db.insert(workspaces).values({ id: workspaceId }).onConflictDoNothing().returning({ id: workspaces.id });
  if (inserted.length) {
    if (workspaceId !== MAIN_WORKSPACE && snapshot) await importSnapshot(workspaceId, snapshot);
    await cleanupIdleWorkspaces();
    return { created: true };
  }
  const stale = new Date(Date.now() - 10 * 60_000).toISOString();
  await db.update(workspaces).set({ lastSeenAt: new Date().toISOString() }).where(and(eq(workspaces.id, workspaceId), lt(workspaces.lastSeenAt, stale)));
  return { created: false };
}

export async function getWorkspace(workspaceId: string) {
  const db = await getDb();
  const [row] = await db.select().from(workspaces).where(eq(workspaces.id, workspaceId));
  return row ?? null;
}

/** Sandboxes nobody has opened for `days` days are deleted with all their data (keeps the free database small). */
export async function cleanupIdleWorkspaces(days = 7, max = 20): Promise<number> {
  const db = await getDb();
  const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
  const idle = await db
    .select({ id: workspaces.id })
    .from(workspaces)
    .where(and(lt(workspaces.lastSeenAt, cutoff), ne(workspaces.id, MAIN_WORKSPACE)))
    .limit(max);
  for (const { id } of idle) {
    await resetWorkspace(id, null);
    await db.delete(workspaces).where(eq(workspaces.id, id));
  }
  // The usage log only needs the last day for rate limits.
  await db.delete(usageEvents).where(lt(usageEvents.createdAt, new Date(Date.now() - 2 * 86_400_000).toISOString()));
  return idle.length;
}

/**
 * Invoices processed since `sinceIso` — in one workspace, or everywhere when workspaceId is null.
 * Counted from the usage log, not from runs, so resetting a workspace doesn't reset its allowance.
 */
export async function countRunsSince(workspaceId: string | null, sinceIso: string): Promise<number> {
  const db = await getDb();
  const where = workspaceId
    ? and(eq(usageEvents.workspaceId, workspaceId), gte(usageEvents.createdAt, sinceIso))
    : gte(usageEvents.createdAt, sinceIso);
  const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(usageEvents).where(where);
  return Number(count);
}

// ── runs ──
export async function createRun(input: {
  id: string;
  workspaceId: string;
  source: RunRow["source"];
  sampleId: string | null;
  fileName: string;
  mimeType: string;
  fileSize: number;
  fileHash: string;
  dataBase64: string;
  meta?: unknown;
}) {
  const db = await getDb();
  await db.insert(runs).values({
    id: input.id,
    workspaceId: input.workspaceId,
    source: input.source,
    sampleId: input.sampleId,
    fileName: input.fileName,
    mimeType: input.mimeType,
    fileSize: input.fileSize,
    fileHash: input.fileHash,
    status: "queued",
    attempt: 1,
    meta: input.meta ?? null,
  });
  await db.insert(runFiles).values({ runId: input.id, data: input.dataBase64 });
  await db.insert(usageEvents).values({ workspaceId: input.workspaceId });
}

export async function getRun(id: string): Promise<RunRow | null> {
  const db = await getDb();
  const [row] = await db.select().from(runs).where(eq(runs.id, id));
  return row ?? null;
}

export async function getRunFile(id: string): Promise<string | null> {
  const db = await getDb();
  const [row] = await db.select().from(runFiles).where(eq(runFiles.runId, id));
  return row?.data ?? null;
}

export async function updateRun(id: string, patch: Partial<typeof runs.$inferInsert>) {
  const db = await getDb();
  await db.update(runs).set(patch).where(eq(runs.id, id));
}

export async function listRuns(workspaceId: string, limit = 200): Promise<RunRow[]> {
  const db = await getDb();
  return db.select().from(runs).where(eq(runs.workspaceId, workspaceId)).orderBy(desc(runs.createdAt)).limit(limit);
}

export async function runEventsFor(runId: string): Promise<RunEventRow[]> {
  const db = await getDb();
  return db.select().from(runEvents).where(eq(runEvents.runId, runId)).orderBy(asc(runEvents.attempt), asc(runEvents.seq));
}

export async function startEvent(e: { runId: string; attempt: number; seq: number; stage: string; title: string }): Promise<number> {
  const db = await getDb();
  const [row] = await db
    .insert(runEvents)
    .values({ ...e, status: "running", startedAt: new Date().toISOString() })
    .returning({ id: runEvents.id });
  return row.id;
}

export async function finishEvent(id: number, e: { status: string; summary: string; detail: unknown; startedAt: number }) {
  const db = await getDb();
  await db
    .update(runEvents)
    .set({ status: e.status, summary: e.summary, detail: e.detail, endedAt: new Date().toISOString(), durationMs: Date.now() - e.startedAt })
    .where(eq(runEvents.id, id));
}

// ── ledger ──
export async function writeLedger(workspaceId: string, runId: string, invoice: LedgerInvoice, consumption: PoConsumption[]) {
  const db = await getDb();
  const existing = await db.select({ id: invoices.id }).from(invoices).where(eq(invoices.runId, runId));
  if (existing.length) {
    const ids = existing.map((r) => r.id);
    await db.delete(poConsumption).where(inArray(poConsumption.invoiceId, ids));
    await db.delete(invoices).where(inArray(invoices.id, ids));
  }
  await db.insert(invoices).values({ ...invoice, workspaceId, createdAt: invoice.createdAt });
  if (consumption.length) await db.insert(poConsumption).values(consumption.map((c) => ({ ...c, workspaceId })));
}

export async function setLedgerStatus(runId: string, status: LedgerInvoice["status"], paymentDueOn: string | null, consumption: PoConsumption[]) {
  const db = await getDb();
  const [inv] = await db.select().from(invoices).where(eq(invoices.runId, runId));
  if (!inv) return;
  await db.update(invoices).set({ status, paymentDueOn }).where(eq(invoices.id, inv.id));
  await db.delete(poConsumption).where(eq(poConsumption.invoiceId, inv.id));
  if (consumption.length) await db.insert(poConsumption).values(consumption.map((c) => ({ ...c, invoiceId: inv.id, workspaceId: inv.workspaceId })));
}

// ── review actions ──
export async function addReviewAction(a: { runId: string; action: string; note: string | null; payload?: unknown; actor: string }) {
  const db = await getDb();
  await db.insert(reviewActions).values({ ...a, payload: a.payload ?? null });
}

export async function reviewActionsFor(runId: string): Promise<ReviewActionRow[]> {
  const db = await getDb();
  return db.select().from(reviewActions).where(eq(reviewActions.runId, runId)).orderBy(asc(reviewActions.id));
}

// ── extraction cache ──
export async function getCachedExtraction(key: string): Promise<{ extracted: unknown; model: string } | null> {
  const db = await getDb();
  const [row] = await db.select().from(extractionCache).where(eq(extractionCache.key, key));
  return row ? { extracted: row.extracted, model: row.model } : null;
}

export async function putCachedExtraction(key: string, extracted: unknown, model: string) {
  const db = await getDb();
  await db.insert(extractionCache).values({ key, extracted, model }).onConflictDoUpdate({ target: extractionCache.key, set: { extracted, model } });
}

/**
 * A run that has shown no activity (no stage started or finished) for `idleMs` is treated as dead — e.g. the
 * serverless function hit its time limit. It's handed to a person with a Retry option; nothing is ever paid.
 * Activity, not creation time, is what counts: a reviewer's re-check of an old run is legitimately running.
 */
export async function sweepStuckRuns(idleMs = 6 * 60_000): Promise<number> {
  const db = await getDb();
  const candidates = await db.select().from(runs).where(inArray(runs.status, ["queued", "running"]));
  let swept = 0;
  for (const r of candidates) {
    const [last] = await db
      .select({ at: sql<string>`max(coalesce(${runEvents.endedAt}, ${runEvents.startedAt}))` })
      .from(runEvents)
      .where(eq(runEvents.runId, r.id));
    const lastActivity = new Date(last?.at ?? r.createdAt).getTime();
    if (Date.now() - lastActivity < idleMs) continue;
    const now = new Date().toISOString();
    await db
      .update(runs)
      .set({
        status: "failed",
        decision: "NEEDS_REVIEW",
        decidedBy: "rules",
        reviewState: "open",
        route: "ap_reviewer",
        headline: "Processing stopped before it finished (the server timed out). Nothing was paid — use Retry, or key the invoice manually.",
        error: "Timed out with no activity",
        finishedAt: now,
      })
      .where(eq(runs.id, r.id));
    await db
      .update(runEvents)
      .set({ status: "fail", summary: "Stopped — the server timed out", endedAt: now })
      .where(and(eq(runEvents.runId, r.id), eq(runEvents.status, "running")));
    swept++;
  }
  return swept;
}
