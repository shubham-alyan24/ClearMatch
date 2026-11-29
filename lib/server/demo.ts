import "server-only";
import snapshotJson from "@/data/snapshot.json";
import { getDb, schema } from "@/lib/db/client";
import { resetDemo, type Snapshot } from "@/lib/db/repo";
import { sql } from "drizzle-orm";

export const SNAPSHOT = snapshotJson as unknown as Snapshot;

const globalState = globalThis as unknown as { __clearmatchInit?: Promise<void> };

/** On a brand-new database, load reference data and the seed-batch history once. */
export function ensureInitialized(): Promise<void> {
  globalState.__clearmatchInit ??= (async () => {
    const db = await getDb();
    const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(schema.vendors);
    if (Number(count) === 0) await resetDemo(SNAPSHOT.runs.length ? SNAPSHOT : null);
  })().catch((err) => {
    globalState.__clearmatchInit = undefined;
    throw err;
  });
  return globalState.__clearmatchInit;
}

export function adminPasscode(): string {
  return process.env.ADMIN_PASSCODE ?? "kestrel";
}

export function newRunId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return `r${Array.from(bytes, (b) => (b % 36).toString(36)).join("")}${Date.now().toString(36).slice(-3)}`;
}

export async function sha256Hex(data: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", data as BufferSource);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function sniffMime(bytes: Uint8Array): string | null {
  if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return "application/pdf";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45) return "image/webp";
  // ISO-BMFF "ftyp" box with a HEIF brand (iPhone photos)
  const brand = String.fromCharCode(...bytes.slice(4, 12));
  if (/^ftyp(heic|heix|hevc|mif1|msf1)/.test(brand)) return "image/heic";
  return null;
}
