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

const tokenVariantsCache = new Map<string, Set<string>>();

function tokenVariants(token: string): Set<string> {
  const cached = tokenVariantsCache.get(token);
  if (cached) return cached;
  const out = new Set<string>();
  for (const v of simplePluralVariants(token)) {
    for (const w of simplePluralVariants(v)) out.add(w);
  }
  tokenVariantsCache.set(token, out);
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

interface PreparedDictionaryEntry {
  entry: DictionarySearchEntry;
  titleRaw: string;
  titleNorm: string;
  aliasesRaw: string[];
  aliasesNorm: string[];
  tokens: string[];
  tokenVariantSet: Set<string>;
  penalty: number;
}

interface PreparedDictionaryIndex {
  entries: PreparedDictionaryEntry[];
  byTitleRaw: Map<string, number[]>;
  byAliasRaw: Map<string, number[]>;
  byTitleNorm: Map<string, number[]>;
  byAliasNorm: Map<string, number[]>;
  byTokenVariant: Map<string, number[]>;
  tokenPostings: Map<string, number[]>;
  sortedTokens: string[];
  bySubstring3: Map<string, number[]>;
}

interface DictionaryQueryInfo {
  qRaw: string;
  qNorm: string;
  targetTokens: string[];
  tokenVariants: Set<string>[];
  simpleVariants: string[][];
}

const preparedIndexCache = new WeakMap<DictionarySearchEntry[], PreparedDictionaryIndex>();

function addPosting(map: Map<string, number[]>, key: string, index: number): void {
  const list = map.get(key);
  if (!list) {
    map.set(key, [index]);
    return;
  }
  if (list[list.length - 1] !== index) list.push(index);
}

function addSubstringPostings(map: Map<string, number[]>, text: string, index: number): void {
  if (text.length < 3) return;
  for (let i = 0; i <= text.length - 3; i++) {
    addPosting(map, text.slice(i, i + 3), index);
  }
}

function prepareDictionaryIndex(index: DictionarySearchEntry[]): PreparedDictionaryIndex {
  const prepared: PreparedDictionaryIndex = {
    entries: [],
    byTitleRaw: new Map(),
    byAliasRaw: new Map(),
    byTitleNorm: new Map(),
    byAliasNorm: new Map(),
    byTokenVariant: new Map(),
    tokenPostings: new Map(),
    sortedTokens: [],
    bySubstring3: new Map(),
  };
  for (let i = 0; i < index.length; i++) {
    const entry = index[i];
    const titleRaw = rawKey(entry.t);
    const titleNorm = entry.nt || normalizeDictionaryText(entry.t);
    const aliasesRaw = (entry.a || []).map(rawKey);
    const aliasesNorm = entry.na || (entry.a || []).map(normalizeDictionaryText).filter(Boolean);
    const tokens = tokensOfEntry(entry);
    const tokenVariantSet = new Set<string>();
    for (const token of tokens) {
      addPosting(prepared.tokenPostings, token, i);
      for (const variant of tokenVariants(token)) {
        tokenVariantSet.add(variant);
        addPosting(prepared.byTokenVariant, variant, i);
      }
    }
    addPosting(prepared.byTitleRaw, titleRaw, i);
    for (const alias of aliasesRaw) addPosting(prepared.byAliasRaw, alias, i);
    addPosting(prepared.byTitleNorm, titleNorm, i);
    for (const alias of aliasesNorm) {
      addPosting(prepared.byAliasNorm, alias, i);
      addSubstringPostings(prepared.bySubstring3, alias, i);
    }
    addSubstringPostings(prepared.bySubstring3, titleNorm, i);
    prepared.entries.push({
      entry,
      titleRaw,
      titleNorm,
      aliasesRaw,
      aliasesNorm,
      tokens,
      tokenVariantSet,
      penalty: typePenalty(entry.ty),
    });
  }
  prepared.sortedTokens = [...prepared.tokenPostings.keys()].sort();
  return prepared;
}

function prepareQuery(query: string): DictionaryQueryInfo | null {
  const qRaw = rawKey(query);
  const qNorm = normalizeDictionaryText(query);
  if (!qNorm) return null;
  const qTokens = tokenizeDictionaryText(qNorm);
  const significant = qTokens.filter((t) => !STOP_WORDS.has(t));
  const targetTokens = significant.length ? significant : qTokens;
  return {
    qRaw,
    qNorm,
    targetTokens,
    tokenVariants: targetTokens.map((token) => tokenVariants(token)),
    simpleVariants: targetTokens.map((token) => simplePluralVariants(token)),
  };
}

function collectCandidates(prepared: PreparedDictionaryIndex, q: DictionaryQueryInfo): number[] {
  const candidates = new Set<number>();
  const addPostings = (list: number[] | undefined): void => {
    if (!list) return;
    for (const idx of list) candidates.add(idx);
  };
  const addTokenPrefix = (prefix: string): void => {
    const tokens = prepared.sortedTokens;
    let lo = 0;
    let hi = tokens.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (tokens[mid] < prefix) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < tokens.length && tokens[i].startsWith(prefix); i++) {
      addPostings(prepared.tokenPostings.get(tokens[i]));
    }
  };
  addPostings(prepared.byTitleRaw.get(q.qRaw));
  addPostings(prepared.byAliasRaw.get(q.qRaw));
  addPostings(prepared.byTitleNorm.get(q.qNorm));
  addPostings(prepared.byAliasNorm.get(q.qNorm));
  if (q.qNorm.length >= 3) {
    addPostings(prepared.bySubstring3.get(q.qNorm.slice(0, 3)));
    addTokenPrefix(q.qNorm);
  }
  for (let i = 0; i < q.targetTokens.length; i++) {
    for (const variant of q.tokenVariants[i]) addPostings(prepared.byTokenVariant.get(variant));
    if (q.targetTokens[i].length >= 3) {
      for (const variant of q.simpleVariants[i]) addTokenPrefix(variant);
    }
  }
  return [...candidates].sort((a, b) => a - b);
}

