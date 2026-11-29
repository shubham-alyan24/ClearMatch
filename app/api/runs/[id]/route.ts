import { NextResponse, type NextRequest } from "next/server";
import { getRun, reviewActionsFor, runEventsFor, sweepStuckRuns } from "@/lib/db/repo";
import { currentWorkspaceId } from "@/lib/server/workspace";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let run = await getRun(id);
  if (!run) return NextResponse.json({ error: "Run not found" }, { status: 404 });
  if (run.status === "running" || run.status === "queued") {
    if (await sweepStuckRuns()) run = await getRun(id);
  }
  const [events, actions, ws] = await Promise.all([runEventsFor(id), reviewActionsFor(id), currentWorkspaceId()]);
  // Anyone with the link can view a run; only its own workspace can act on it.
  return NextResponse.json({ run, events, actions, ownWorkspace: run!.workspaceId === ws });
}
