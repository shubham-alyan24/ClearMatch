import { after, NextResponse, type NextRequest } from "next/server";
import { addReviewAction, createRun, getRun, getRunFile, updateRun } from "@/lib/db/repo";
import { executeRun } from "@/lib/pipeline/run";
import { newRunId } from "@/lib/server/demo";
import { checkUsage, currentWorkspaceId } from "@/lib/server/workspace";

export const maxDuration = 300;

/** Re-process a run that failed or timed out, as a fresh run on the same file. The failed run stays in the audit trail. */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const run = await getRun(id);
  if (!run) return NextResponse.json({ error: "Run not found" }, { status: 404 });
  if (run.workspaceId !== (await currentWorkspaceId())) {
    return NextResponse.json({ error: "This invoice belongs to another workspace." }, { status: 403 });
  }
  if (run.status !== "failed") return NextResponse.json({ error: "Only runs that failed or timed out can be retried." }, { status: 409 });
  const usage = await checkUsage(run.workspaceId);
  if (!usage.ok) return NextResponse.json({ error: usage.error }, { status: 429 });
  const data = await getRunFile(id);
  if (!data) return NextResponse.json({ error: "The original file isn't stored for this run — upload it again." }, { status: 409 });

  const newId = newRunId();
  await createRun({
    id: newId,
    workspaceId: run.workspaceId,
    source: run.source,
    sampleId: run.sampleId,
    fileName: run.fileName,
    mimeType: run.mimeType,
    fileSize: run.fileSize,
    fileHash: run.fileHash,
    dataBase64: data,
  });
  await addReviewAction({ runId: id, action: "retry", note: null, payload: { newRunId: newId }, actor: "AP reviewer" });
  await updateRun(id, { reviewState: "resolved", headline: `${run.headline ?? "Processing failed."} Retried as run ${newId}.` });
  after(() => executeRun(newId));
  return NextResponse.json({ id: newId }, { status: 201 });
}
