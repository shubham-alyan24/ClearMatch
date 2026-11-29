// Fictional procurement data for "Kestrel Living Pvt Ltd" (Bengaluru, Karnataka).
// Stands in for exports from the buyer's procurement system: vendor master, POs, goods receipts.
import type { Buyer, GoodsReceipt, PoLine, PurchaseOrder, Vendor } from "@/lib/domain";
import { makeGstin, STATE_NAMES } from "@/lib/util/gstin";

export const BUYER: Buyer = {
  name: "Kestrel Living Pvt Ltd",
  gstin: makeGstin("29", "AAJCK4821M"),
  stateCode: "29",
  stateName: STATE_NAMES["29"],
  address: "No. 42, 3rd Cross, Indiranagar 2nd Stage, Bengaluru, Karnataka 560038",
};

function vendor(v: Omit<Vendor, "gstin" | "stateName"> & { pan: string }): Vendor {
  const { pan, ...rest } = v;
  return { ...rest, gstin: makeGstin(v.stateCode, pan), stateName: STATE_NAMES[v.stateCode] };
}

export const VENDORS: Vendor[] = [
  vendor({
    id: "V-APEX",
    legalName: "Apex Office Supplies Pvt Ltd",
    aliases: ["Apex Office Supplies", "Apex Office Supplies Private Limited"],
    pan: "AAKCA3915P",
    stateCode: "29",
    address: "18, 2nd Main, Peenya Industrial Area Phase 1, Bengaluru, Karnataka 560058",
    bankName: "HDFC Bank",
    bankAccount: "50200041873921",
    bankIfsc: "HDFC0001234",
    bankAccountName: "APEX OFFICE SUPPLIES PVT LTD",
    paymentTermsDays: 30,
    status: "active",
    statusReason: null,
    phone: "+91 80 4123 5566",
    email: "accounts@apexofficesupplies.example",
  }),
  vendor({
    id: "V-BLUE",
    legalName: "Bluecrest Furniture Works",
    aliases: ["Bluecrest Furniture", "Blue Crest Furniture Works"],
    pan: "AAHFB6624L",
    stateCode: "27",
    address: "Plot B-14, MIDC Bhosari, Pune, Maharashtra 411026",
    bankName: "ICICI Bank",
    bankAccount: "000405112233",
    bankIfsc: "ICIC0000004",
    bankAccountName: "BLUECREST FURNITURE WORKS",
    paymentTermsDays: 45,
    status: "active",
    statusReason: null,
    phone: "+91 20 2712 4400",
    email: "billing@bluecrestfurniture.example",
  }),
  vendor({
    id: "V-KAVR",
    legalName: "Kaveri Facility Services",
    aliases: ["Kaveri Facility Svcs", "Kaveri Facilities"],
    pan: "ABMFK2210R",
    stateCode: "29",
    address: "221, 5th Block, Koramangala, Bengaluru, Karnataka 560095",
    bankName: "Canara Bank",
    bankAccount: "0418201009876",
    bankIfsc: "CNRB0000418",
    bankAccountName: "KAVERI FACILITY SERVICES",
    paymentTermsDays: 15,
    status: "active",
    statusReason: null,
    phone: "+91 80 4098 1212",
    email: "accounts@kaverifacility.example",
  }),
  vendor({
    id: "V-EVGR",
    legalName: "Evergreen Laptop Rentals LLP",
    aliases: ["Evergreen Laptop Rentals", "Evergreen Rentals"],
    pan: "AAJFE7731Q",
    stateCode: "29",
    address: "Unit 7, Whitefield Main Road, Bengaluru, Karnataka 560066",
    bankName: "Axis Bank",
    bankAccount: "921020045566778",
    bankIfsc: "UTIB0000009",
    bankAccountName: "EVERGREEN LAPTOP RENTALS LLP",
    paymentTermsDays: 30,
    status: "active",
    statusReason: null,
    phone: "+91 80 4567 8800",
    email: "billing@evergreenrentals.example",
  }),
  vendor({
    id: "V-DECN",
    legalName: "Deccan Cloud Solutions Pvt Ltd",
    aliases: ["Deccan Cloud Solutions", "Deccan Cloud"],
    pan: "AAFCD5208H",
    stateCode: "36",
    address: "Level 6, Orbit Tech Park, HITEC City, Hyderabad, Telangana 500081",
    bankName: "Kotak Mahindra Bank",
    bankAccount: "3412987650",
    bankIfsc: "KKBK0007461",
    bankAccountName: "DECCAN CLOUD SOLUTIONS PVT LTD",
    paymentTermsDays: 30,
    status: "active",
    statusReason: null,
    phone: "+91 40 6650 1122",
    email: "finance@deccancloud.example",
  }),
  vendor({
    id: "V-SWFT",
    legalName: "Swift Courier Co",
    aliases: ["Swift Couriers", "Swift Courier Company"],
    pan: "AAQFS9902K",
    stateCode: "29",
    address: "9, Old Airport Road, Bengaluru, Karnataka 560017",
    bankName: "State Bank of India",
    bankAccount: "38990011223",
    bankIfsc: "SBIN0040312",
    bankAccountName: "SWIFT COURIER CO",
    paymentTermsDays: 30,
    status: "blocked",
    statusReason: "Blocked on 12 Aug 2026 after repeated billing for undelivered consignments.",
    phone: "+91 80 4211 7700",
    email: "accounts@swiftcourier.example",
  }),
];

