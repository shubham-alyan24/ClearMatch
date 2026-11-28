import { normalizeCompanyName } from "./normalize";

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const curr = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    prev = curr;
  }
  return prev[b.length];
}

/** 0..1 similarity based on edit distance. */
export function ratio(a: string, b: string): number {
  if (!a.length && !b.length) return 1;
  return 1 - levenshtein(a, b) / Math.max(a.length, b.length);
}

const STOPWORDS = new Set(["of", "the", "and", "for", "a", "an", "to", "as", "per", "with", "in", "on", "x", "nos", "no"]);

export function textTokens(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9 ]/g, " ")
    .split(/\s+/)
    .filter((t) => t && !STOPWORDS.has(t))
    .map((t) => (t.length > 3 && t.endsWith("s") ? t.slice(0, -1) : t));
}

/** fuzzywuzzy-style token_set_ratio: robust to word order and extra words. */
export function tokenSetRatio(a: string[], b: string[]): number {
  const setA = new Set(a);
  const setB = new Set(b);
  if (!setA.size || !setB.size) return 0;
  const inter = [...setA].filter((t) => setB.has(t)).sort();
  const diffA = [...setA].filter((t) => !setB.has(t)).sort();
  const diffB = [...setB].filter((t) => !setA.has(t)).sort();
  const t0 = inter.join(" ");
  const t1 = [t0, diffA.join(" ")].filter(Boolean).join(" ");
  const t2 = [t0, diffB.join(" ")].filter(Boolean).join(" ");
  const scores = [ratio(t1, t2)];
  if (t0) scores.push(ratio(t0, t1), ratio(t0, t2));
  return Math.max(...scores);
}

/** Dice overlap of word sets — stricter than token-set, used to temper it. */
export function tokenOverlap(a: string[], b: string[]): number {
  const setA = new Set(a);
  const setB = new Set(b);
  if (!setA.size || !setB.size) return 0;
  const inter = [...setA].filter((t) => setB.has(t)).length;
  return (2 * inter) / (setA.size + setB.size);
}

export function companySimilarity(a: string, b: string): number {
  const na = normalizeCompanyName(a);
  const nb = normalizeCompanyName(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const ta = na.split(" ");
  const tb = nb.split(" ");
  return Math.max(ratio(na, nb), 0.5 * tokenSetRatio(ta, tb) + 0.5 * tokenOverlap(ta, tb));
}

export function descriptionSimilarity(a: string, b: string): number {
  const ta = textTokens(a);
  const tb = textTokens(b);
  return 0.5 * tokenSetRatio(ta, tb) + 0.5 * tokenOverlap(ta, tb);
}
