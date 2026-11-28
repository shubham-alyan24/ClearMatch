import { NextResponse, type NextRequest } from "next/server";
import { resetDemo } from "@/lib/db/repo";
import { adminPasscode, SNAPSHOT } from "@/lib/server/demo";

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { passcode?: string; snapshot?: boolean };
  if (body.passcode !== adminPasscode()) return NextResponse.json({ error: "Wrong passcode" }, { status: 401 });
  const withSnapshot = body.snapshot !== false && SNAPSHOT.runs.length > 0;
  await resetDemo(withSnapshot ? SNAPSHOT : null);
  return NextResponse.json({ ok: true, restoredRuns: withSnapshot ? SNAPSHOT.runs.length : 0 });
}
