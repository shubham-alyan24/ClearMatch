import { NextResponse, type NextRequest } from "next/server";
import { MAIN_WORKSPACE, resetWorkspace } from "@/lib/db/repo";
import { SNAPSHOT } from "@/lib/server/demo";
import { isAdminRequest, workspaceForRequest } from "@/lib/server/workspace";

/** Reset YOUR sandbox to the starting history. No passcode: it only affects your own workspace. */
export async function POST(req: NextRequest) {
  const ws = await workspaceForRequest();
  if (ws === MAIN_WORKSPACE && !(await isAdminRequest())) {
    return NextResponse.json({ error: "The main workspace can only be reset by an admin." }, { status: 403 });
  }
  const body = (await req.json().catch(() => ({}))) as { snapshot?: boolean };
  const withHistory = body.snapshot !== false;
  await resetWorkspace(ws, withHistory ? SNAPSHOT : null);
  return NextResponse.json({ ok: true, restoredRuns: withHistory ? SNAPSHOT.runs.length : 0 });
}
