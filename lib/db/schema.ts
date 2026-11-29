import { doublePrecision, integer, jsonb, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "string" });

// ── Procurement reference data (exports from the buyer's procurement system) ──
export const vendors = pgTable("vendors", {
  id: text("id").primaryKey(),
  legalName: text("legal_name").notNull(),
  aliases: jsonb("aliases").$type<string[]>().notNull(),
  gstin: text("gstin").notNull(),
  stateCode: text("state_code").notNull(),
  stateName: text("state_name").notNull(),
  address: text("address").notNull(),
  bankName: text("bank_name").notNull(),
  bankAccount: text("bank_account").notNull(),
  bankIfsc: text("bank_ifsc").notNull(),
  bankAccountName: text("bank_account_name").notNull(),
  paymentTermsDays: integer("payment_terms_days").notNull(),
  status: text("status").$type<"active" | "blocked">().notNull(),
  statusReason: text("status_reason"),
  phone: text("phone").notNull(),
  email: text("email").notNull(),
});

export const purchaseOrders = pgTable("purchase_orders", {
  poNumber: text("po_number").primaryKey(),
  vendorId: text("vendor_id").notNull(),
  poDate: text("po_date").notNull(),
  status: text("status").$type<"open" | "closed">().notNull(),
  kind: text("kind").$type<"goods" | "services">().notNull(),
  title: text("title").notNull(),
  requester: text("requester").notNull(),
});

export const poLines = pgTable("po_lines", {
  id: text("id").primaryKey(),
  poNumber: text("po_number").notNull(),
  lineNo: integer("line_no").notNull(),
  description: text("description").notNull(),
  hsnSac: text("hsn_sac").notNull(),
  qty: doublePrecision("qty").notNull(),
  unit: text("unit").notNull(),
  unitPrice: doublePrecision("unit_price").notNull(),
  taxRate: doublePrecision("tax_rate").notNull(),
});

export const goodsReceipts = pgTable("goods_receipts", {
  id: text("id").primaryKey(),
  grnNumber: text("grn_number").notNull(),
  poNumber: text("po_number").notNull(),
  lineNo: integer("line_no").notNull(),
  qtyReceived: doublePrecision("qty_received").notNull(),
  receivedOn: text("received_on").notNull(),
});

