import { after, NextResponse, type NextRequest } from "next/server";
import { getRun } from "@/lib/db/repo";
import { applyReview, rerunWithPo, type ReviewAction } from "@/lib/pipeline/run";

export const maxDuration = 300;

const ACTIONS: ReviewAction[] = ["approve", "reject", "request_info", "confirm_po"];

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as { action?: string; note?: string; poNumber?: string; actor?: string; force?: boolean };
  if (!body.action || !ACTIONS.includes(body.action as ReviewAction)) {
    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  }
  const run = await getRun(id);
  if (!run) return NextResponse.json({ error: "Run not found" }, { status: 404 });
  const res = await applyReview(run, body.action as ReviewAction, {
    note: body.note?.trim() || null,
    poNumber: body.poNumber,
    actor: body.actor?.trim() || "AP reviewer",
    force: body.force === true,
  });
  if (!res.ok) return NextResponse.json({ error: res.error, code: res.code }, { status: 409 });
  if (res.rerun && body.poNumber) after(() => rerunWithPo(id, body.poNumber!));
  return NextResponse.json({ ok: true, rerun: Boolean(res.rerun) });
}
