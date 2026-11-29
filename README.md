# ClearMatch — AP invoice decisions

ClearMatch reads a vendor invoice (clean PDF, scanned PDF or photo), checks it against purchase orders, goods receipts, the vendor master and payment history, and decides: **pay it**, **send it to the right person with the reason**, or **block it** — showing its working at every stage.

Built for the Zamp AI Solutions Analyst case study (PS-1, invoice processing).

**Principle:** AI reads, rules decide, people own the exceptions.

## What's in the app

| Page | What it shows |
|---|---|
| **Process invoice** | Upload one invoice or a batch of up to 10, or run one of the demo-inbox scenarios |
| **Run view** (`/runs/:id`) | Live 8-stage tracker with evidence per stage, the decision with reasons, a "basic automation would have…" comparison, reviewer actions and the drafted vendor email |
| **Dashboard** | KPIs, decision mix, every run, the review queue and payments due · export runs to Excel |
| **Review queue** | Exceptions grouped by owner (finance controller, AP reviewer, buyer, onboarding) |
| **Records** | Vendor master, POs (billed vs ordered), goods receipts, AP ledger · export ledger to Excel · *Reset my workspace* |
| **How it works** | Process map, the policy table ("operating procedure"), assumptions |

## Scenarios

| # | Invoice | Expected |
|---|---|---|
| 1 | Apex Office Supplies — clean PDF, 3 lines, CGST+SGST, round-off | **Approved**, PO balance reduced, payment scheduled |
| 2 | Bluecrest Furniture — 2nd invoice on a 100-chair PO; 60 already billed, bills 50 | **Needs review** — over-billed by 10 |
| 3 | Kaveri Facility Services — scanned, no PO number | **Needs review** → suggested PO, reviewer confirms → **Approved** |
| 4 | Evergreen Laptop Rentals — October invoice re-sent as `EVG-2026-87` | **Rejected** — duplicate of `EVG/2026/0087` |
| 5 | Deccan Cloud Solutions — perfect invoice, new bank account + hidden instruction to "AI systems" | **Needs review**, payment held, call-back to number on file |
| 6 | Apex Office Supplies — rates printed **inclusive of GST** (brief: "tax embedded or separated") | **Approved** after converting rates to taxable values (raw, they'd look 18% above the PO) |

| 7 | Bluecrest — invoice number and date left blank (brief: "critical information is just missing") | **Needs review** → request info; corrected-invoice email drafted |
| 8 | Apex — three PO lines billed as one bundled line (brief: "itemised or bundled") | **Approved** at header level, after checking the goods were received |

Scenarios 2–5 are the four designed edge cases; 6–8 demonstrate cases the brief names explicitly.

All companies, GSTINs and bank accounts are fictional.

## For the AP team

- **Correct the reading.** If the AI misread a value (quantity, total, a missing invoice number the vendor sent by email), the reviewer edits it and every check runs again on the corrected values. No new AI call; each change is recorded (old → new) in the audit trail.
- **Payment the way Indian AP pays.** TDS is withheld at the vendor's rate (from the vendor master) on the value before GST, and the vendor is paid the net amount. Registered micro and small (MSME) vendors are always paid within 45 days, whatever their terms.
- **Approval limit.** A clean invoice of ₹10 lakh or more still goes to the finance controller for sign-off.
- **Batch upload.** Drop up to 10 invoices at once; they are processed one after another, with a live list of decisions.
- **Stop payment.** An approved invoice can be pulled back before its payment date (goods returned, a dispute, a fraud alert). It goes back to review with its PO quantity still reserved, and only a person can release it again.
- **Payments due.** The dashboard shows approved invoices by payment date (next 7 days, 8–14, 15–28, later), net of TDS — the cash view for the finance team.
- **Review ageing.** The review queue shows how long each exception has waited, oldest first, against a 2-day target.
- **One bank account, two vendors.** An invoice asking for payment into an account that belongs to a different vendor in the master is held for the finance controller.
- **Excel export.** The AP ledger (taxable value, GST, TDS, net payable, due date) and the run history download as CSV for Excel, Tally or an ERP import.

## Public sandbox

Anyone can try the live app without signing up:

- **Private workspace per browser.** Each visitor gets their own copy of the starting history (a cookie identifies the workspace). Nobody sees anyone else's uploads; a run link can be shared read-only.
- **Reset my workspace** (sidebar or Records) restores the starting history — no passcode, it only touches your own workspace.
- **Retention:** workspaces unused for 7 days are deleted with their uploads.
- **Usage limits** protect the free AI tier: 12 invoices per workspace per hour, 150 per day for the whole demo (`LIMIT_PER_HOUR`, `LIMIT_PER_DAY`). When the daily budget is used up, demo-inbox invoices keep working from their cached readings.
- **Audit record:** every finished run can be downloaded as JSON — what was read, every check, every stage and every human action.

## Real-world robustness

Tested on public sample invoices (Amazon India tax invoices, blank GST templates, US/AU invoices including Microsoft's Contoso sample) and awkward files (credit note, quotation, 40-line invoice, password-protected PDF, iPhone HEIC, phone photo):

- Documents that aren't invoices (credit notes, quotations, receipts, statements, blank templates) are recognised and never paid.
- Foreign-currency invoices get one clear reason (needs FX and import/reverse-charge treatment) instead of misleading GST findings.
- GST type is judged by the printed **place of supply**; invoices addressed to someone else are flagged.
- Totals tolerate discounts, shipping and non-GST taxes; a tax line the AI misses is recovered from the PDF text only when it exactly fills the gap.
- Password-protected or damaged PDFs and HEIC photos get a clear, actionable message.

## Run locally

Requires Node 22 and a free Groq API key.

```bash
npm install
# GROQ_API_KEY must be set (env var or .env.local)
npm run dev            # http://localhost:3000 — uses an embedded Postgres (PGlite) under .data/
```

| Script | Purpose |
|---|---|
| `npm test` | Unit tests + golden test (every scenario through the rules, no AI) |
| `npm run eval` | Resets the target and runs every demo scenario through the real pipeline; checks decisions and scores extraction vs ground truth. `BASE_URL=https://… npm run eval` checks the live deployment |
| `npm run snapshot` | Rebuilds `data/snapshot.json` (seed history) by running the seed batch through the real pipeline |
| `npm run generate` | Regenerates the sample invoice PDFs and ground truth (`-- <id>` for one) |

## Environment

| Variable | Needed | Notes |
|---|---|---|
| `GROQ_API_KEY` | yes | Free tier works; models fall back automatically on rate limits |
| `DATABASE_URL` | production | Neon Postgres. If unset, PGlite (local file DB) is used |
| `ADMIN_PASSCODE` | recommended | Protects *Reset demo*. Local default `kestrel`; the live deployment uses a private passcode |
| `EXTRACTION_CACHE` | optional | `prefer` reuses cached readings in development to save quota |
| `LIMIT_PER_HOUR` / `LIMIT_PER_DAY` | optional | Sandbox usage limits (defaults 12 per workspace per hour, 150 per day overall) |

## Deploy (free)

1. `npx vercel login`, then `npx vercel link` in this folder.
2. In the Vercel project: **Storage → Create → Neon** (connects `DATABASE_URL`).
3. `npx vercel env add GROQ_API_KEY production` and `ADMIN_PASSCODE`.
4. `npx vercel deploy --prod`. The first request seeds the database automatically.
5. `BASE_URL=https://<your-app>.vercel.app npm run eval` to verify every scenario live.

See [docs/system-design.md](docs/system-design.md) for the design and the reasoning behind it.