function scorePreparedEntry(
  prepared: PreparedDictionaryEntry,
  q: DictionaryQueryInfo
): Omit<DictionarySearchResult, "id" | "title" | "type"> | null {
  let base = 0;
  let matchedBy: DictionarySearchResult["matchedBy"] = "partial";
  if (prepared.titleRaw === q.qRaw) {
    base = SCORES.canonicalExact;
    matchedBy = "title-exact";
  } else if (prepared.aliasesRaw.includes(q.qRaw)) {
    base = SCORES.aliasExact;
    matchedBy = "alias-exact";
  } else if (prepared.titleNorm === q.qNorm) {
    base = SCORES.normalizedTitleExact;
    matchedBy = "title-normalized";
  } else if (prepared.aliasesNorm.includes(q.qNorm)) {
    base = SCORES.normalizedAliasExact;
    matchedBy = "alias-normalized";
  } else {
    const targetTokens = q.targetTokens;
    const matched: string[] = [];
    for (let i = 0; i < targetTokens.length; i++) {
      let hit = false;
      for (const variant of q.tokenVariants[i]) {
        if (prepared.tokenVariantSet.has(variant)) {
          hit = true;
          break;
        }
      }
      if (hit) matched.push(targetTokens[i]);
    }
    const allTokensMatch = targetTokens.length > 0 && matched.length === targetTokens.length;
    if (allTokensMatch) {
      const startsWithQuery =
        prepared.titleNorm.startsWith(q.qNorm) || prepared.aliasesNorm.some((alias) => alias.startsWith(q.qNorm));
      let firstTokenMatches = false;
      if (targetTokens.length > 0 && prepared.tokens.length > 0) {
        const entryFirst = tokenVariants(prepared.tokens[0]);
        for (const variant of q.tokenVariants[0]) {
          if (entryFirst.has(variant)) {
            firstTokenMatches = true;
            break;
          }
        }
      }
      base = SCORES.multiToken + (startsWithQuery ? 6 : firstTokenMatches ? 3 : 0);
      matchedBy = "tokens";
    } else {
      const containsSubstring =
        q.qNorm.length >= 3 &&
        (prepared.titleNorm.includes(q.qNorm) ||
          prepared.aliasesNorm.some((alias) => alias.includes(q.qNorm)) ||
          prepared.tokens.some((et) => et.startsWith(q.qNorm)));
      let tokenMatch = false;
      for (let i = 0; i < targetTokens.length; i++) {
        const qt = targetTokens[i];
        if (qt.length >= 2) {
          for (const variant of q.tokenVariants[i]) {
            if (prepared.tokenVariantSet.has(variant)) {
              tokenMatch = true;
              break;
            }
          }
        }
        if (tokenMatch) break;
        if (qt.length >= 3) {
          for (const variant of q.simpleVariants[i]) {
            if (prepared.tokens.some((et) => et.startsWith(variant))) {
              tokenMatch = true;
              break;
            }
          }
        }
        if (tokenMatch) break;
      }
      if (!containsSubstring && !tokenMatch) return null;
      const covered = targetTokens.length ? matched.length / targetTokens.length : 0;
      const firstMatches = targetTokens.length > 0 && matched.some((m) => tokensEquivalent(m, targetTokens[0]));
      base = Math.min(SCORES.multiToken - 1, Math.round(SCORES.partial + covered * 12 + (firstMatches ? 8 : 0)));
      matchedBy = "partial";
    }
  }
  return { score: base - prepared.penalty, matchedBy, target: prepared.entry.tg };
}

