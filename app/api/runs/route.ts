import { after, NextResponse, type NextRequest } from "next/server";
import { createRun, getCachedExtraction, listRuns, sweepStuckRuns, type RunRow } from "@/lib/db/repo";
import { PROMPT_VERSION } from "@/lib/pipeline/read";
import { executeRun } from "@/lib/pipeline/run";
import { newRunId, sha256Hex, sniffMime } from "@/lib/server/demo";
import { checkUsage, workspaceForRequest } from "@/lib/server/workspace";

export const maxDuration = 300;

const MAX_BYTES = 5 * 1024 * 1024;

function light(r: RunRow) {
  const meta = (r.meta ?? {}) as { naive?: { decision?: string }; readMeta?: { model?: string; method?: string; cached?: boolean }; routeOwner?: string | null };
  return {
    id: r.id,
    createdAt: r.createdAt,
    finishedAt: r.finishedAt,
    source: r.source,
    sampleId: r.sampleId,
    fileName: r.fileName,
    status: r.status,
    decision: r.decision,
    decidedBy: r.decidedBy,
    reviewState: r.reviewState,
    route: r.route,
    routeOwner: meta.routeOwner ?? null,
    headline: r.headline,
    vendorName: r.vendorName,
    invoiceNumber: r.invoiceNumber,
    invoiceDate: r.invoiceDate,
    poNumber: r.poNumber,
    total: r.total,
    atRisk: r.atRisk,
    naive: meta.naive?.decision ?? null,
    model: meta.readMeta?.model ?? null,
    method: meta.readMeta?.method ?? null,
  };
}

export type RunListItem = ReturnType<typeof light>;

export async function GET(req: NextRequest) {
  const ws = await workspaceForRequest();
  await sweepStuckRuns();
  const limit = Number(req.nextUrl.searchParams.get("limit") ?? 200);
  const rows = await listRuns(ws, Math.min(Math.max(limit, 1), 500));
  const items = rows.map(light);
  const done = items.filter((r) => r.status === "completed" || r.status === "failed");
  const durations = rows
    .filter((r) => r.finishedAt && r.status === "completed")
    .map((r) => new Date(r.finishedAt!).getTime() - new Date(r.createdAt).getTime())
    .filter((ms) => ms > 0 && ms < 10 * 60_000);
  const caught = done.filter((r) => r.decision !== "APPROVED" || r.decidedBy === "reviewer");
  const naiveMisses = done.filter((r) => r.naive === "APPROVE" && (r.decision !== "APPROVED" || r.decidedBy === "reviewer") && (r.atRisk ?? 0) > 0);
  const stats = {
    processed: done.length,
    approved: done.filter((r) => r.decision === "APPROVED").length,
    autoApproved: done.filter((r) => r.decision === "APPROVED" && r.decidedBy === "rules").length,
    inReview: done.filter((r) => r.decision === "NEEDS_REVIEW" && r.reviewState !== "resolved").length,
    rejected: done.filter((r) => r.decision === "REJECTED").length,
    valueProcessed: done.reduce((s, r) => s + (r.total ?? 0), 0),
    atRiskCaught: caught.reduce((s, r) => s + (r.atRisk ?? 0), 0),
    naiveWouldHavePaid: naiveMisses.length,
    naiveWouldHavePaidValue: naiveMisses.reduce((s, r) => s + (r.atRisk ?? 0), 0),
    avgSeconds: durations.length ? durations.reduce((a, b) => a + b, 0) / durations.length / 1000 : null,
    running: items.filter((r) => r.status === "running" || r.status === "queued").length,
  };
  return NextResponse.json({ runs: items, stats });
}

export async function POST(req: NextRequest) {
  const ws = await workspaceForRequest();
  const usage = await checkUsage(ws);
  if (!usage.ok) return NextResponse.json({ error: usage.error }, { status: 429 });
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "Attach an invoice file (PDF, JPG or PNG)." }, { status: 400 });
  if (file.size > MAX_BYTES) return NextResponse.json({ error: "File is larger than 5 MB." }, { status: 413 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = sniffMime(bytes);
  if (mime === "image/heic") {
    return NextResponse.json({ error: "iPhone HEIC photos aren't supported yet. Export the photo as JPG (or set Camera → Formats → Most Compatible) and upload again." }, { status: 415 });
  }
  if (!mime) return NextResponse.json({ error: "Only PDF, JPG, PNG or WEBP invoices are accepted." }, { status: 415 });

  const sourceRaw = String(form?.get("source") ?? "upload");
  const source = (["upload", "demo", "seed"].includes(sourceRaw) ? sourceRaw : "upload") as RunRow["source"];
  const sampleId = form?.get("sampleId") ? String(form.get("sampleId")) : null;
  const fileHash = await sha256Hex(bytes);
  let preferCache = false;
  if (usage.overDailyBudget) {
    // Daily AI budget used up: demo-inbox invoices still run from their cached reading; new uploads wait.
    const cached = await getCachedExtraction(`${fileHash}:${PROMPT_VERSION}`);
    if (!cached) {
      return NextResponse.json(
        { error: "The public demo has used today's free AI budget. Invoices from the demo inbox still work; new uploads reopen tomorrow." },
        { status: 429 },
      );
    }
    preferCache = true;
  }
  const id = newRunId();
  await createRun({
    id,
    workspaceId: ws,
    source,
    sampleId,
    fileName: file.name || "invoice",
    mimeType: mime,
    fileSize: bytes.byteLength,
    fileHash,
    dataBase64: Buffer.from(bytes).toString("base64"),
    meta: preferCache ? { preferCache: true } : undefined,
  });
  after(() => executeRun(id));
  return NextResponse.json({ id }, { status: 201 });
}
