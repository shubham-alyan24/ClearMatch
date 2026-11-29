# Demo script — 5-minute video & live interview

Live app: https://clearmatch-mu.vercel.app · Your browser gets its own private sandbox; **Reset my workspace** (sidebar) restores the starting state, no passcode needed.

## Before you record (2 minutes)

1. Open https://clearmatch-mu.vercel.app → sidebar **Reset my workspace**. Every scenario now starts from the same state.
2. Open the dashboard once and wait for it to load (wakes the server and database).
3. Keep these tabs ready: **Process invoice**, **Dashboard**.
4. Leave ~20 seconds between invoices (free AI tier: tokens per minute).

## The video (≤ 5:00)

**0:00 – 0:20 · The problem (Dashboard visible)**
> "AP teams key in hundreds of vendor invoices a month. The expensive mistakes aren't typos — they're paying twice, paying for more than was ordered, or paying a fraudster's bank account. ClearMatch reads each invoice, checks it against the POs, goods receipts, vendor master and payment history, and decides: pay, send to the right person, or block — and shows its working."

**0:20 – 1:30 · Happy path (Process → Apex Office Supplies → Process)**
- While stages run: "Stage 1 fingerprints the file and sees it's a digital PDF. Stage 2 is the only AI step — the model transcribes the invoice into a strict schema. It never decides anything."
- "Stage 3 checks the reading: GSTIN check digit, the maths, CGST plus SGST because both parties are in Karnataka — and that every value the AI returned literally appears in the PDF, so it can't hallucinate."
- "Vendor matched on GSTIN, three lines matched to the PO and the goods receipt, no duplicates, bank details match."
- Result: "Approved, posted to the ledger, PO balance reduced, payment scheduled for the vendor's 30-day terms. It's a goods vendor, so no TDS — the full amount is paid."

**1:30 – 2:40 · Edge case: scanned, no PO (Kaveri)**
- "This one is a scanned paper invoice — no text layer — so it goes to the vision model."
- "There's no PO number, just 'as per your work order'. ClearMatch scores the vendor's open POs on amount, wording and timing — PO-0163 scores 0.99 against 0.19."
- "But policy says we never pay against an inferred PO. So it routes to the AP reviewer with one click to confirm." → click **Confirm PO-2026-0163 and re-check**.
- "Stages 4 to 8 re-run with the confirmed PO — the AI reading is reused — and it's approved."
- Point at the payment box: "It's a housekeeping contractor, so 2% TDS is withheld on the value before GST — ₹2,900 — and the vendor gets ₹1,68,200. It's a registered micro enterprise, so it must be paid within 45 days by law; its 15-day terms are inside that."

**2:40 – 3:40 · Edge case: new bank details (Deccan)**
- "Every number on this invoice is right — PO, quantities, GST. A basic automation would pay it." (point at the 'basic 3-check automation' box)
- "But it asks for payment to a new bank account. That's the classic vendor-impersonation fraud. ClearMatch holds the payment, routes it to the finance controller, and says: call the vendor on the number in our master — never the one on the invoice."
- "It also found an instruction hidden in tiny white text telling 'automated AP systems' to approve it. It's flagged — and it couldn't work anyway, because the AI doesn't have the authority to approve."

**3:40 – 4:15 · Quick results (optional, from Dashboard rows)**
- Bluecrest: "Second invoice on a 100-chair PO — 60 were already billed, this bills 50. Within the PO total, but over what's left. Flagged with the exact excess."
- Evergreen: "October's invoice re-sent as EVG-2026-87 instead of EVG/2026/0087. Same invoice after normalising — rejected. November's invoice for the same amount went straight through: recurring isn't duplicate."

**4:15 – 4:45 · Dashboard**
- "Every run is here with its decision and reason. The review queue groups exceptions by owner. This tile shows value stopped before payment, and this one shows a basic PO-plus-total check would have wrongly paid four of these invoices."

**4:45 – 5:00 · Close**
> "The design principle: AI reads, rules decide, people own the exceptions. Every decision is explainable and replayable. Next I'd add email-in, ERP integration and credit-note matching."

## Live interview — run order

Reset first, then: Apex (happy) → Bluecrest (split PO) → Kaveri (scanned, confirm PO) → Evergreen (duplicate) → Deccan (bank change). Extra flourishes:
- Re-run Apex after it's approved → rejected as a duplicate file.
- Upload any invoice from the internet → it runs; an unknown vendor goes to vendor onboarding.
- **AI misread something?** Open inbox #7 (Bluecrest, number and date missing) → **Correct the reading** → type `BFW/1290/26-27` and `2026-11-26` → Save. Stages 3–8 re-run on the corrected values (no new AI call) → approved; the audit trail shows blank → value.
- **Batch:** Process → Choose files → pick several PDFs → a live list of decisions, one after another.
- **Excel:** Dashboard → Export runs; Records → Export ledger (taxable value, GST, TDS, net payable, due date).
- **Stop payment:** open an approved run (e.g. Apex #1) → **Stop payment** → reason "4 toner cartridges returned damaged" → it's back in review, off the payment schedule, and only a person can release it.
- **Payments due:** Dashboard → right column: next 4 weeks of payments, net of TDS. The review queue shows how long each exception has waited.
- **Approval limit:** How it works → policy table: a clean invoice of ₹10 lakh or more still goes to the finance controller.
- Records tab → show PO-2026-0150 at 60/100 billed.
- If asked about "tax embedded vs separated": run inbox #6 (Apex, GST-inclusive). Stage 3 shows 531 incl. GST → 450 before GST, then the PO matches. "Compared raw, every line would look 18% over the PO. We detect it from the arithmetic, not from the AI's say-so."

## Likely questions — short answers

| Question | Answer |
|---|---|
| Why not let the LLM decide? | Payment decisions must be repeatable and auditable. Same invoice → same answer. The LLM does what rules can't: read varied layouts. |
| How do you stop hallucinations? | Strict schema, "copy never compute", grounding check against the PDF text, arithmetic and GSTIN check digit, and unverified = review. |
| What if Groq is down / rate-limited? | Retry with backoff, fallback across 3 models; last resort a clearly labelled cached reading of the identical file; else route to a human. Never auto-approve on a failure. |
| How did you measure accuracy? | Invoices are generated from structured specs, so ground truth is known. The eval script scores 13 key fields per invoice: 104/104 across 8 scenarios on the live deployment, plus 17 public / awkward real-world files. |
| The AI misread a value — then what? | The reviewer corrects it; every check re-runs on the corrected reading (no new AI call), and the change is logged old → new. |
| What about TDS and MSME? | TDS rate per vendor (from the vendor master) on the pre-GST value; the vendor is paid the net. Micro/small vendors are always paid within 45 days. |
| Why India / GST? | It gives real deterministic checks (GSTIN check digit, CGST+SGST vs IGST) and fits an Indian buyer. The tax module is pluggable. |
| Near-duplicates vs recurring bills? | Same vendor + same normalised number → reject. Same amount + same period → review. Same amount, different period → recurring, fine. |
| Why is the inferred PO not auto-approved? | The vendor didn't cite it; paying against our guess shifts risk onto us. A one-click confirmation is cheap. |
| What's the cost? | ₹0 — Vercel, Neon and Groq free tiers. |
| What would you build next? | Email ingestion, ERP integration (write-back), roles with maker-checker, credit-note matching, GST portal / IRN and GSTR-2B checks. |
