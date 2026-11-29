import type { Decision, PurchaseOrder, ReferenceData, Vendor } from "@/lib/domain";
import type { Extracted } from "@/lib/extraction/types";
import type { LlmAttempt } from "@/lib/llm/groq";
import type { RouteKey } from "@/lib/policy";
import type { Correction } from "./corrections";

export type StageKey = "receive" | "read" | "validate" | "vendor" | "po_match" | "risk" | "decide" | "act";

export const STAGES: { key: StageKey; title: string; by: "AI" | "Code" | "AI + Code"; blurb: string }[] = [
  { key: "receive", title: "Receive", by: "Code", blurb: "Fingerprint the file and decide how to read it" },
  { key: "read", title: "Read the invoice", by: "AI", blurb: "Transcribe the fields from the PDF text or the scanned image" },
  { key: "validate", title: "Validate the reading", by: "Code", blurb: "Required fields, GSTIN, dates, arithmetic, GST type" },
  { key: "vendor", title: "Vendor check", by: "Code", blurb: "Match against the vendor master; blocked vendors stop here" },
  { key: "po_match", title: "PO & receipt match", by: "Code", blurb: "Lines vs PO price, what's left on the PO, goods received" },
  { key: "risk", title: "Risk checks", by: "Code", blurb: "Duplicate invoices and changed bank details" },
  { key: "decide", title: "Decide", by: "Code", blurb: "Apply the AP policy: approve, route for review, or reject" },
  { key: "act", title: "Act & explain", by: "AI + Code", blurb: "Post to ledger, schedule payment or route, draft vendor email" },
];

export type Outcome = "pass" | "info" | "review" | "reject";

export interface Check {
  code: string;
  stage: StageKey;
  outcome: Outcome;
  label: string;
  message: string;
  route?: RouteKey;
  atRisk?: number;
  evidence?: Record<string, unknown>;
}

export type StageStatus = "pass" | "warn" | "fail" | "skipped";

export interface StageOutput {
  status?: StageStatus;
  summary: string;
  detail: Record<string, unknown>;
  checks: Check[];
}

export interface LineMatch {
  invoiceLine: number;
  description: string;
  qty: number | null;
  unitPrice: number | null;
  amount: number | null;
  taxRate: number | null;
  poLineNo: number | null;
  poDescription: string | null;
  similarity: number;
  poQty: number | null;
  poUnitPrice: number | null;
  poTaxRate: number | null;
  billedBefore: number;
  /** Quantity reserved by other invoices still waiting in review. */
  pendingBefore: number;
  remainingBefore: number | null;
  received: number | null;
  variancePct: number | null;
  status: "ok" | "price" | "over" | "not_received" | "tax" | "unmatched";
}

export interface PoCandidate {
  poNumber: string;
  title: string;
  score: number;
  amountFit: number;
  descriptionFit: number;
  dateFit: number;
  remainingValue: number;
}

export interface DecisionResult {
  decision: Decision;
  route: RouteKey | null;
  headline: string;
  atRisk: number;
}

export interface Inspection {
  kind: "digital" | "scanned" | "image";
  pages: number;
  text: string;
  hiddenText: string[];
  visibleChars: number;
  /** Set when the file can't be opened (password-protected, damaged) — reading is skipped. */
  unreadable?: string;
}

export interface ReadMeta {
  method: "text" | "vision";
  model: string;
  ms: number;
  tokens: number;
  cached: boolean;
  attempts: LlmAttempt[];
}

export interface RunContext {
  runId: string;
  /** Sandbox workspace this run belongs to (its ledger and PO consumption are separate). */
  workspaceId?: string;
  /** Use the cached reading of an identical file when available (demo budget protection). */
  preferCache?: boolean;
  attempt: number;
  today: string;
  file: { name: string; mime: string; size: number; hash: string; bytes: Uint8Array };
  ref: ReferenceData;
  inspection?: Inspection;
  extracted?: Extracted;
  readMeta?: ReadMeta;
  vendor?: Vendor | null;
  po?: PurchaseOrder | null;
  poSource?: "cited" | "confirmed" | "inferred" | null;
  lineMatches?: LineMatch[];
  checks: Check[];
  decision?: DecisionResult;
  overrides?: { poNumber?: string; actor?: string };
  /** Values a reviewer corrected (the reading was edited, not re-done by the AI). */
  corrections?: Correction[];
}

export function stageStatusFromChecks(checks: Check[]): StageStatus {
  if (checks.some((c) => c.outcome === "reject")) return "fail";
  if (checks.some((c) => c.outcome === "review")) return "warn";
  return "pass";
}
