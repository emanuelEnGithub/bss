/**
 * Motor de recuperación, puntuación y deduplicación.
 * Independiente del DOM y del worker: recibe un SearchPlan y un repositorio
 * de postings/versículos. Se usa en el worker y en las pruebas de integración.
 */
import {
  countTokenSequence,
  findTokenSequence,
  normalizeQuery,
  tokenizeNormalized,
} from "./text.ts";
import { idMatchesFilters } from "./filters.ts";
import { dedupeResults, dedupeTerms, rankResults } from "./results.ts";
import type {
  ExpandedTerm,
  MatchType,
  MatchedTerm,
  SearchPlan,
  SearchResponse,
  SearchResult,
  VerseRow,
} from "./types.ts";

export interface SearchRepository {
  /** Posting list exacta (token normalizado) de una versión. */
  getPostings(versionId: string, token: string): Promise<number[]>;
  /** Versículos de un libro de una versión, indexados por id canónico BBCCCVVV. */
  getVerses(versionId: string, bookFile: string): Promise<Map<number, VerseRow>>;
}

const DEFAULT_MAX_RESULTS = 600;
const KIND_PRIORITY: Record<string, number> = { original: 0, family: 1, synonym: 2 };

const MATCH_BASE: Record<MatchType, number> = {
  literal: 5000,
  exact: 4000,
  "all-terms": 3000,
  family: 2500,
  synonym: 1500,
  fragmented: 800,
};

function canonicalBookOfId(id: number): string {
  return String(Math.floor(id / 1_000_000)).padStart(2, "0");
}

function chapterOfId(id: number): number {
  return Math.floor(id / 1000) % 1000;
}

function verseOfId(id: number): number {
  return id % 1000;
}

/** Combinación de términos con prioridad (original > familia > sinónimo). */
export function mergePlanTerms(terms: ExpandedTerm[]): Map<string, ExpandedTerm> {
  const map = new Map<string, ExpandedTerm>();
  for (const t of terms) {
    if (!t.token) continue;
    const prev = map.get(t.token);
    if (!prev || (KIND_PRIORITY[t.kind] ?? 9) < (KIND_PRIORITY[prev.kind] ?? 9)) map.set(t.token, t);
  }
  return map;
}

interface Evaluated {
  result: Omit<SearchResult, "key">;
}

