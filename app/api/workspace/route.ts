import { NextResponse } from "next/server";
import { countRunsSince, getWorkspace, MAIN_WORKSPACE } from "@/lib/db/repo";
import { LIMITS, workspaceForRequest } from "@/lib/server/workspace";

export async function GET() {
  const ws = await workspaceForRequest();
  const [row, lastHour] = await Promise.all([getWorkspace(ws), countRunsSince(ws, new Date(Date.now() - 3_600_000).toISOString())]);
  return NextResponse.json({
    id: ws,
    label: ws === MAIN_WORKSPACE ? "Main workspace" : `Sandbox ${ws.slice(-6).toUpperCase()}`,
    createdAt: row?.createdAt ?? null,
    usage: { lastHour, perHour: LIMITS.perWorkspacePerHour },
    retentionDays: 7,
  });
}
