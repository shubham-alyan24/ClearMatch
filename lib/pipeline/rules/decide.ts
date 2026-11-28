import type { Decision, ReferenceData } from "@/lib/domain";
import type { Extracted } from "@/lib/extraction/types";
import { ROUTES, type RouteKey } from "@/lib/policy";
import { round2 } from "@/lib/util/money";
import { normalizePoRef } from "@/lib/util/normalize";
import type { Check, DecisionResult, StageKey } from "../types";

const STAGE_ORDER: StageKey[] = ["receive", "read", "validate", "vendor", "po_match", "risk", "decide", "act"];

/**
 * The policy in one function:
 *   any REJECT check  → REJECTED (only on unambiguous evidence: duplicate, blocked vendor)
 *   any REVIEW check  → NEEDS REVIEW, routed to the highest-priority owner
 *   otherwise         → APPROVED
 */
export function decide(checks: Check[]): DecisionResult {
  const rejects = checks.filter((c) => c.outcome === "reject");
  const reviews = checks.filter((c) => c.outcome === "review");
  const atRisk = round2(Math.max(0, ...[...rejects, ...reviews].map((c) => c.atRisk ?? 0)));

  if (rejects.length) {
    const first = [...rejects].sort((a, b) => STAGE_ORDER.indexOf(a.stage) - STAGE_ORDER.indexOf(b.stage))[0];
    return { decision: "REJECTED", route: null, headline: first.message, atRisk };
  }
  if (reviews.length) {
    const ranked = [...reviews].sort(
      (a, b) => ROUTES[a.route ?? "ap_reviewer"].rank - ROUTES[b.route ?? "ap_reviewer"].rank || STAGE_ORDER.indexOf(a.stage) - STAGE_ORDER.indexOf(b.stage),
    );
    return { decision: "NEEDS_REVIEW", route: ranked[0].route ?? "ap_reviewer", headline: ranked[0].message, atRisk };
  }
  return { decision: "APPROVED", route: null, headline: "Every check passed — approved for payment.", atRisk: 0 };
}

export interface NaiveVerdict {
  decision: "APPROVE" | "MANUAL";
  reason: string;
}

/**
 * What a typical "basic" AP automation would have done: PO exists, invoice total within the PO's
 * total value, and the invoice number string hasn't been seen before. No cumulative billing,
 * no number normalisation, no bank or GST checks.
 */
export function naiveVerdict(ex: Extracted, ref: ReferenceData, runId: string): NaiveVerdict {
  if (!ex.po_reference) return { decision: "MANUAL", reason: "No PO number on the invoice → manual queue, with no suggestion." };
  const po = ref.purchaseOrders.find((p) => normalizePoRef(p.poNumber) === normalizePoRef(ex.po_reference));
  if (!po) return { decision: "MANUAL", reason: `PO "${ex.po_reference}" not found → manual queue.` };
  const poTotal = ref.poLines.filter((l) => l.poNumber === po.poNumber).reduce((s, l) => s + l.qty * l.unitPrice * (1 + l.taxRate / 100), 0);
  if ((ex.total ?? 0) > poTotal + 1) return { decision: "MANUAL", reason: `Total exceeds the PO value → manual queue.` };
  const seen = ref.ledger.some((i) => i.runId !== runId && i.status !== "rejected" && i.invoiceNumber === ex.invoice_number);
  if (seen) return { decision: "MANUAL", reason: "Exact invoice number seen before → manual queue." };
  return { decision: "APPROVE", reason: `PO ${po.poNumber} found, total within the PO value, invoice number not seen before → would auto-approve.` };
}

export function decisionLabel(d: Decision): string {
  return d === "APPROVED" ? "Approved" : d === "REJECTED" ? "Rejected" : "Needs review";
}

export function routeLabel(route: RouteKey | null | undefined): string {
  return route ? ROUTES[route].label : "—";
}