function evaluateVerse(
  plan: SearchPlan,
  versionId: string,
  row: VerseRow,
  matched: MatchedTerm[],
  words: string[],
  wordPositions: Map<string, number[]>
): Omit<SearchResult, "key"> | null {
  const bookFile = canonicalBookOfId(row.id);
  const chapter = chapterOfId(row.id);
  const verse = verseOfId(row.id);
  const literal = plan.literalTokens && plan.literalTokens.length > 1 ? plan.literalTokens : null;

  let literalHits = 0;
  if (literal) {
    literalHits = countTokenSequence(words, literal);
    if (literalHits === 0) return null;
  }

  if (matched.length === 0 && !literal) return null;

  const originalMatched = new Set<string>();
  const contentSourceMatched = new Set<string>();
  const content = new Set(plan.contentTokens);
  for (const m of matched) {
    if (m.kind === "original") {
      originalMatched.add(m.token);
      if (content.has(m.token)) contentSourceMatched.add(m.token);
      else if (plan.tokens.length === 1) contentSourceMatched.add(m.token);
    } else {
      const source = m.sourceToken || m.token;
      if (content.has(source) || plan.tokens.length === 1) contentSourceMatched.add(source);
    }
  }

  const isMultiWord = plan.tokens.length > 1;
  // Búsqueda fragmentada / multipalabra: mínimo de fragmentos con valor.
  if (isMultiWord && !literal) {
    const required = Math.max(1, plan.contentTokens.length || plan.tokens.length);
    const min = Math.min(plan.minMatches || 1, required);
    if (contentSourceMatched.size < min) return null;
  }

  // Clasificación y prioridad de la coincidencia.
  let matchType: MatchType;
  if (literal) {
    matchType = "literal";
  } else if (!isMultiWord) {
    if (originalMatched.size > 0) matchType = "exact";
    else if (matched.some((m) => m.kind === "family")) matchType = "family";
    else matchType = "synonym";
  } else {
    const required = Math.max(1, plan.contentTokens.length || plan.tokens.length);
    const originalContent = [...originalMatched].filter((t) => content.has(t) || plan.tokens.length === 1).length;
    if (originalContent >= required) {
      matchType = "all-terms";
    } else if (originalContent === 0 && matched.some((m) => m.kind === "family")) {
      matchType = "family";
    } else if (originalContent === 0 && matched.some((m) => m.kind === "synonym")) {
      matchType = "synonym";
    } else {
      matchType = "fragmented";
    }
  }

  let occurrences = 0;
  let familyCount = 0;
  let synonymCount = 0;
  const positions: number[] = [];
  for (const m of matched) {
    const pos = wordPositions.get(m.token) || [];
    occurrences += pos.length;
    if (pos.length > 0) {
      positions.push(pos[0]);
      for (const p of pos.slice(1)) positions.push(p);
    }
    if (m.kind === "family") familyCount += 1;
    if (m.kind === "synonym") synonymCount += 1;
  }
  if (literalHits > 0) occurrences += literalHits * literal!.length;

  let proximityBonus = 0;
  if (positions.length >= 2) {
    positions.sort((a, b) => a - b);
    let minSpan = positions[positions.length - 1] - positions[0];
    for (let i = 1; i < positions.length; i++) {
      const span = positions[i] - positions[i - 1];
      if (span < minSpan) minSpan = span;
    }
    proximityBonus = Math.max(0, 30 - minSpan) * 3;
  } else if (isMultiWord && matched.length >= 2) {
    proximityBonus = 10;
  }

  const score =
    MATCH_BASE[matchType] +
    originalMatched.size * 150 +
    familyCount * 80 +
    synonymCount * 50 +
    Math.min(occurrences, 20) * 5 +
    proximityBonus +
    (literal ? literalHits * 40 : 0);

  return {
    versionId,
    versionLabel: plan.versionLabels[versionId] || versionId,
    bookFile,
    bookName: plan.bookNames[bookFile] || row.ref.replace(/\s+\d+:\d+$/, "") || bookFile,
    chapter,
    verse,
    number: row.number,
    ref: row.ref,
    text: row.text,
    score,
    matchType,
    matchedTerms: dedupeTerms(matched),
  };
}

/**
 * Ejecuta un plan de búsqueda sobre todas las versiones seleccionadas.
 * Aplica los filtros antes de cargar los textos de los libros.
 */
