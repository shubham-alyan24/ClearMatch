import "server-only";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { BUYER, GOODS_RECEIPTS, PO_LINES, PURCHASE_ORDERS, VENDORS } from "@/data/reference";
import type { LedgerInvoice, PoConsumption, ReferenceData } from "@/lib/domain";
import { getDb, schema } from "./client";

const { vendors, purchaseOrders, poLines, goodsReceipts, invoices, poConsumption, runs, runFiles, runEvents, reviewActions, extractionCache } = schema;

export type RunRow = typeof runs.$inferSelect;
export type RunEventRow = typeof runEvents.$inferSelect;
export type ReviewActionRow = typeof reviewActions.$inferSelect;

// ── reference data ──
export async function loadReference(): Promise<ReferenceData> {
  const db = await getDb();
  const [v, po, pl, gr, inv, cons] = await Promise.all([
    db.select().from(vendors),
    db.select().from(purchaseOrders),
    db.select().from(poLines),
    db.select().from(goodsReceipts),
    db.select().from(invoices),
    db.select().from(poConsumption),
  ]);
  return {
    buyer: BUYER,
    vendors: v.map((x) => ({ ...x, aliases: x.aliases ?? [] })),
    purchaseOrders: po,
    poLines: pl.map(({ id: _id, ...rest }) => rest),
    receipts: gr.map(({ id: _id, ...rest }) => rest),
    ledger: inv.map((i) => ({ ...i, createdAt: String(i.createdAt) })) as LedgerInvoice[],
    consumption: cons.map(({ id: _id, ...rest }) => rest),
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

export async function exportSnapshot(): Promise<Snapshot> {
  const db = await getDb();
  const [r, e, ra, inv, cons] = await Promise.all([
    db.select().from(runs).orderBy(asc(runs.createdAt)),
    db.select().from(runEvents).orderBy(asc(runEvents.id)),
    db.select().from(reviewActions).orderBy(asc(reviewActions.id)),
    db.select().from(invoices),
    db.select().from(poConsumption),
  ]);
  return { runs: r, events: e, reviewActions: ra, invoices: inv, consumption: cons };
}

export async function resetDemo(snapshot: Snapshot | null): Promise<void> {
  const db = await getDb();
  await db.execute(sql.raw(`TRUNCATE ${schema.RESETTABLE_TABLES.join(", ")} RESTART IDENTITY`));
  await seedReference();
  if (!snapshot) return;
  // Shift snapshot timestamps so the seed history looks recent relative to "now".
  const latest = Math.max(...snapshot.runs.map((r) => new Date(r.createdAt).getTime()), 0);
  const shift = latest ? Date.now() - 20 * 60_000 - latest : 0;
  const move = (v: string | null) => (v ? new Date(new Date(v).getTime() + shift).toISOString() : v);
  if (snapshot.runs.length) await db.insert(runs).values(snapshot.runs.map((r) => ({ ...r, createdAt: move(r.createdAt)!, finishedAt: move(r.finishedAt) })));
  if (snapshot.events.length) {
    for (let i = 0; i < snapshot.events.length; i += 100) {
      await db.insert(runEvents).values(snapshot.events.slice(i, i + 100).map(({ id: _id, ...e }) => ({ ...e, startedAt: move(e.startedAt)!, endedAt: move(e.endedAt) })));
    }
  }
  if (snapshot.reviewActions.length) await db.insert(reviewActions).values(snapshot.reviewActions.map(({ id: _id, ...a }) => ({ ...a, createdAt: move(a.createdAt)! })));
  if (snapshot.invoices.length) await db.insert(invoices).values(snapshot.invoices.map((i) => ({ ...i, createdAt: move(i.createdAt)! })));
  if (snapshot.consumption.length) await db.insert(poConsumption).values(snapshot.consumption.map(({ id: _id, ...c }) => c));
}

// ── runs ──
export async function createRun(input: { id: string; source: RunRow["source"]; sampleId: string | null; fileName: string; mimeType: string; fileSize: number; fileHash: string; dataBase64: string }) {
  const db = await getDb();
  await db.insert(runs).values({
    id: input.id,
    source: input.source,
    sampleId: input.sampleId,
    fileName: input.fileName,
    mimeType: input.mimeType,
    fileSize: input.fileSize,
    fileHash: input.fileHash,
    status: "queued",
    attempt: 1,
  });
  await db.insert(runFiles).values({ runId: input.id, data: input.dataBase64 });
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

export async function listRuns(limit = 200): Promise<RunRow[]> {
  const db = await getDb();
  return db.select().from(runs).orderBy(desc(runs.createdAt)).limit(limit);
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
export async function writeLedger(runId: string, invoice: LedgerInvoice, consumption: PoConsumption[]) {
  const db = await getDb();
  const existing = await db.select({ id: invoices.id }).from(invoices).where(eq(invoices.runId, runId));
  if (existing.length) {
    const ids = existing.map((r) => r.id);
    await db.delete(poConsumption).where(inArray(poConsumption.invoiceId, ids));
    await db.delete(invoices).where(inArray(invoices.id, ids));
  }
  await db.insert(invoices).values({ ...invoice, createdAt: invoice.createdAt });
  if (consumption.length) await db.insert(poConsumption).values(consumption);
}

export async function setLedgerStatus(runId: string, status: LedgerInvoice["status"], paymentDueOn: string | null, consumption: PoConsumption[]) {
  const db = await getDb();
  const [inv] = await db.select().from(invoices).where(eq(invoices.runId, runId));
  if (!inv) return;
  await db.update(invoices).set({ status, paymentDueOn }).where(eq(invoices.id, inv.id));
  await db.delete(poConsumption).where(eq(poConsumption.invoiceId, inv.id));
  if (consumption.length) await db.insert(poConsumption).values(consumption.map((c) => ({ ...c, invoiceId: inv.id })));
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

// ── records page ──
export async function recordsSnapshot() {
  const ref = await loadReference();
  return ref;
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