/**
 * Payment-side tax profile, maintained by the tax team in the vendor master. TDS is withheld on the
 * value before GST (rates under the Income-tax Act 2025, s.393 — unchanged from the 1961 Act: contractor
 * firm 2%, fees for technical services 2%, rent of plant/equipment 2%). Annual thresholds are assumed crossed.
 */
export const VENDOR_TAX_PROFILES: Record<string, Pick<Vendor, "tds" | "msme">> = {
  "V-APEX": { tds: null, msme: null },
  "V-BLUE": { tds: null, msme: { size: "small", udyam: "UDYAM-MH-26-0103377" } },
  "V-KAVR": { tds: { category: "Contractor (housekeeping services, firm)", ratePct: 2 }, msme: { size: "micro", udyam: "UDYAM-KR-03-0048211" } },
  "V-EVGR": { tds: { category: "Rent of equipment (laptops)", ratePct: 2 }, msme: null },
  "V-DECN": { tds: { category: "Fees for technical services", ratePct: 2 }, msme: null },
  "V-SWFT": { tds: { category: "Contractor (courier services, firm)", ratePct: 2 }, msme: null },
};

export function withTaxProfile(v: Vendor): Vendor {
  return { ...v, tds: null, msme: null, ...VENDOR_TAX_PROFILES[v.id] };
}

