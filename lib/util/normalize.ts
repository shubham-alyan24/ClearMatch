// Normalisers used by matching and duplicate rules. Deterministic and unit-tested.

/** Split into alphanumeric tokens, also splitting letter/digit boundaries ("INV0042" -> INV, 0042). */
export function alnumTokens(value: string): string[] {
  return (value.toUpperCase().match(/[A-Z]+|[0-9]+/g) ?? []).filter(Boolean);
}

function stripLeadingZeros(token: string): string {
  if (!/^[0-9]+$/.test(token)) return token;
  const stripped = token.replace(/^0+/, "");
  return stripped.length ? stripped : "0";
}

/**
 * "EVG/2026/0087", "EVG-2026-87" and "evg 2026 87" all become "EVG-2026-87".
 * Token boundaries are kept so "INV-1-23" and "INV-12-3" stay different.
 */
export function normalizeDocNumber(value: string | null | undefined): string {
  if (!value) return "";
  return alnumTokens(value).map(stripLeadingZeros).join("-");
}

const PO_NOISE = new Set(["PO", "P", "O", "NO", "NUMBER", "NUM", "REF", "ORDER", "PURCHASE", "YOUR", "OUR", "WO", "WORK"]);

/** Numeric tokens of a PO reference ("PO 2026/0150" -> ["2026","150"]). */
export function poNumericTokens(value: string | null | undefined): string[] {
  if (!value) return [];
  return alnumTokens(value).filter((t) => /^[0-9]+$/.test(t)).map(stripLeadingZeros);
}

export function normalizePoRef(value: string | null | undefined): string {
  if (!value) return "";
  return alnumTokens(value).filter((t) => !PO_NOISE.has(t)).map(stripLeadingZeros).join("-");
}

const LEGAL_SUFFIXES = new Set([
  "PVT", "PRIVATE", "LTD", "LIMITED", "LLP", "INC", "CO", "COMPANY", "CORP", "CORPORATION",
  "THE", "MS", "M", "S", "OPC", "PLC",
]);

/** "M/s. Apex Office Supplies Pvt. Ltd." -> "APEX OFFICE SUPPLIES" */
export function normalizeCompanyName(value: string | null | undefined): string {
  if (!value) return "";
  return value
    .toUpperCase()
    .replace(/&/g, " AND ")
    .replace(/[^A-Z0-9 ]/g, " ")
    .split(/\s+/)
    .filter((t) => t && !LEGAL_SUFFIXES.has(t))
    .join(" ");
}

export function digitsOnly(value: string | null | undefined): string {
  return (value ?? "").replace(/[^0-9]/g, "");
}

export function normalizeIfsc(value: string | null | undefined): string {
  return (value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** For grounding checks: lower-case, strip whitespace, commas and currency symbols. */
export function compactForSearch(value: string): string {
  return value.toLowerCase().replace(/[\s,₹]/g, "").replace(/rs\.?/g, "");
}

export function maskAccount(value: string | null | undefined): string {
  const digits = digitsOnly(value);
  if (!digits) return "—";
  return `•••• ${digits.slice(-4)}`;
}
