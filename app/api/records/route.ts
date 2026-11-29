import { NextResponse } from "next/server";
import { loadReference } from "@/lib/db/repo";
import { workspaceForRequest } from "@/lib/server/workspace";

export async function GET() {
  const ws = await workspaceForRequest();
  return NextResponse.json(await loadReference(ws));
}