export const PURCHASE_ORDERS: PurchaseOrder[] = [
  { poNumber: "PO-2026-0109", vendorId: "V-SWFT", poDate: "2026-07-15", status: "open", kind: "services", title: "Courier services (Jul–Dec 2026)", requester: "Meera Das (Admin)" },
  { poNumber: "PO-2026-0122", vendorId: "V-EVGR", poDate: "2026-09-25", status: "open", kind: "services", title: "Laptop rental, 40 units (Oct–Dec 2026)", requester: "Rahul Iyer (IT)" },
  { poNumber: "PO-2026-0141", vendorId: "V-APEX", poDate: "2026-11-05", status: "open", kind: "goods", title: "Office stationery and toner — Q4 restock", requester: "Priya Nair (Admin)" },
  { poNumber: "PO-2026-0144", vendorId: "V-APEX", poDate: "2026-11-10", status: "open", kind: "goods", title: "Toner and paper — new floor", requester: "Priya Nair (Admin)" },
  { poNumber: "PO-2026-0146", vendorId: "V-APEX", poDate: "2026-11-12", status: "open", kind: "goods", title: "Cleaning consumables — Q4", requester: "Priya Nair (Admin)" },
  { poNumber: "PO-2026-0148", vendorId: "V-APEX", poDate: "2026-11-14", status: "open", kind: "goods", title: "IT accessories for new joiners", requester: "Rahul Iyer (IT)" },
  { poNumber: "PO-2026-0150", vendorId: "V-BLUE", poDate: "2026-10-20", status: "open", kind: "goods", title: "Ergonomic chairs for new office", requester: "Arjun Mehta (Facilities)" },
  { poNumber: "PO-2026-0168", vendorId: "V-BLUE", poDate: "2026-11-16", status: "open", kind: "goods", title: "Conference table for board room", requester: "Arjun Mehta (Facilities)" },
  { poNumber: "PO-2026-0158", vendorId: "V-DECN", poDate: "2026-10-01", status: "open", kind: "services", title: "Cloud hosting & managed support (Q4 2026)", requester: "Rahul Iyer (IT)" },
  { poNumber: "PO-2026-0163", vendorId: "V-KAVR", poDate: "2026-11-01", status: "open", kind: "services", title: "Housekeeping & pantry services — November 2026", requester: "Arjun Mehta (Facilities)" },
  { poNumber: "PO-2026-0171", vendorId: "V-KAVR", poDate: "2026-11-15", status: "open", kind: "services", title: "Warehouse deep cleaning (one-time)", requester: "Arjun Mehta (Facilities)" },
];

export const PO_LINES: PoLine[] = [
  { poNumber: "PO-2026-0109", lineNo: 1, description: "Courier services — monthly", hsnSac: "996812", qty: 6, unit: "month", unitPrice: 18400, taxRate: 18 },
  { poNumber: "PO-2026-0122", lineNo: 1, description: "Laptop rental — 40 business laptops, monthly", hsnSac: "997315", qty: 3, unit: "month", unitPrice: 84000, taxRate: 18 },
  { poNumber: "PO-2026-0141", lineNo: 1, description: "A4 copier paper, 75 GSM, ream of 500 sheets", hsnSac: "4802", qty: 200, unit: "ream", unitPrice: 265, taxRate: 18 },
  { poNumber: "PO-2026-0141", lineNo: 2, description: "Toner cartridge, LaserJet 89A compatible", hsnSac: "8443", qty: 12, unit: "nos", unitPrice: 3850, taxRate: 18 },
  { poNumber: "PO-2026-0141", lineNo: 3, description: "Whiteboard markers, assorted colours, pack of 10", hsnSac: "9608", qty: 50, unit: "pack", unitPrice: 179.5, taxRate: 18 },
  { poNumber: "PO-2026-0144", lineNo: 1, description: "Toner cartridge, LaserJet 89A compatible", hsnSac: "8443", qty: 6, unit: "nos", unitPrice: 3850, taxRate: 18 },
  { poNumber: "PO-2026-0144", lineNo: 2, description: "A4 copier paper, 75 GSM, ream of 500 sheets", hsnSac: "4802", qty: 100, unit: "ream", unitPrice: 265, taxRate: 18 },
  { poNumber: "PO-2026-0146", lineNo: 1, description: "Floor cleaner concentrate, 5 litre can", hsnSac: "3402", qty: 20, unit: "can", unitPrice: 450, taxRate: 18 },
  { poNumber: "PO-2026-0146", lineNo: 2, description: "Liquid hand wash refill, 5 litre", hsnSac: "3401", qty: 10, unit: "can", unitPrice: 620, taxRate: 18 },
  { poNumber: "PO-2026-0148", lineNo: 1, description: "USB keyboard, full size", hsnSac: "8471", qty: 10, unit: "nos", unitPrice: 650, taxRate: 18 },
  { poNumber: "PO-2026-0148", lineNo: 2, description: "Wireless optical mouse", hsnSac: "8471", qty: 10, unit: "nos", unitPrice: 350, taxRate: 18 },
  { poNumber: "PO-2026-0148", lineNo: 3, description: "HDMI cable, 2 metre", hsnSac: "8544", qty: 10, unit: "nos", unitPrice: 300, taxRate: 18 },
  { poNumber: "PO-2026-0150", lineNo: 1, description: "Ergonomic mesh office chair, model BX-220", hsnSac: "9401", qty: 100, unit: "nos", unitPrice: 7490, taxRate: 18 },
  { poNumber: "PO-2026-0168", lineNo: 1, description: "Conference table, 12-seater, walnut finish", hsnSac: "9403", qty: 1, unit: "nos", unitPrice: 86000, taxRate: 18 },
  { poNumber: "PO-2026-0158", lineNo: 1, description: "Cloud hosting & managed support, monthly", hsnSac: "998315", qty: 3, unit: "month", unitPrice: 125000, taxRate: 18 },
  { poNumber: "PO-2026-0163", lineNo: 1, description: "Housekeeping & pantry services, November 2026 (6 staff)", hsnSac: "998533", qty: 1, unit: "month", unitPrice: 145000, taxRate: 18 },
  { poNumber: "PO-2026-0171", lineNo: 1, description: "Deep cleaning of warehouse, one-time job", hsnSac: "998533", qty: 1, unit: "job", unitPrice: 38000, taxRate: 18 },
];

