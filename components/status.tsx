import { AlertTriangle, Ban, CheckCircle2, CircleDashed, Info, Loader2, MinusCircle, XCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { ROUTES, type RouteKey } from "@/lib/policy";

export type DecisionValue = "APPROVED" | "NEEDS_REVIEW" | "REJECTED" | null | undefined;

const DECISION = {
  APPROVED: { label: "Approved", icon: CheckCircle2, cls: "bg-good-wash text-good-text ring-good/30" },
  NEEDS_REVIEW: { label: "Needs review", icon: AlertTriangle, cls: "bg-warn-wash text-warn-text ring-warn/40" },
  REJECTED: { label: "Rejected", icon: Ban, cls: "bg-bad-wash text-bad-text ring-bad/30" },
} as const;

export function DecisionBadge({ decision, status, decidedBy, className }: { decision: DecisionValue; status?: string; decidedBy?: string | null; className?: string }) {
  if (status === "running" || status === "queued" || !decision) {
    return (
      <span className={cn("inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary ring-1 ring-primary/20", className)}>
        <Loader2 className="size-3 animate-spin" /> Processing
      </span>
    );
  }
  const d = DECISION[decision];
  const Icon = d.icon;
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ring-1", d.cls, className)}>
      <Icon className="size-3.5" />
      {d.label}
      {decidedBy === "reviewer" && <span className="font-normal opacity-75">· by reviewer</span>}
    </span>
  );
}

export function decisionLabel(decision: DecisionValue): string {
  return decision ? DECISION[decision].label : "Processing";
}

export function StageIcon({ status, className }: { status: string | null | undefined; className?: string }) {
  const base = cn("size-5 shrink-0", className);
  switch (status) {
    case "running":
      return <Loader2 className={cn(base, "animate-spin text-primary")} aria-label="Running" />;
    case "pass":
      return <CheckCircle2 className={cn(base, "text-good")} aria-label="Passed" />;
    case "warn":
      return <AlertTriangle className={cn(base, "text-warn")} aria-label="Needs attention" />;
    case "fail":
      return <XCircle className={cn(base, "text-bad")} aria-label="Failed" />;
    case "skipped":
      return <MinusCircle className={cn(base, "text-muted-foreground")} aria-label="Skipped" />;
    default:
      return <CircleDashed className={cn(base, "text-muted-foreground/60")} aria-label="Waiting" />;
  }
}

export function OutcomeIcon({ outcome, className }: { outcome: string; className?: string }) {
  const base = cn("mt-0.5 size-4 shrink-0", className);
  if (outcome === "pass") return <CheckCircle2 className={cn(base, "text-good")} aria-label="Pass" />;
  if (outcome === "review") return <AlertTriangle className={cn(base, "text-warn")} aria-label="Needs review" />;
  if (outcome === "reject") return <XCircle className={cn(base, "text-bad")} aria-label="Reject" />;
  return <Info className={cn(base, "text-muted-foreground")} aria-label="Info" />;
}

export function RouteChip({ route, owner }: { route: string | null | undefined; owner?: string | null }) {
  if (!route || !(route in ROUTES)) return null;
  const r = ROUTES[route as RouteKey];
  return (
    <span className="inline-flex items-center rounded-md bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground whitespace-nowrap">
      {r.label} · {owner ?? r.owner}
    </span>
  );
}

export function ByTag({ by }: { by: string }) {
  const ai = by.includes("AI");
  return (
    <span
      className={cn(
        "rounded px-1.5 py-px font-mono text-[10px] font-medium tracking-wide uppercase",
        ai ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground",
      )}
      title={ai ? "An AI model does this step" : "Deterministic code does this step"}
    >
      {by}
    </span>
  );
}
