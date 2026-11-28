import { NextResponse, type NextRequest } from "next/server";
import { getRun, getRunFile } from "@/lib/db/repo";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const run = await getRun(id);
  if (!run) return NextResponse.json({ error: "Run not found" }, { status: 404 });
  const data = await getRunFile(id);
  if (!data) {
    // Seed-batch runs restored from the snapshot serve their original sample file.
    if (run.sampleId) return NextResponse.redirect(new URL(`/samples/${run.sampleId}.pdf`, req.url));
    return NextResponse.json({ error: "File not stored" }, { status: 404 });
  }
  return new NextResponse(Buffer.from(data, "base64"), {
    headers: {
      "Content-Type": run.mimeType,
      "Content-Disposition": `inline; filename="${run.fileName.replace(/"/g, "")}"`,
      "Cache-Control": "private, max-age=3600",
    },
  });
}
