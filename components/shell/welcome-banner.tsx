"use client";

import { useSyncExternalStore } from "react";
import Link from "next/link";
import { Sparkles, X } from "lucide-react";

const KEY = "cm_welcome_dismissed";
const EVENT = "cm-welcome-change";

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(EVENT, onChange);
  };
}

function isDismissed(): boolean {
  try {
    return window.localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

/** First-visit orientation: what this is and what to try. Remembered per browser. */
export function WelcomeBanner() {
  // Hidden on the server render; the browser decides from localStorage.
  const dismissed = useSyncExternalStore(subscribe, isDismissed, () => true);
  if (dismissed) return null;
  const dismiss = () => {
    try {
      window.localStorage.setItem(KEY, "1");
    } catch {
      /* private mode */
    }
    window.dispatchEvent(new Event(EVENT));
  };
  return (
    <div className="relative mt-5 rounded-xl border border-primary/25 bg-primary/5 px-5 py-4">
      <button type="button" onClick={dismiss} className="absolute top-3 right-3 text-muted-foreground hover:text-foreground" aria-label="Dismiss">
        <X className="size-4" />
      </button>
      <div className="flex items-start gap-3">
        <Sparkles className="mt-0.5 size-5 shrink-0 text-primary" />
        <div className="text-[13.5px] leading-relaxed">
          <div className="font-semibold">Welcome to ClearMatch — this is your private sandbox.</div>
          <p className="mt-1 text-muted-foreground">
            It already holds a few weeks of history for a demo company (Kestrel Living). Try the{" "}
            <Link href="/process" className="font-medium text-primary hover:underline">demo inbox</Link> — a clean invoice, a split purchase order,
            a scanned bill with no PO, a re-sent duplicate and a changed bank account — or upload any invoice of your own and watch every check run.
            Nothing you do here is visible to anyone else, and you can reset your workspace at any time.
          </p>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px]">
            <Link href="/process" className="font-medium text-primary hover:underline">Process an invoice →</Link>
            <Link href="/how-it-works" className="text-primary hover:underline">How it works</Link>
            <button type="button" onClick={dismiss} className="text-muted-foreground hover:text-foreground">Got it</button>
          </div>
        </div>
      </div>
    </div>
  );
}
