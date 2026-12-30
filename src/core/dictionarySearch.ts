/**
 * Motor de búsqueda local del Diccionario bíblico (Aquifer, español).
 * Funciones puras: se usan en la app y en los tests sin DOM ni red.
 */

export type DictionaryEntryType = "complete" | "brief" | "pure-remission" | "bridge";

export interface DictionarySearchEntry {
  id: string;
  t: string;
  nt: string;
  a?: string[];
  na?: string[];
  ty: DictionaryEntryType;
  tg?: string;
}

export interface DictionarySearchResult {
  id: string;
  title: string;
  type: DictionaryEntryType;
  score: number;
  matchedBy: "title-exact" | "alias-exact" | "title-normalized" | "alias-normalized" | "tokens" | "partial";
  target?: string;
}

export interface DictionarySearchOptions {
  limit?: number;
}

const STOP_WORDS = new Set([
  "de", "del", "la", "el", "los", "las", "y", "e", "o", "u", "en", "a", "al", "un", "una",
  "por", "para", "con", "sin", "lo", "su", "sus", "que",
]);

export const SCORES = {
  canonicalExact: 100,
  aliasExact: 95,
  normalizedTitleExact: 90,
  normalizedAliasExact: 85,
  multiToken: 70,
  partial: 40,
} as const;

