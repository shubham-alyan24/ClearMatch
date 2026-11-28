import Link from "next/link";
import { ArrowDown } from "lucide-react";
import { ByTag } from "@/components/status";
import { STAGES } from "@/lib/pipeline/types";
import { POLICY, POLICY_TABLE, ROUTES } from "@/lib/policy";
import { DEMO_SAMPLES } from "@/lib/samples";

const PRINCIPLES = [
  ["AI reads, rules decide, people own the exceptions.", "The model only transcribes the invoice and drafts vendor emails. Every approve / review / reject comes from the versioned policy below — same input, same answer, every time."],
  ["Auto-approve only when every check passes; auto-reject only on unambiguous evidence.", "Everything in between goes to a named owner with the evidence and a suggested action. Payment stays on hold until they decide."],
  ["Unverified never counts as passed.", "If the AI can't read a document, or a value it returns isn't actually in the PDF, that's a review — never an approval."],
  ["An invoice can never change master data.", "New bank details printed on an invoice don't update the vendor record; they trigger a payment hold and a call-back to the number on file."],
  ["Every run is replayable.", "Each stage's inputs, outputs, timings, the model used and the policy version are stored, along with every reviewer action."],
];

const ASSUMPTIONS = [
  "The buyer is one Indian company (Kestrel Living Pvt Ltd, Karnataka) working in INR under GST. All companies and accounts here are fictional.",
  "POs, goods receipts and the vendor master are exports from the buyer's procurement system, seeded for the demo.",
  "Upload and the demo inbox stand in for the AP email inbox; email ingestion would be one webhook away.",
  "Approved means approved and scheduled for payment (invoice date + vendor terms). Executing the payment is out of scope.",
  "Tolerances are company policy and configurable. GST rates come from the PO line, not hard-coded slabs.",
  "One invoice per file, up to 2 pages read. Goods are 3-way matched (PO · receipt · invoice); services 2-way.",
];

export default function HowItWorks() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-6 md:px-8">
      <h1 className="text-2xl font-semibold">How ClearMatch works</h1>
      <p className="mt-2 max-w-3xl text-[15px] leading-relaxed text-muted-foreground">
        ClearMatch reads every vendor invoice — clean PDF or scan — checks it against purchase orders, goods receipts, the vendor master and payment history, then decides:
        <b className="text-foreground"> pay it</b>, <b className="text-foreground">send it to the right person with the reason</b>, or <b className="text-foreground">block it</b> — showing its working at every step.
      </p>

      <h2 className="mt-9 text-lg font-semibold">The process, stage by stage</h2>
      <ol className="mt-3">
        {STAGES.map((s, i) => (
          <li key={s.key}>
            <div className="flex items-start gap-3 rounded-xl border bg-card px-4 py-3">
              <span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary/10 text-sm font-semibold text-primary">{i + 1}</span>
              <div className="flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-medium">{s.title}</span>
                  <ByTag by={s.by} />
                </div>
                <p className="text-[13.5px] text-muted-foreground">{s.blurb}.</p>
              </div>
            </div>
            {i < STAGES.length - 1 && <ArrowDown className="mx-auto my-1 size-4 text-muted-foreground/60" />}
          </li>
        ))}
      </ol>

      <h2 className="mt-9 text-lg font-semibold">Design principles</h2>
      <ul className="mt-3 space-y-2">
        {PRINCIPLES.map(([title, body]) => (
          <li key={title} className="rounded-xl border bg-card px-4 py-3">
            <div className="font-medium">{title}</div>
            <div className="text-[13.5px] text-muted-foreground">{body}</div>
          </li>
        ))}
      </ul>

      <h2 className="mt-9 text-lg font-semibold">The operating procedure this process runs</h2>
      <p className="mt-1 text-[13.5px] text-muted-foreground">Policy {POLICY.version}. The decision is the most severe outcome any check triggers; every reason is kept and shown.</p>
      <div className="mt-3 overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-[13px]">
          <thead>
            <tr className="border-b text-left text-[11px] text-muted-foreground uppercase">
              <th className="px-3 py-2 font-medium">Check</th>
              <th className="px-3 py-2 font-medium text-good-text">Pass</th>
              <th className="px-3 py-2 font-medium text-warn-text">→ Needs review</th>
              <th className="px-3 py-2 font-medium text-bad-text">→ Reject</th>
            </tr>
          </thead>
          <tbody>
            {POLICY_TABLE.map((r) => (
              <tr key={r.check} className="border-b align-top last:border-0">
                <td className="px-3 py-2 font-medium">{r.check}</td>
                <td className="px-3 py-2">{r.pass}</td>
                <td className="px-3 py-2">{r.review}</td>
                <td className="px-3 py-2">{r.reject}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-[13px] text-muted-foreground">
        Review owners, highest priority first: {Object.values(ROUTES).map((r) => `${r.label} (${r.owner})`).join(" → ")}.
      </p>

      <h2 className="mt-9 text-lg font-semibold">Scenarios in the demo inbox</h2>
      <ul className="mt-3 grid gap-2 md:grid-cols-2">
        {DEMO_SAMPLES.map((s) => (
          <li key={s.id} className="rounded-xl border bg-card px-4 py-3 text-[13.5px]">
            <div className="font-medium">{s.order}. {s.tag}</div>
            <div className="text-muted-foreground">{s.blurb}</div>
          </li>
        ))}
      </ul>
      <Link href="/process" className="mt-3 inline-block text-sm text-primary hover:underline">Run them from the Process page →</Link>

      <h2 className="mt-9 text-lg font-semibold">Assumptions</h2>
      <ul className="mt-3 list-disc space-y-1 pl-5 text-[13.5px] text-muted-foreground">
        {ASSUMPTIONS.map((a) => <li key={a}>{a}</li>)}
      </ul>

      <h2 className="mt-9 text-lg font-semibold">Under the hood</h2>
      <div className="mt-3 grid gap-2 text-[13.5px] md:grid-cols-2">
        {[
          ["App", "Next.js (one codebase for UI + API), deployed on Vercel"],
          ["Reading", "Groq: gpt-oss-120b for digital PDFs (strict JSON schema), qwen3.8-27b vision for scans; automatic model fallback"],
          ["Rules", "Plain TypeScript functions, unit-tested; golden tests replay every scenario without AI"],
          ["Data", "Postgres (Neon) — runs, stage events, ledger, PO consumption, audit trail"],
          ["Live view", "Each stage is saved as it finishes; the page polls and renders progress"],
          ["Quality gate", "An eval script replays every scenario against the live URL and scores extraction against ground truth"],
        ].map(([k, v]) => (
          <div key={k} className="rounded-xl border bg-card px-4 py-3">
            <div className="font-medium">{k}</div>
            <div className="text-muted-foreground">{v}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
