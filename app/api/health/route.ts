import { NextResponse } from "next/server";
import { dbKind } from "@/lib/db/client";
import { llmConfigured, MODELS } from "@/lib/llm/groq";
import { POLICY } from "@/lib/policy";

export async function GET() {
  return NextResponse.json({
    ok: true,
    database: await dbKind(),
    llmConfigured: llmConfigured(),
    models: MODELS,
    policy: POLICY.version,
    extractionCache: process.env.EXTRACTION_CACHE ?? "fallback-only",
  });
}