export function normalizeDictionaryText(value: string): string {
  return String(value ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function tokenizeDictionaryText(normalized: string): string[] {
  return normalized ? normalized.split(" ").filter(Boolean) : [];
}

/** Variantes de plural sencillo en español (sin stemming agresivo). */
export function simplePluralVariants(token: string): string[] {
  const out = new Set<string>([token]);
  if (token.length > 3 && token.endsWith("s")) {
    out.add(token.slice(0, -1));
  }
  if (token.length > 4 && token.endsWith("es")) {
    out.add(token.slice(0, -2));
  }
  if (token.length > 4 && token.endsWith("ces")) {
    out.add(`${token.slice(0, -3)}z`);
  }
  return [...out];
}

function tokenVariants(token: string): Set<string> {
  const out = new Set<string>();
  for (const v of simplePluralVariants(token)) {
    for (const w of simplePluralVariants(v)) out.add(w);
  }
  return out;
}

function tokensEquivalent(a: string, b: string): boolean {
  if (a === b) return true;
  const va = tokenVariants(a);
  for (const x of tokenVariants(b)) if (va.has(x)) return true;
  return false;
}

const tokenCache = new WeakMap<DictionarySearchEntry, string[]>();
function tokensOfEntry(entry: DictionarySearchEntry): string[] {
  const cached = tokenCache.get(entry);
  if (cached) return cached;
  const all = new Set<string>();
  for (const token of tokenizeDictionaryText(entry.nt || normalizeDictionaryText(entry.t))) all.add(token);
  for (const alias of entry.na || []) {
    for (const token of tokenizeDictionaryText(alias)) all.add(token);
  }
  const result = [...all];
  tokenCache.set(entry, result);
  return result;
}

function rawKey(value: string): string {
  return String(value ?? "").toLowerCase().replace(/\s+/g, " ").trim();
}

function typePenalty(type: DictionaryEntryType): number {
  if (type === "pure-remission") return 15;
  if (type === "bridge") return 5;
  return 0;
}

export function scoreDictionaryEntry(entry: DictionarySearchEntry, query: string): Omit<DictionarySearchResult, "id" | "title" | "type"> & { score: number } | null {
  const qRaw = rawKey(query);
  const qNorm = normalizeDictionaryText(query);
  if (!qNorm) return null;
  const titleRaw = rawKey(entry.t);
  const titleNorm = entry.nt || normalizeDictionaryText(entry.t);
  const aliasesRaw = (entry.a || []).map(rawKey);
  const aliasesNorm = entry.na || (entry.a || []).map(normalizeDictionaryText).filter(Boolean);

  let base = 0;
  let matchedBy: DictionarySearchResult["matchedBy"] = "partial";

  if (titleRaw === qRaw) {
    base = SCORES.canonicalExact;
    matchedBy = "title-exact";
  } else if (aliasesRaw.includes(qRaw)) {
    base = SCORES.aliasExact;
    matchedBy = "alias-exact";
  } else if (titleNorm === qNorm) {
    base = SCORES.normalizedTitleExact;
    matchedBy = "title-normalized";
  } else if (aliasesNorm.includes(qNorm)) {
    base = SCORES.normalizedAliasExact;
    matchedBy = "alias-normalized";
  } else {
    const qTokens = tokenizeDictionaryText(qNorm);
    const significant = qTokens.filter((t) => !STOP_WORDS.has(t));
    const targetTokens = significant.length ? significant : qTokens;
    const entryTokens = tokensOfEntry(entry);
    const matched = targetTokens.filter((qt) => entryTokens.some((et) => tokensEquivalent(qt, et)));
    const allTokensMatch = targetTokens.length > 0 && matched.length === targetTokens.length;

    if (allTokensMatch) {
      // Preferir títulos que empiezan por la consulta (p. ej. «Pablo» antes que «Apocalipsis de Pablo»).
      const startsWithQuery = titleNorm.startsWith(qNorm) || aliasesNorm.some((alias) => alias.startsWith(qNorm));
      const firstTokenMatches = targetTokens.length > 0 && tokensEquivalent(targetTokens[0], entryTokens[0] || "");
      base = SCORES.multiToken + (startsWithQuery ? 6 : firstTokenMatches ? 3 : 0);
      matchedBy = "tokens";
    } else {
      // Coincidencia parcial: subcadena normalizada (3+ caracteres) o alguno de los tokens significativos.
      const containsSubstring =
        qNorm.length >= 3 &&
        (titleNorm.includes(qNorm) || aliasesNorm.some((alias) => alias.includes(qNorm)) || entryTokens.some((et) => et.startsWith(qNorm)));
      let tokenMatch = false;
      for (const qt of targetTokens) {
        if ((qt.length >= 2 && entryTokens.some((et) => tokensEquivalent(qt, et))) || etStarts(entryTokens, qt)) {
          tokenMatch = true;
          break;
        }
      }
      if (!containsSubstring && !tokenMatch) return null;
      const covered = targetTokens.length ? matched.length / targetTokens.length : 0;
      const firstMatches = targetTokens.length > 0 && matched.some((m) => tokensEquivalent(m, targetTokens[0]));
      base = Math.min(SCORES.multiToken - 1, Math.round(SCORES.partial + covered * 12 + (firstMatches ? 8 : 0)));
      matchedBy = "partial";
    }
  }

  const score = base - typePenalty(entry.ty);
  return { score, matchedBy, target: entry.tg };
}

function etStarts(entryTokens: string[], qt: string): boolean {
  if (qt.length < 3) return false;
  const variants = simplePluralVariants(qt);
  return entryTokens.some((et) => variants.some((v) => et.startsWith(v)));
}

/** Busca por relevancia. Determinista y sin estado. */
export function searchDictionary(
  index: DictionarySearchEntry[],
  query: string,
  options: DictionarySearchOptions = {}
): DictionarySearchResult[] {
  const q = String(query ?? "").trim();
  if (!q) return [];
  const limit = options.limit ?? 50;
  const results: DictionarySearchResult[] = [];
  for (const entry of index) {
    const scored = scoreDictionaryEntry(entry, q);
    if (!scored || scored.score <= 0) continue;
    results.push({
      id: entry.id,
      title: entry.t,
      type: entry.ty,
      score: scored.score,
      matchedBy: scored.matchedBy,
      target: scored.target,
    });
  }
  const qNorm = normalizeDictionaryText(q);
  results.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const aStarts = normalizeDictionaryText(a.title).startsWith(qNorm) ? 1 : 0;
    const bStarts = normalizeDictionaryText(b.title).startsWith(qNorm) ? 1 : 0;
    if (bStarts !== aStarts) return bStarts - aStarts;
    return a.title.localeCompare(b.title, "es", { sensitivity: "base" });
  });
  return results.slice(0, limit);
}

/** ¿La palabra seleccionada es una sola palabra (sin frases ni espacios)? */
export function isSingleWordSelection(text: string): boolean {
  const clean = String(text ?? "").trim();
  if (!clean) return false;
  if (/\s/.test(clean)) return false;
  return /^[\p{L}\p{M}]+(?:['’\-][\p{L}\p{M}]+)*$/u.test(clean);
}
