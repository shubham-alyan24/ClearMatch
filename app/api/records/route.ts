import { NextResponse } from "next/server";
import { loadReference } from "@/lib/db/repo";
import { ensureInitialized } from "@/lib/server/demo";

export async function GET() {
  await ensureInitialized();
  return NextResponse.json(await loadReference());
}
