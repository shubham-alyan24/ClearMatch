import "server-only";
import { z } from "zod";
import { callJson, llmConfigured, MODELS } from "@/lib/llm/groq";
import { formatINR } from "@/lib/util/money";
import type { RunContext } from "./types";

export interface VendorEmail {
  to: string;
  subject: string;
  body: string;
  by: "ai" | "template";
  purpose: string;
}

/** Issues we tell the vendor about. Suspected fraud is never discussed with the vendor (or contacts on the invoice). */
const VENDOR_FACING: Record<string, string> = {
  DUPLICATE_INVOICE: "inform them this invoice duplicates one already processed, so no further payment will be made against it",
  DUPLICATE_FILE: "inform them this invoice was already received and processed, so it will not be paid again",
  QTY_OVER_PO: "ask for a revised invoice or a credit note for the quantity billed beyond the purchase order balance",
  MISSING_FIELDS: "ask for a corrected invoice that includes the missing details",
  GSTIN_MISSING: "ask for a corrected tax invoice that shows their GSTIN",
  PO_MISSING: "ask them to confirm the purchase order number for this invoice",
  NOT_AN_INVOICE: "explain that the document received is not a tax invoice and ask them to send the tax invoice",
};
const NEVER_EMAIL = new Set(["BANK_DETAILS_CHANGED", "BANK_ACCOUNT_OF_OTHER_VENDOR", "INSTRUCTION_TEXT", "VENDOR_BLOCKED", "VENDOR_UNKNOWN", "VENDOR_UNCERTAIN", "VENDOR_GSTIN_MISMATCH"]);

const EmailSchema = z.object({ subject: z.string(), body: z.string() });
const EMAIL_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["subject", "body"],
  properties: { subject: { type: "string" }, body: { type: "string" } },
};

export async function draftVendorEmail(ctx: RunContext): Promise<VendorEmail | null> {
  const ex = ctx.extracted;
  const vendor = ctx.vendor;
  if (!ex || !vendor) return null;
  const rejects = ctx.checks.filter((c) => c.outcome === "reject");
  // A rejected invoice gets one clear message about why it won't be paid — nothing else.
  const blocking = rejects.length ? rejects : ctx.checks.filter((c) => c.outcome === "review");
  if (blocking.some((c) => NEVER_EMAIL.has(c.code))) return null;
  const noReplyDocs = ["credit_note", "debit_note", "receipt", "statement", "purchase_order"];
  const issues = blocking.filter(
    (c) => VENDOR_FACING[c.code] && !(c.code === "NOT_AN_INVOICE" && noReplyDocs.includes(String(c.evidence?.documentType))),
  );
  if (!issues.length) return null;

  const purpose = issues.map((c) => VENDOR_FACING[c.code]).join("; and ");
  const facts = issues.map((c) => `- ${c.message}`).join("\n");
  const fallback: VendorEmail = {
    to: vendor.email,
    subject: `Regarding invoice ${ex.invoice_number ?? ""} — action needed`,
    body: `Dear ${vendor.legalName} team,\n\nWe have received invoice ${ex.invoice_number ?? "(no number)"} dated ${ex.invoice_date ?? "—"} for ${formatINR(ex.total)}.\n\n${issues.map((c) => c.message).join("\n\n")}\n\nKindly ${purpose}.\n\nRegards,\nAccounts Payable\n${ctx.ref.buyer.name}`,
    by: "template",
    purpose,
  };
  if (!llmConfigured()) return fallback;
  try {
    const res = await callJson({
      models: MODELS.writer,
      schemaName: "vendor_email",
      jsonSchema: EMAIL_JSON_SCHEMA,
      zod: EmailSchema,
      maxTokens: 900,
      messages: [
        {
          role: "system",
          content: `You write short, polite, factual emails from the Accounts Payable team of ${ctx.ref.buyer.name} to a vendor. Use only the facts given. Do not invent numbers, dates or policies. Do not use the words fraud, suspicious or blocked. Under 140 words. Sign off as "Accounts Payable, ${ctx.ref.buyer.name}".`,
        },
        {
          role: "user",
          content: `Vendor: ${vendor.legalName}\nInvoice: ${ex.invoice_number} dated ${ex.invoice_date}, total ${formatINR(ex.total)}\nPurpose: ${purpose}\nFacts from our checks:\n${facts}`,
        },
      ],
    });
    return { to: vendor.email, subject: res.data.subject, body: res.data.body, by: "ai", purpose };
  } catch {
    return fallback;
  }
}