export async function executeSearch(plan: SearchPlan, repo: SearchRepository): Promise<SearchResponse> {
  const maxResults = plan.maxResults ?? DEFAULT_MAX_RESULTS;
  const versionIds = [...new Set(plan.filters.versionIds)].filter(Boolean);
  const termMap = mergePlanTerms(plan.terms);
  const terms = [...termMap.values()];
  if (versionIds.length === 0 || terms.length === 0) {
    return { results: [], total: 0, truncated: false };
  }

  const literal =
    plan.literalTokens && plan.literalTokens.length > 1 ? plan.literalTokens : null;
  const all: SearchResult[] = [];

  for (const versionId of versionIds) {
    // 1) Postings de cada término.
    const uniqueTokens = [...new Set([...terms.map((t) => t.token), ...(literal || [])])];
    const postings = new Map<string, number[]>();
    await Promise.all(
      uniqueTokens.map(async (token) => {
        try {
          postings.set(token, await repo.getPostings(versionId, token));
        } catch {
          postings.set(token, []);
        }
      })
    );
    if (literal && literal.some((t) => (postings.get(t) || []).length === 0)) continue;

    // 2) Candidatos: intersección para frase literal; unión para el resto.
    /** id -> Set<termToken> */
    const candidateTokens = new Map<number, Set<string>>();
    if (literal) {
      const lists = literal.map((t) => postings.get(t) || []);
      const sets = lists.map((l) => new Set(l));
      let shortest = 0;
      for (let i = 1; i < lists.length; i++) if (lists[i].length < lists[shortest].length) shortest = i;
      for (const id of lists[shortest]) {
        if (!idMatchesFilters(id, plan.filters)) continue;
        let ok = true;
        for (let i = 0; i < sets.length; i++) {
          if (i === shortest) continue;
          if (!sets[i].has(id)) {
            ok = false;
            break;
          }
        }
        if (ok) candidateTokens.set(id, new Set(literal));
      }
    } else {
      for (const term of terms) {
        const list = postings.get(term.token) || [];
        for (const id of list) {
          if (!idMatchesFilters(id, plan.filters)) continue;
          let set = candidateTokens.get(id);
          if (!set) {
            set = new Set();
            candidateTokens.set(id, set);
          }
          set.add(term.token);
        }
      }
    }
    if (candidateTokens.size === 0) continue;

    // 3) Agrupar por libro y cargar solo los libros con candidatos.
    const byBook = new Map<string, number[]>();
    for (const id of candidateTokens.keys()) {
      const bf = canonicalBookOfId(id);
      const list = byBook.get(bf);
      if (list) list.push(id);
      else byBook.set(bf, [id]);
    }
    const books = [...byBook.keys()].sort();
    const CONCURRENCY = 6;
    for (let i = 0; i < books.length; i += CONCURRENCY) {
      const chunk = books.slice(i, i + CONCURRENCY);
      const loaded = await Promise.all(
        chunk.map(async (bf) => {
          try {
            return [bf, await repo.getVerses(versionId, bf)] as const;
          } catch {
            return [bf, new Map<number, VerseRow>()] as const;
          }
        })
      );
      for (const [bf, verses] of loaded) {
        for (const id of byBook.get(bf) || []) {
          const row = verses.get(id);
          if (!row) continue;
          const norm = normalizeQuery(row.text);
          const words = tokenizeNormalized(norm);
          const wordSet = new Set(words);
          const matchedTerms: MatchedTerm[] = [];
          const termTokens = candidateTokens.get(id) || new Set<string>();
          for (const token of termTokens) {
            if (!wordSet.has(token)) continue;
            const term = literal ? { token, kind: "original" as const } : termMap.get(token);
            if (!term) continue;
            matchedTerms.push({
              token,
              kind: term.kind,
              sourceToken: term.sourceToken,
              synsetId: term.synsetId,
              relation: term.relation,
              rule: term.rule,
            });
          }
          // Frase literal: los tokens de la frase cuentan como originales.
          if (literal) {
            for (const token of literal) {
              if (!matchedTerms.some((m) => m.token === token)) {
                matchedTerms.push({ token, kind: "original" });
              }
            }
          }
          // Posiciones de cada token coincidente en el versículo.
          const wordPositions = new Map<string, number[]>();
          for (let p = 0; p < words.length; p++) {
            const t = words[p];
            if (!termTokens.has(t) && !(literal && literal.includes(t))) continue;
            const arr = wordPositions.get(t);
            if (arr) arr.push(p);
            else wordPositions.set(t, [p]);
          }
          const evaluated = evaluateVerse(plan, versionId, row, matchedTerms, words, wordPositions);
          if (!evaluated) continue;
          all.push({
            ...evaluated,
            key: `${versionId}|${evaluated.bookFile}|${evaluated.chapter}|${evaluated.verse}`,
          });
        }
      }
    }
  }

  const unique = dedupeResults(all);
  const ranked = rankResults(unique);
  const total = ranked.length;
  const results = ranked.slice(0, maxResults);
  return { results, total, truncated: total > maxResults };
}
