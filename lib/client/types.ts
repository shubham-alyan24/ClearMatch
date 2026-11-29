import type { Correction } from "@/lib/pipeline/corrections";
import type { PaymentPlan } from "@/lib/pipeline/rules/payment";
// Shapes of the API payloads as the UI reads them.
import type { Extracted } from "@/lib/extraction/types";

export interface CheckView {
  code: string;
  stage: string;
  outcome: "pass" | "info" | "review" | "reject";
  label: string;
  message: string;
  route?: string;
  atRisk?: number;
  evidence?: Record<string, unknown>;
}

export interface RunView {
  id: string;
  createdAt: string;
  finishedAt: string | null;
  source: string;
  sampleId: string | null;
  fileName: string;
  mimeType: string;
  fileSize: number;
  fileHash: string;
  status: "queued" | "running" | "completed" | "failed";
  attempt: number;
  decision: "APPROVED" | "NEEDS_REVIEW" | "REJECTED" | null;
  decidedBy: "rules" | "reviewer" | null;
  reviewState: "open" | "resolved" | "waiting_vendor" | null;
  route: string | null;
  headline: string | null;
  summary: string | null;
  vendorId: string | null;
  vendorName: string | null;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  poNumber: string | null;
  total: number | null;
  atRisk: number | null;
  checks: CheckView[] | null;
  extracted: Extracted | null;
  vendorEmail: { to: string; subject: string; body: string; by: "ai" | "template"; purpose: string } | null;
  meta: {
    naive?: { decision: "APPROVE" | "MANUAL"; reason: string } | null;
    readMeta?: { method: string; model: string; ms: number; tokens: number; cached: boolean };
    poSource?: string | null;
    policyVersion?: string;
    paymentIfApproved?: PaymentPlan;
    paymentDueIfApproved?: string | null;
    corrections?: Correction[];
    rerunFrom?: "validate" | "vendor";
  } | null;
  error: string | null;
}

export interface EventView {
  id: number;
  attempt: number;
  seq: number;
  stage: string;
  title: string;
  status: string;
  summary: string | null;
  detail: Record<string, unknown> | null;
  startedAt: string;
  endedAt: string | null;
  durationMs: number | null;
}

export interface ActionView {
  id: number;
  action: string;
  note: string | null;
  payload: Record<string, unknown> | null;
  actor: string;
  createdAt: string;
}

export interface RunPayload {
  run: RunView;
  events: EventView[];
  actions: ActionView[];
  /** False when viewing a run that belongs to another visitor's workspace (read-only). */
  ownWorkspace?: boolean;
}
