import { NextResponse, type NextRequest } from "next/server";
import { getRun, reviewActionsFor, runEventsFor } from "@/lib/db/repo";

/** The complete audit record of one decision: what was read, every check, every stage, every human action. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const run = await getRun(id);
  if (!run) return NextResponse.json({ error: "Run not found" }, { status: 404 });
  const [events, actions] = await Promise.all([runEventsFor(id), reviewActionsFor(id)]);
  const { workspaceId: _ws, ...decision } = run;
  const record = {
    exportedAt: new Date().toISOString(),
    system: "ClearMatch",
    decision: {
      outcome: run.decision,
      decidedBy: run.decidedBy,
      owner: run.route,
      reason: run.headline,
      summary: run.summary,
      atRisk: run.atRisk,
      policyVersion: (run.meta as { policyVersion?: string } | null)?.policyVersion ?? null,
    },
    invoice: run.extracted,
    checks: run.checks,
    stages: events.map((e) => ({ stage: e.stage, attempt: e.attempt, status: e.status, summary: e.summary, startedAt: e.startedAt, endedAt: e.endedAt, durationMs: e.durationMs, detail: e.detail })),
    reviewerActions: actions,
    run: decision,
  };
  return new NextResponse(JSON.stringify(record, null, 2), {
    headers: {
      "Content-Type": "application/json",
      "Content-Disposition": `attachment; filename="clearmatch-${run.invoiceNumber?.replace(/[^\w-]+/g, "_") ?? run.id}-audit.json"`,
    },
  });
}
