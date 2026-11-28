# Demo script — 5-minute video & live interview

Live app: https://clearmatch-mu.vercel.app · Reset passcode: your private one (set in Vercel)

## Before you record (2 minutes)

1. Open https://clearmatch-mu.vercel.app/records → **Reset demo** → your private passcode. Every scenario now starts from the same state.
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
- Result: "Approved, posted to the ledger, PO balance reduced, payment scheduled for the vendor's 30-day terms."

**1:30 – 2:40 · Edge case: scanned, no PO (Kaveri)**
- "This one is a scanned paper invoice — no text layer — so it goes to the vision model."
- "There's no PO number, just 'as per your work order'. ClearMatch scores the vendor's open POs on amount, wording and timing — PO-0163 scores 0.99 against 0.19."
- "But policy says we never pay against an inferred PO. So it routes to the AP reviewer with one click to confirm." → click **Confirm PO-2026-0163 and re-check**.
- "Stages 4 to 8 re-run with the confirmed PO — the AI reading is reused — and it's approved."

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
> "The design principle: AI reads, rules decide, people own the exceptions. Every decision is explainable and replayable. Next I'd add email-in, ERP export and an approval matrix by amount."

## Live interview — run order

Reset first, then: Apex (happy) → Bluecrest (split PO) → Kaveri (scanned, confirm PO) → Evergreen (duplicate) → Deccan (bank change). Extra flourishes:
- Re-run Apex after it's approved → rejected as a duplicate file.
- Upload any invoice from the internet → it runs; an unknown vendor goes to vendor onboarding.
- Records tab → show PO-2026-0150 at 60/100 billed.
- If asked about "tax embedded vs separated": run inbox #6 (Apex, GST-inclusive). Stage 3 shows 531 incl. GST → 450 before GST, then the PO matches. "Compared raw, every line would look 18% over the PO. We detect it from the arithmetic, not from the AI's say-so."

## Likely questions — short answers

| Question | Answer |
|---|---|
| Why not let the LLM decide? | Payment decisions must be repeatable and auditable. Same invoice → same answer. The LLM does what rules can't: read varied layouts. |
| How do you stop hallucinations? | Strict schema, "copy never compute", grounding check against the PDF text, arithmetic and GSTIN check digit, and unverified = review. |
| What if Groq is down / rate-limited? | Retry with backoff, fallback across 3 models; last resort a clearly labelled cached reading of the identical file; else route to a human. Never auto-approve on a failure. |
| How did you measure accuracy? | Invoices are generated from structured specs, so ground truth is known. The eval script scores 13 key fields per invoice: 65/65 on the live deployment. |
| Why India / GST? | It gives real deterministic checks (GSTIN check digit, CGST+SGST vs IGST) and fits an Indian buyer. The tax module is pluggable. |
| Near-duplicates vs recurring bills? | Same vendor + same normalised number → reject. Same amount + same period → review. Same amount, different period → recurring, fine. |
| Why is the inferred PO not auto-approved? | The vendor didn't cite it; paying against our guess shifts risk onto us. A one-click confirmation is cheap. |
| What's the cost? | ₹0 — Vercel, Neon and Groq free tiers. |
| What would you build next? | Email ingestion, ERP export, approval matrix, credit-note matching, GST portal/IRN verification. |
