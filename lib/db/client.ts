import "server-only";
import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema";

export type DB = PgDatabase<PgQueryResultHKT, typeof schema>;

interface DbState {
  db: DB;
  ready: Promise<void>;
  kind: "neon" | "pglite";
}

const globalForDb = globalThis as unknown as { __clearmatchDb?: Promise<DbState> };

async function create(): Promise<DbState> {
  const url = process.env.DATABASE_URL;
  if (url) {
    const { neon } = await import("@neondatabase/serverless");
    const { drizzle } = await import("drizzle-orm/neon-http");
    const db = drizzle({ client: neon(url), schema }) as unknown as DB;
    return { db, kind: "neon", ready: migrate(db) };
  }
  // Local development: embedded Postgres (PGlite) persisted under .data/pglite.
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const dataDir = process.env.PGLITE_DIR ?? ".data/pglite";
  const { mkdir } = await import("node:fs/promises");
  await mkdir(dataDir, { recursive: true });
  const client = new PGlite(dataDir);
  await client.waitReady;
  const db = drizzle({ client, schema }) as unknown as DB;
  return { db, kind: "pglite", ready: migrate(db) };
}

async function migrate(db: DB): Promise<void> {
  // One round-trip on warm databases: skip DDL when the newest table already exists.
  const res = (await db.execute(sql.raw(`SELECT to_regclass('public.extraction_cache') IS NOT NULL AS ready`))) as unknown as
    | { rows?: { ready: boolean }[] }
    | { ready: boolean }[];
  const rows = Array.isArray(res) ? res : (res.rows ?? []);
  if (rows[0]?.ready) return;
  for (const statement of schema.DDL) {
    await db.execute(sql.raw(statement));
  }
}

function state(): Promise<DbState> {
  if (!globalForDb.__clearmatchDb) {
    globalForDb.__clearmatchDb = create().then(
      async (s) => {
        await s.ready;
        return s;
      },
      (err) => {
        globalForDb.__clearmatchDb = undefined; // don't cache failures
        throw err;
      },
    );
  }
  return globalForDb.__clearmatchDb;
}

export async function getDb(): Promise<DB> {
  return (await state()).db;
}

export async function dbKind(): Promise<"neon" | "pglite"> {
  return (await state()).kind;
}

export { schema };
