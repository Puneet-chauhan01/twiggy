/**
 * Deterministic food query normalisation, typo folding, and curated alias expansion.
 * Safe for reuse by both REST and MCP search paths.
 */

export interface NormalizedFoodQuery {
  original: string;
  normalized: string;
  tokens: string[];
  sortedTokenKey: string;
  canonicalConcept: string | null;
  expandedTerms: string[];
}

/**
 * Curated canonical concepts mapped to spelling variations, token-order swaps,
 * and common transliterations grounded in the actual 3,000-dish dataset.
 */
const CANONICAL_ALIASES: Record<string, string[]> = {
  "kadai paneer": [
    "kadai paneer",
    "paneer kadai",
    "kadhai paneer",
    "paneer kadhai",
    "karahi paneer",
    "paneer karahi",
  ],
  "paneer tikka": ["paneer tikka", "tikka paneer"],
  "paneer butter masala": ["paneer butter masala", "butter paneer", "paneer makhani"],
  "masala dosa": ["masala dosa", "dosa masala", "mysore masala dosa"],
  "chicken biryani": ["chicken biryani", "biryani chicken", "hyderabadi chicken biryani"],
  "veg biryani": ["veg biryani", "vegetable biryani", "paneer biryani"],
  "dal makhani": ["dal makhani", "daal makhani", "makhani dal"],
  "butter chicken": ["butter chicken", "murgh makhani", "chicken makhani"],
  "egg fried rice": ["egg fried rice", "fried rice egg", "anda fried rice"],
  "chole bhature": ["chole bhature", "chana bhature"],
  "pav bhaji": ["pav bhaji", "pao bhaji"],
};

/**
 * Common food-term typo replacements (applied token-by-token).
 */
const TYPO_MAP: Record<string, string> = {
  paner: "paneer",
  pannir: "paneer",
  panner: "paneer",
  biriyani: "biryani",
  briyani: "biryani",
  beriyani: "biryani",
  kadhai: "kadai",
  karahi: "kadai",
  dhosa: "dosa",
  chiken: "chicken",
  chikn: "chicken",
  makhni: "makhani",
  daal: "dal",
};

const REVERSE_ALIAS_LOOKUP = new Map<string, string>();
for (const [canonical, variants] of Object.entries(CANONICAL_ALIASES)) {
  for (const variant of variants) {
    REVERSE_ALIAS_LOOKUP.set(variant.toLowerCase(), canonical);
    const sorted = variant.toLowerCase().split(/\s+/).sort().join(" ");
    REVERSE_ALIAS_LOOKUP.set(sorted, canonical);
  }
}

export function normalizeText(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeFoodQuery(raw: string): NormalizedFoodQuery {
  const normalizedRaw = normalizeText(raw);
  const rawTokens = normalizedRaw.length > 0 ? normalizedRaw.split(" ") : [];
  const tokens = rawTokens.map((t) => TYPO_MAP[t] ?? t);
  const normalized = tokens.join(" ");
  const sortedTokenKey = [...tokens].sort().join(" ");

  const canonicalConcept =
    REVERSE_ALIAS_LOOKUP.get(normalized) ?? REVERSE_ALIAS_LOOKUP.get(sortedTokenKey) ?? null;

  const termSet = new Set<string>();
  if (normalized) termSet.add(normalized);
  if (normalizedRaw && normalizedRaw !== normalized) termSet.add(normalizedRaw);
  if (canonicalConcept) {
    termSet.add(canonicalConcept);
    for (const v of CANONICAL_ALIASES[canonicalConcept] ?? []) {
      termSet.add(v);
    }
  }

  return {
    original: raw,
    normalized,
    tokens,
    sortedTokenKey,
    canonicalConcept,
    expandedTerms: [...termSet],
  };
}

export function getAliasesForDishName(dishName: string): string[] {
  const base = normalizeText(dishName);
  const norm = normalizeFoodQuery(base);
  if (norm.canonicalConcept) {
    return CANONICAL_ALIASES[norm.canonicalConcept] ?? [];
  }
  const matches: string[] = [];
  for (const [canonical, variants] of Object.entries(CANONICAL_ALIASES)) {
    if (base.includes(canonical)) {
      matches.push(...variants);
    }
  }
  return [...new Set(matches)];
}

/**
 * Simple normalized character-bigram Dice coefficient for fast deterministic fuzzy scoring
 * alongside PostgreSQL pg_trgm.
 */
export function diceSimilarity(a: string, b: string): number {
  const s1 = normalizeText(a);
  const s2 = normalizeText(b);
  if (!s1 || !s2) return 0;
  if (s1 === s2) return 1;
  if (s1.length < 2 || s2.length < 2) return 0;

  const bigrams = new Map<string, number>();
  for (let i = 0; i < s1.length - 1; i++) {
    const bg = s1.slice(i, i + 2);
    bigrams.set(bg, (bigrams.get(bg) ?? 0) + 1);
  }

  let overlap = 0;
  for (let i = 0; i < s2.length - 1; i++) {
    const bg = s2.slice(i, i + 2);
    const count = bigrams.get(bg) ?? 0;
    if (count > 0) {
      overlap += 1;
      bigrams.set(bg, count - 1);
    }
  }

  return (2 * overlap) / (s1.length - 1 + s2.length - 1);
}
