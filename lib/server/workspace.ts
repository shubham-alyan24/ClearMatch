import "server-only";
import { cookies, headers } from "next/headers";
import { countRunsSince, ensureWorkspace, MAIN_WORKSPACE } from "@/lib/db/repo";
import { adminPasscode, ensureInitialized, SNAPSHOT } from "./demo";

export const WORKSPACE_COOKIE = "cm_ws";
const VALID_ID = /^ws[-_][a-z0-9-]{3,40}$/;

export const LIMITS = {
  /** Invoices one sandbox can process per hour. */
  perWorkspacePerHour: Number(process.env.LIMIT_PER_HOUR ?? 12),
  /** Invoices the whole public demo can process per day (protects the free AI allowance). */
  globalPerDay: Number(process.env.LIMIT_PER_DAY ?? 150),
};

export async function currentWorkspaceId(): Promise<string> {
  const value = (await cookies()).get(WORKSPACE_COOKIE)?.value;
  return value && VALID_ID.test(value) ? value : MAIN_WORKSPACE;
}

/** The caller's workspace, created (with the seed history) on first use. */
export async function workspaceForRequest(): Promise<string> {
  await ensureInitialized();
  const ws = await currentWorkspaceId();
  await ensureWorkspace(ws, SNAPSHOT);
  return ws;
}

export async function isAdminRequest(): Promise<boolean> {
  return (await headers()).get("x-admin-passcode") === adminPasscode();
}

export type UsageVerdict =
  | { ok: true; overDailyBudget: boolean }
  | { ok: false; error: string };

/** Hourly limit per sandbox (scripts with the admin passcode are exempt) + a daily budget for the whole demo. */
export async function checkUsage(workspaceId: string): Promise<UsageVerdict> {
  const now = Date.now();
  if (!(await isAdminRequest())) {
    const lastHour = await countRunsSince(workspaceId, new Date(now - 3_600_000).toISOString());
    if (lastHour >= LIMITS.perWorkspacePerHour) {
      return {
        ok: false,
        error: `You've processed ${lastHour} invoices in the last hour — the public sandbox allows ${LIMITS.perWorkspacePerHour} per hour to keep the free AI service available for everyone. Please try again a little later.`,
      };
    }
  }
  const lastDay = await countRunsSince(null, new Date(now - 86_400_000).toISOString());
  return { ok: true, overDailyBudget: lastDay >= LIMITS.globalPerDay };
}