// Goods receipts (GRN) exist only for goods POs; services are 2-way matched (invoice vs PO).
export const GOODS_RECEIPTS: GoodsReceipt[] = [
  { grnNumber: "GRN-26-0388", poNumber: "PO-2026-0150", lineNo: 1, qtyReceived: 60, receivedOn: "2026-11-08" },
  { grnNumber: "GRN-26-0412", poNumber: "PO-2026-0141", lineNo: 1, qtyReceived: 200, receivedOn: "2026-11-12" },
  { grnNumber: "GRN-26-0412", poNumber: "PO-2026-0141", lineNo: 2, qtyReceived: 12, receivedOn: "2026-11-12" },
  { grnNumber: "GRN-26-0412", poNumber: "PO-2026-0141", lineNo: 3, qtyReceived: 50, receivedOn: "2026-11-12" },
  { grnNumber: "GRN-26-0420", poNumber: "PO-2026-0144", lineNo: 1, qtyReceived: 6, receivedOn: "2026-11-16" },
  { grnNumber: "GRN-26-0420", poNumber: "PO-2026-0144", lineNo: 2, qtyReceived: 100, receivedOn: "2026-11-16" },
  { grnNumber: "GRN-26-0431", poNumber: "PO-2026-0150", lineNo: 1, qtyReceived: 40, receivedOn: "2026-11-20" },
  { grnNumber: "GRN-26-0436", poNumber: "PO-2026-0146", lineNo: 1, qtyReceived: 20, receivedOn: "2026-11-24" },
  { grnNumber: "GRN-26-0436", poNumber: "PO-2026-0146", lineNo: 2, qtyReceived: 10, receivedOn: "2026-11-24" },
  { grnNumber: "GRN-26-0439", poNumber: "PO-2026-0148", lineNo: 1, qtyReceived: 10, receivedOn: "2026-11-25" },
  { grnNumber: "GRN-26-0439", poNumber: "PO-2026-0148", lineNo: 2, qtyReceived: 10, receivedOn: "2026-11-25" },
  { grnNumber: "GRN-26-0439", poNumber: "PO-2026-0148", lineNo: 3, qtyReceived: 10, receivedOn: "2026-11-25" },
  { grnNumber: "GRN-26-0441", poNumber: "PO-2026-0168", lineNo: 1, qtyReceived: 1, receivedOn: "2026-11-25" },
];
