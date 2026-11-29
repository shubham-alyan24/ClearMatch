import { NextResponse, type NextRequest } from "next/server";
import { exportSnapshot, MAIN_WORKSPACE } from "@/lib/db/repo";
import { adminPasscode } from "@/lib/server/demo";

export async function GET(req: NextRequest) {
  if (req.nextUrl.searchParams.get("passcode") !== adminPasscode()) {
    return NextResponse.json({ error: "Wrong passcode" }, { status: 401 });
  }
  const ws = req.nextUrl.searchParams.get("workspace") ?? MAIN_WORKSPACE;
  return NextResponse.json(await exportSnapshot(ws));
}
