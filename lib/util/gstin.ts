// GSTIN = 2-digit state code + 10-char PAN + entity number + 'Z' + checksum (mod-36).
const CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
export const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export const STATE_NAMES: Record<string, string> = {
  "01": "Jammu & Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh",
  "05": "Uttarakhand", "06": "Haryana", "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh",
  "10": "Bihar", "11": "Sikkim", "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur",
  "15": "Mizoram", "16": "Tripura", "17": "Meghalaya", "18": "Assam", "19": "West Bengal",
  "20": "Jharkhand", "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh", "24": "Gujarat",
  "26": "Dadra & Nagar Haveli and Daman & Diu", "27": "Maharashtra", "29": "Karnataka", "30": "Goa",
  "31": "Lakshadweep", "32": "Kerala", "33": "Tamil Nadu", "34": "Puducherry",
  "35": "Andaman & Nicobar Islands", "36": "Telangana", "37": "Andhra Pradesh", "38": "Ladakh",
};

export function gstinChecksumChar(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const value = CHARS.indexOf(first14[i]);
    if (value < 0) throw new Error(`Invalid GSTIN character "${first14[i]}"`);
    const product = value * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return CHARS[(36 - (sum % 36)) % 36];
}

export function makeGstin(stateCode: string, pan: string, entity = "1"): string {
  const first14 = `${stateCode}${pan}${entity}Z`;
  return first14 + gstinChecksumChar(first14);
}

export function cleanGstin(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.toUpperCase().replace(/[^0-9A-Z]/g, "");
  return cleaned.length ? cleaned : null;
}

export type GstinCheck =
  | { valid: true; gstin: string; stateCode: string; stateName: string; pan: string }
  | { valid: false; gstin: string | null; reason: string };

export function checkGstin(raw: string | null | undefined): GstinCheck {
  const gstin = cleanGstin(raw);
  if (!gstin) return { valid: false, gstin: null, reason: "missing" };
  if (gstin.length !== 15) return { valid: false, gstin, reason: `has ${gstin.length} characters, expected 15` };
  if (!GSTIN_PATTERN.test(gstin)) return { valid: false, gstin, reason: "does not follow the GSTIN format" };
  const stateCode = gstin.slice(0, 2);
  if (!STATE_NAMES[stateCode]) return { valid: false, gstin, reason: `unknown state code ${stateCode}` };
  const expected = gstinChecksumChar(gstin.slice(0, 14));
  if (expected !== gstin[14]) {
    return { valid: false, gstin, reason: `checksum digit is ${gstin[14]} but should be ${expected}` };
  }
  return { valid: true, gstin, stateCode, stateName: STATE_NAMES[stateCode], pan: gstin.slice(2, 12) };
}

export const IFSC_PATTERN = /^[A-Z]{4}0[A-Z0-9]{6}$/;

/** "Karnataka (29)", "29-Karnataka", "GUJARAT" → "29", "24". Null if no state can be recognised. */
export function stateCodeFromText(text: string | null | undefined): string | null {
  if (!text) return null;
  const code = text.match(/\b(\d{2})\b/)?.[1];
  if (code && STATE_NAMES[code]) return code;
  const lower = text.toLowerCase();
  const byLength = Object.entries(STATE_NAMES).sort((a, b) => b[1].length - a[1].length);
  for (const [c, name] of byLength) {
    if (lower.includes(name.toLowerCase())) return c;
  }
  return null;
}