/** Busca por relevancia. Determinista; el índice preparado se cachea por array. */
export function searchDictionary(
  index: DictionarySearchEntry[],
  query: string,
  options: DictionarySearchOptions = {}
): DictionarySearchResult[] {
  const q = String(query ?? "").trim();
  if (!q) return [];
  const limit = options.limit ?? 50;
  const qInfo = prepareQuery(q);
  if (!qInfo) return [];
  let prepared = preparedIndexCache.get(index);
  if (!prepared) {
    prepared = prepareDictionaryIndex(index);
    preparedIndexCache.set(index, prepared);
  }
  const candidates = collectCandidates(prepared, qInfo);
  const scored: Array<{ result: DictionarySearchResult; index: number; titleStarts: number }> = [];
  for (const idx of candidates) {
    const preparedEntry = prepared.entries[idx];
    const scoredEntry = scorePreparedEntry(preparedEntry, qInfo);
    if (!scoredEntry || scoredEntry.score <= 0) continue;
    scored.push({
      result: {
        id: preparedEntry.entry.id,
        title: preparedEntry.entry.t,
        type: preparedEntry.entry.ty,
        score: scoredEntry.score,
        matchedBy: scoredEntry.matchedBy,
        target: scoredEntry.target,
      },
      index: idx,
      titleStarts: normalizeDictionaryText(preparedEntry.entry.t).startsWith(qInfo.qNorm) ? 1 : 0,
    });
  }
  scored.sort((a, b) => {
    if (b.result.score !== a.result.score) return b.result.score - a.result.score;
    if (b.titleStarts !== a.titleStarts) return b.titleStarts - a.titleStarts;
    const cmp = a.result.title.localeCompare(b.result.title, "es", { sensitivity: "base" });
    if (cmp !== 0) return cmp;
    return a.index - b.index;
  });
  return scored.slice(0, limit).map((x) => x.result);
}

/** ¿La palabra seleccionada es una sola palabra (sin frases ni espacios)? */
export function isSingleWordSelection(text: string): boolean {
  const clean = String(text ?? "").trim();
  if (!clean) return false;
  if (/\s/.test(clean)) return false;
  return /^[\p{L}\p{M}]+(?:['’\-][\p{L}\p{M}]+)*$/u.test(clean);
}
