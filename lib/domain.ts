// Shared domain types for the procurement side (vendor master, POs, receipts, ledger).

export type Decision = "APPROVED" | "NEEDS_REVIEW" | "REJECTED";

export interface Buyer {
  name: string;
  gstin: string;
  stateCode: string;
  stateName: string;
  address: string;
}

export interface Vendor {
  id: string;
  legalName: string;
  aliases: string[];
  gstin: string;
  stateCode: string;
  stateName: string;
  address: string;
  bankName: string;
  bankAccount: string;
  bankIfsc: string;
  bankAccountName: string;
  paymentTermsDays: number;
  status: "active" | "blocked";
  statusReason: string | null;
  phone: string;
  email: string;
  /** TDS the buyer withholds when paying this vendor (set by the tax team). Null = no TDS. */
  tds?: { category: string; ratePct: number } | null;
  /** Registered under MSME (Udyam). Micro and small vendors must be paid within 45 days. */
  msme?: { size: "micro" | "small" | "medium"; udyam: string } | null;
}

export interface PurchaseOrder {
  poNumber: string;
  vendorId: string;
  poDate: string;
  status: "open" | "closed";
  kind: "goods" | "services";
  title: string;
  requester: string;
}

export interface PoLine {
  poNumber: string;
  lineNo: number;
  description: string;
  hsnSac: string;
  qty: number;
  unit: string;
  unitPrice: number;
  taxRate: number;
}

export interface GoodsReceipt {
  grnNumber: string;
  poNumber: string;
  lineNo: number;
  qtyReceived: number;
  receivedOn: string;
}

export type LedgerStatus = "approved" | "in_review" | "rejected";

export interface LedgerInvoice {
  id: string;
  runId: string | null;
  vendorId: string;
  invoiceNumber: string;
  invoiceNumberNorm: string;
  invoiceDate: string | null;
  servicePeriod: string | null;
  poNumber: string | null;
  subtotal: number;
  tax: number;
  total: number;
  status: LedgerStatus;
  fileHash: string | null;
  paymentDueOn: string | null;
  createdAt: string;
}

export interface PoConsumption {
  invoiceId: string;
  poNumber: string;
  lineNo: number;
  qty: number;
  amount: number;
}

export interface ReferenceData {
  buyer: Buyer;
  vendors: Vendor[];
  purchaseOrders: PurchaseOrder[];
  poLines: PoLine[];
  receipts: GoodsReceipt[];
  ledger: LedgerInvoice[];
  consumption: PoConsumption[];
}
