"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Download, FileUp, Loader2, Play, ScanLine } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DEMO_SAMPLES, SEED_SAMPLES, samplePdfPath, type SampleInvoice } from "@/lib/samples";
import { formatINR } from "@/lib/util/money";
import { computeInvoiceTotals } from "@/lib/invoice-math";
import { cn } from "@/lib/utils";

async function submit(file: File, source: "upload" | "demo", sampleId?: string): Promise<string> {
  const form = new FormData();
  form.append("file", file);
  form.append("source", source);
  if (sampleId) form.append("sampleId", sampleId);
  const res = await fetch("/api/runs", { method: "POST", body: form });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? "Upload failed");
  return body.id as string;
}

const TAG_STYLE: Record<string, string> = {
  "Happy path": "bg-good-wash text-good-text",
};

const fromBrief = (s: SampleInvoice) => s.tag.startsWith("From the brief");
const SECTIONS = [
  {
    title: "Demo inbox",
    text: "The happy path and four edge cases — situations where the process has to behave differently, each for a different reason.",
    items: DEMO_SAMPLES.filter((s) => !fromBrief(s)),
  },
  {
    title: "More cases named in the brief",
    text: "GST-inclusive prices, missing invoice details and bundled line items — each handled by its own rule.",
    items: DEMO_SAMPLES.filter(fromBrief),
  },
];

export default function ProcessPage() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);

  async function handleFile(file: File) {
    setBusy("upload");
    try {
      const id = await submit(file, "upload");
      router.push(`/runs/${id}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
      setBusy(null);
    }
  }

  async function runSample(s: SampleInvoice) {
    setBusy(s.id);
    try {
      const blob = await (await fetch(samplePdfPath(s.id))).blob();
      const id = await submit(new File([blob], `${s.id}.pdf`, { type: "application/pdf" }), "demo", s.id);
      router.push(`/runs/${id}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
      setBusy(null);
    }
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 md:px-8">
      <h1 className="text-2xl font-semibold">Process an invoice</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Drop any vendor invoice — clean PDF, scanned PDF or a photo. It goes through the same pipeline as everything else: AI reads it, rules check it, and you watch each stage live.
      </p>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          const f = e.dataTransfer.files?.[0];
          if (f) handleFile(f);
        }}
        className={cn(
          "mt-5 flex flex-col items-center justify-center rounded-xl border-2 border-dashed bg-card px-6 py-10 text-center transition-colors",
          drag ? "border-primary bg-primary/5" : "border-border",
        )}
      >
        {busy === "upload" ? <Loader2 className="size-8 animate-spin text-primary" /> : <FileUp className="size-8 text-muted-foreground" />}
        <div className="mt-3 font-medium">Drag an invoice here</div>
        <div className="text-xs text-muted-foreground">PDF, JPG or PNG · up to 5 MB · one invoice per file</div>
        <div className="mt-1 max-w-md text-[11.5px] text-muted-foreground">
          Uploads stay in your private workspace and are deleted after 7 days without a visit. This is a public demo — please don&apos;t upload confidential invoices.
        </div>
        <Button className="mt-4" disabled={!!busy} onClick={() => input.current?.click()}>
          Choose file
        </Button>
        <input
          ref={input}
          type="file"
          accept="application/pdf,image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleFile(f);
          }}
        />
      </div>

      {SECTIONS.map((section) => (
        <section key={section.title}>
      <div className="mt-9">
        <h2 className="text-lg font-semibold">{section.title}</h2>
        <p className="text-sm text-muted-foreground">{section.text}</p>
      </div>
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        {section.items.map((s) => {
          const t = computeInvoiceTotals(s.lines, s.taxMode, s.roundOff);
          return (
            <div key={s.id} className="flex flex-col rounded-xl border bg-card p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", TAG_STYLE[s.tag] ?? "bg-muted text-foreground")}>{s.order}. {s.tag}</span>
                    {s.scanned && <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground"><ScanLine className="size-3" /> scanned</span>}
                  </div>
                  <div className="mt-1.5 truncate text-[14px] font-medium">{s.title}</div>
                </div>
                <div className="text-right text-sm font-semibold tabular whitespace-nowrap">{formatINR(t.total)}</div>
              </div>
              <p className="mt-1.5 flex-1 text-[13px] text-muted-foreground">{s.blurb}</p>
              <div className="mt-3 flex gap-2">
                <Button size="sm" disabled={!!busy} onClick={() => runSample(s)}>
                  {busy === s.id ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />} Process
                </Button>
                <a href={samplePdfPath(s.id)} target="_blank" rel="noreferrer" className="inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-[0.8rem] text-muted-foreground hover:bg-muted hover:text-foreground">
                  <Download className="size-3.5" /> View PDF
                </a>
              </div>
            </div>
          );
        })}
      </div>
        </section>
      ))}

      <details className="mt-6 rounded-xl border bg-card px-4 py-3">
        <summary className="cursor-pointer text-sm font-medium">Already-processed invoices (history in the dashboard)</summary>
        <p className="mt-2 text-[13px] text-muted-foreground">
          These ran through the same pipeline earlier and built the ledger state the demo depends on (e.g. 60 chairs already billed on PO-2026-0150, October&apos;s rental already approved). Download one and upload it again to see the duplicate rules.
        </p>
        <ul className="mt-2 divide-y text-[13px]">
          {SEED_SAMPLES.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-3 py-1.5">
              <span>
                <span className="font-medium">{s.title}</span> <span className="text-muted-foreground">— {s.blurb}</span>
              </span>
              <a href={samplePdfPath(s.id)} target="_blank" rel="noreferrer" className="shrink-0 text-primary hover:underline">PDF</a>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}
