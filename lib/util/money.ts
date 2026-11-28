export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2 });
const inrWhole = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });

export function formatINR(value: number | null | undefined, opts?: { whole?: boolean }): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return (opts?.whole ? inrWhole : inr).format(value);
}

/** Compact Indian notation for KPI tiles: ₹12.4 L, ₹1.2 Cr. */
export function formatINRCompact(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1e7) return `₹${(value / 1e7).toFixed(2)} Cr`;
  if (abs >= 1e5) return `₹${(value / 1e5).toFixed(2)} L`;
  return formatINR(value, { whole: true });
}

export function pctDiff(actual: number, expected: number): number {
  if (!expected) return actual ? 100 : 0;
  return ((actual - expected) / expected) * 100;
}

export function approxEqual(a: number, b: number, tolerance: number): boolean {
  return Math.abs(a - b) <= tolerance + 1e-9;
}
