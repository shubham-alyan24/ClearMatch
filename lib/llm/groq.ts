import "server-only";
import Groq from "groq-sdk";
import type { z } from "zod";

// Groq free tier: ~30 req/min and ~8K tokens/min per model, so every call has a fallback chain.
export const MODELS = {
  text: ["openai/gpt-oss-120b", "openai/gpt-oss-20b", "qwen/qwen3.8-27b"],
  vision: ["qwen/qwen3.8-27b"],
  writer: ["openai/gpt-oss-20b", "openai/gpt-oss-120b"],
} as const;

export interface LlmAttempt {
  model: string;
  ok: boolean;
  ms: number;
  error?: string;
}

export interface LlmResult<T> {
  data: T;
  model: string;
  ms: number;
  usage: { input: number; output: number; total: number };
  attempts: LlmAttempt[];
}

export class LlmUnavailableError extends Error {
  constructor(public attempts: LlmAttempt[]) {
    super(`All models failed: ${attempts.map((a) => `${a.model} (${a.error})`).join("; ")}`);
  }
}

let client: Groq | null = null;
function groq(): Groq {
  if (!process.env.GROQ_API_KEY) throw new Error("GROQ_API_KEY is not set");
  client ??= new Groq({ apiKey: process.env.GROQ_API_KEY, maxRetries: 0, timeout: 60_000 });
  return client;
}

export function llmConfigured(): boolean {
  return Boolean(process.env.GROQ_API_KEY);
}

type Message = Groq.Chat.ChatCompletionMessageParam;

function reasoningFor(model: string): { reasoning_effort?: "none" | "default" | "low" | "medium" | "high" } {
  if (model.startsWith("openai/gpt-oss")) return { reasoning_effort: "low" };
  if (model.startsWith("qwen/")) return { reasoning_effort: "none" };
  return {};
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function retryAfterMs(err: unknown): number | null {
  const e = err as { status?: number; headers?: Headers };
  if (e?.status !== 429) return null;
  const header = e.headers?.get?.("retry-after");
  const seconds = header ? Number(header) : NaN;
  return Number.isFinite(seconds) ? Math.min(seconds * 1000, 12_000) : 4_000;
}

function describe(err: unknown): string {
  const e = err as { status?: number; message?: string };
  const msg = (e?.message ?? String(err)).replace(/\s+/g, " ").slice(0, 160);
  return e?.status ? `${e.status}: ${msg}` : msg;
}

/**
 * Calls Groq with strict JSON-schema output, validates with Zod, and walks the model chain on failure.
 * A 429 on a model waits for its retry-after once before moving on.
 */
export async function callJson<T>(opts: {
  models: readonly string[];
  messages: Message[];
  schemaName: string;
  jsonSchema: Record<string, unknown>;
  zod: z.ZodType<T>;
  maxTokens?: number;
  strict?: boolean;
}): Promise<LlmResult<T>> {
  const attempts: LlmAttempt[] = [];
  for (const model of opts.models) {
    for (let tryNo = 0; tryNo < 2; tryNo++) {
      const started = Date.now();
      try {
        const res = await groq().chat.completions.create({
          model,
          messages: opts.messages,
          temperature: 0,
          // Long invoices (30+ lines) need room for the full JSON; a truncated answer fails validation.
          max_completion_tokens: opts.maxTokens ?? 8192,
          response_format: {
            type: "json_schema",
            json_schema: { name: opts.schemaName, schema: opts.jsonSchema, strict: opts.strict ?? true },
          },
          ...reasoningFor(model),
        });
        const content = res.choices[0]?.message?.content ?? "";
        const data = opts.zod.parse(JSON.parse(content));
        const ms = Date.now() - started;
        attempts.push({ model, ok: true, ms });
        return {
          data,
          model,
          ms,
          usage: {
            input: res.usage?.prompt_tokens ?? 0,
            output: res.usage?.completion_tokens ?? 0,
            total: res.usage?.total_tokens ?? 0,
          },
          attempts,
        };
      } catch (err) {
        attempts.push({ model, ok: false, ms: Date.now() - started, error: describe(err) });
        const wait = retryAfterMs(err);
        if (wait !== null && tryNo === 0) {
          await sleep(wait);
          continue;
        }
        break;
      }
    }
  }
  throw new LlmUnavailableError(attempts);
}