// ── AP ledger: every invoice the process has decided on ──
export const invoices = pgTable("invoices", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull().default("main"),
  runId: text("run_id"),
  vendorId: text("vendor_id").notNull(),
  invoiceNumber: text("invoice_number").notNull(),
  invoiceNumberNorm: text("invoice_number_norm").notNull(),
  invoiceDate: text("invoice_date"),
  servicePeriod: text("service_period"),
  poNumber: text("po_number"),
  subtotal: doublePrecision("subtotal").notNull(),
  tax: doublePrecision("tax").notNull(),
  total: doublePrecision("total").notNull(),
  status: text("status").$type<"approved" | "in_review" | "rejected">().notNull(),
  fileHash: text("file_hash"),
  paymentDueOn: text("payment_due_on"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const poConsumption = pgTable("po_consumption", {
  id: serial("id").primaryKey(),
  workspaceId: text("workspace_id").notNull().default("main"),
  invoiceId: text("invoice_id").notNull(),
  poNumber: text("po_number").notNull(),
  lineNo: integer("line_no").notNull(),
  qty: doublePrecision("qty").notNull(),
  amount: doublePrecision("amount").notNull(),
});

// ── Process runs: the audit trail of everything the pipeline did ──
export const runs = pgTable("runs", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull().default("main"),
  createdAt: ts("created_at").notNull().defaultNow(),
  finishedAt: ts("finished_at"),
  source: text("source").$type<"upload" | "demo" | "seed">().notNull(),
  sampleId: text("sample_id"),
  fileName: text("file_name").notNull(),
  mimeType: text("mime_type").notNull(),
  fileSize: integer("file_size").notNull(),
  fileHash: text("file_hash").notNull(),
  status: text("status").$type<"queued" | "running" | "completed" | "failed">().notNull(),
  attempt: integer("attempt").notNull().default(1),
  decision: text("decision").$type<"APPROVED" | "NEEDS_REVIEW" | "REJECTED">(),
  decidedBy: text("decided_by").$type<"rules" | "reviewer">(),
  reviewState: text("review_state").$type<"open" | "resolved" | "waiting_vendor">(),
  route: text("route"),
  headline: text("headline"),
  summary: text("summary"),
  vendorId: text("vendor_id"),
  vendorName: text("vendor_name"),
  invoiceNumber: text("invoice_number"),
  invoiceDate: text("invoice_date"),
  poNumber: text("po_number"),
  total: doublePrecision("total"),
  atRisk: doublePrecision("at_risk"),
  checks: jsonb("checks").$type<unknown[]>(),
  extracted: jsonb("extracted"),
  vendorEmail: jsonb("vendor_email"),
  meta: jsonb("meta"),
  error: text("error"),
});

export const runFiles = pgTable("run_files", {
  runId: text("run_id").primaryKey(),
  data: text("data").notNull(),
});

export const runEvents = pgTable("run_events", {
  id: serial("id").primaryKey(),
  runId: text("run_id").notNull(),
  attempt: integer("attempt").notNull(),
  seq: integer("seq").notNull(),
  stage: text("stage").notNull(),
  title: text("title").notNull(),
  status: text("status").notNull(),
  summary: text("summary"),
  detail: jsonb("detail"),
  startedAt: ts("started_at").notNull(),
  endedAt: ts("ended_at"),
  durationMs: integer("duration_ms"),
});

export const reviewActions = pgTable("review_actions", {
  id: serial("id").primaryKey(),
  runId: text("run_id").notNull(),
  action: text("action").notNull(),
  note: text("note"),
  payload: jsonb("payload"),
  actor: text("actor").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

// ── Sandbox workspaces: each visitor gets an isolated copy of the ledger and run history ──
export const workspaces = pgTable("workspaces", {
  id: text("id").primaryKey(),
  createdAt: ts("created_at").notNull().defaultNow(),
  lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
});

// Usage log for rate limits — separate from runs so resetting a workspace doesn't reset its allowance.
export const usageEvents = pgTable("usage_events", {
  id: serial("id").primaryKey(),
  workspaceId: text("workspace_id").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const extractionCache = pgTable("extraction_cache", {
  key: text("key").primaryKey(),
  extracted: jsonb("extracted").notNull(),
  model: text("model").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

// Plain SQL so both PGlite (local) and Neon (prod) can create the schema idempotently.
export const DDL: string[] = [
  `CREATE TABLE IF NOT EXISTS vendors (id text PRIMARY KEY, legal_name text NOT NULL, aliases jsonb NOT NULL, gstin text NOT NULL, state_code text NOT NULL, state_name text NOT NULL, address text NOT NULL, bank_name text NOT NULL, bank_account text NOT NULL, bank_ifsc text NOT NULL, bank_account_name text NOT NULL, payment_terms_days integer NOT NULL, status text NOT NULL, status_reason text, phone text NOT NULL, email text NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS purchase_orders (po_number text PRIMARY KEY, vendor_id text NOT NULL, po_date text NOT NULL, status text NOT NULL, kind text NOT NULL, title text NOT NULL, requester text NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS po_lines (id text PRIMARY KEY, po_number text NOT NULL, line_no integer NOT NULL, description text NOT NULL, hsn_sac text NOT NULL, qty double precision NOT NULL, unit text NOT NULL, unit_price double precision NOT NULL, tax_rate double precision NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS goods_receipts (id text PRIMARY KEY, grn_number text NOT NULL, po_number text NOT NULL, line_no integer NOT NULL, qty_received double precision NOT NULL, received_on text NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS invoices (id text PRIMARY KEY, run_id text, vendor_id text NOT NULL, invoice_number text NOT NULL, invoice_number_norm text NOT NULL, invoice_date text, service_period text, po_number text, subtotal double precision NOT NULL, tax double precision NOT NULL, total double precision NOT NULL, status text NOT NULL, file_hash text, payment_due_on text, created_at timestamptz NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS po_consumption (id serial PRIMARY KEY, invoice_id text NOT NULL, po_number text NOT NULL, line_no integer NOT NULL, qty double precision NOT NULL, amount double precision NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS runs (id text PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz, source text NOT NULL, sample_id text, file_name text NOT NULL, mime_type text NOT NULL, file_size integer NOT NULL, file_hash text NOT NULL, status text NOT NULL, attempt integer NOT NULL DEFAULT 1, decision text, decided_by text, review_state text, route text, headline text, summary text, vendor_id text, vendor_name text, invoice_number text, invoice_date text, po_number text, total double precision, at_risk double precision, checks jsonb, extracted jsonb, vendor_email jsonb, meta jsonb, error text)`,
  `CREATE TABLE IF NOT EXISTS run_files (run_id text PRIMARY KEY, data text NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS run_events (id serial PRIMARY KEY, run_id text NOT NULL, attempt integer NOT NULL, seq integer NOT NULL, stage text NOT NULL, title text NOT NULL, status text NOT NULL, summary text, detail jsonb, started_at timestamptz NOT NULL, ended_at timestamptz, duration_ms integer)`,
  `CREATE TABLE IF NOT EXISTS review_actions (id serial PRIMARY KEY, run_id text NOT NULL, action text NOT NULL, note text, payload jsonb, actor text NOT NULL, created_at timestamptz NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS extraction_cache (key text PRIMARY KEY, extracted jsonb NOT NULL, model text NOT NULL, created_at timestamptz NOT NULL DEFAULT now())`,
  `CREATE INDEX IF NOT EXISTS run_events_run_idx ON run_events (run_id, attempt, seq)`,
  `CREATE INDEX IF NOT EXISTS runs_created_idx ON runs (created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS invoices_vendor_idx ON invoices (vendor_id)`,
  // v2: sandbox workspaces (existing rows belong to the "main" workspace)
  `ALTER TABLE runs ADD COLUMN IF NOT EXISTS workspace_id text NOT NULL DEFAULT 'main'`,
  `ALTER TABLE invoices ADD COLUMN IF NOT EXISTS workspace_id text NOT NULL DEFAULT 'main'`,
  `ALTER TABLE po_consumption ADD COLUMN IF NOT EXISTS workspace_id text NOT NULL DEFAULT 'main'`,
  `CREATE INDEX IF NOT EXISTS runs_ws_idx ON runs (workspace_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS invoices_ws_idx ON invoices (workspace_id)`,
  `CREATE INDEX IF NOT EXISTS po_consumption_ws_idx ON po_consumption (workspace_id)`,
  `CREATE TABLE IF NOT EXISTS workspaces (id text PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(), last_seen_at timestamptz NOT NULL DEFAULT now())`,
  // v3 — created last: its existence means every statement above has run
  `CREATE TABLE IF NOT EXISTS usage_events (id serial PRIMARY KEY, workspace_id text NOT NULL, created_at timestamptz NOT NULL DEFAULT now())`,
  `CREATE INDEX IF NOT EXISTS usage_events_idx ON usage_events (workspace_id, created_at)`,
];

/** Tables cleared by "Reset demo" (the extraction cache survives to save LLM quota). */
export const RESETTABLE_TABLES = [
  "vendors", "purchase_orders", "po_lines", "goods_receipts", "invoices", "po_consumption",
  "runs", "run_files", "run_events", "review_actions", "workspaces",
];
