"use client";

import { useEffect, useState } from "react";
import { Loader2, RotateCcw, ShieldCheck } from "lucide-react";
import { toast } from "sonner";

interface WorkspaceInfo {
  id: string;
  label: string;
  usage: { lastHour: number; perHour: number };
  retentionDays: number;
}

export async function resetMyWorkspace(): Promise<boolean> {
  if (!window.confirm("Reset your workspace? Your uploads and decisions are removed and the starting history is restored. Other visitors are not affected.")) return false;
  const res = await fetch("/api/workspace/reset", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  const body = await res.json();
  if (!res.ok) {
    toast.error(body.error ?? "Reset failed");
    return false;
  }
  toast.success("Workspace reset — starting history restored");
  window.setTimeout(() => window.location.reload(), 600);
  return true;
}

export function WorkspaceChip() {
  const [info, setInfo] = useState<WorkspaceInfo | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    fetch("/api/workspace", { cache: "no-store" })
      .then((r) => r.json())
      .then(setInfo)
      .catch(() => undefined);
  }, []);
  return (
    <div className="rounded-lg border bg-background p-3 text-[11.5px] leading-relaxed text-muted-foreground">
      <div className="flex items-center gap-1.5 font-medium text-foreground">
        <ShieldCheck className="size-3.5 text-good" /> {info?.label ?? "Your sandbox"}
      </div>
      <p className="mt-1">Private to this browser. Uploads are deleted after {info?.retentionDays ?? 7} days without a visit.</p>
      {info && (
        <p className="mt-1 tabular">
          {info.usage.lastHour}/{info.usage.perHour} invoices this hour
        </p>
      )}
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          const done = await resetMyWorkspace();
          if (!done) setBusy(false);
        }}
        className="mt-2 inline-flex items-center gap-1 text-primary hover:underline disabled:opacity-60"
      >
        {busy ? <Loader2 className="size-3 animate-spin" /> : <RotateCcw className="size-3" />} Reset my workspace
      </button>
    </div>
  );
}
