/**
 * Puntuación auxiliar, deduplicación, agrupación canónica y resaltado seguro.
 */
import { tokenizeWithOffsets, findTokenSequence } from "./text.ts";
import { testamentOfBook, bookOrdinal, type CatalogBook } from "./filters.ts";
import type { MatchedTerm, SearchResult } from "./types.ts";

export function escapeHtmlSafe(value: string): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Orden canónico: libro (01..66), capítulo, versículo y versión. */
export function compareCanonical(a: SearchResult, b: SearchResult, versionOrder: string[] = []): number {
  const ba = bookOrdinal(a.bookFile);
  const bb = bookOrdinal(b.bookFile);
  if (ba !== bb) return ba - bb;
  if (a.chapter !== b.chapter) return a.chapter - b.chapter;
  if (a.verse !== b.verse) return a.verse - b.verse;
  const va = versionOrder.indexOf(a.versionId);
  const vb = versionOrder.indexOf(b.versionId);
  if (va !== -1 || vb !== -1) {
    if (va === -1) return 1;
    if (vb === -1) return -1;
    if (va !== vb) return va - vb;
  }
  return a.versionId.localeCompare(b.versionId);
}

/** Orden por relevancia (mayor puntuación primero) con desempate canónico. */
export function rankResults(results: SearchResult[], versionOrder: string[] = []): SearchResult[] {
  return results.slice().sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return compareCanonical(a, b, versionOrder);
  });
}

/**
 * Elimina duplicados por identidad versión|libro|capítulo|versículo.
 * Si dos coincidencias apuntan al mismo versículo, conserva la de mayor
 * puntuación y une los términos coincidentes.
 */
export function dedupeResults(results: SearchResult[]): SearchResult[] {
  const map = new Map<string, SearchResult>();
  for (const r of results) {
    const key = `${r.versionId}|${r.bookFile}|${r.chapter}|${r.verse}`;
    const prev = map.get(key);
    if (!prev) {
      map.set(key, { ...r, key, matchedTerms: dedupeTerms(r.matchedTerms) });
      continue;
    }
    const mergedTerms = dedupeTerms([...prev.matchedTerms, ...r.matchedTerms]);
    if (r.score > prev.score) {
      map.set(key, { ...r, key, matchedTerms: mergedTerms });
    } else {
      map.set(key, { ...prev, matchedTerms: mergedTerms });
    }
  }
  return [...map.values()];
}

export function dedupeTerms(terms: MatchedTerm[]): MatchedTerm[] {
  const seen = new Map<string, MatchedTerm>();
  const priority: Record<string, number> = { original: 0, family: 1, synonym: 2 };
  for (const t of terms) {
    const prev = seen.get(t.token);
    if (!prev || (priority[t.kind] ?? 9) < (priority[prev.kind] ?? 9)) seen.set(t.token, t);
  }
  return [...seen.values()];
}

export interface ResultGroupBook {
  bookFile: string;
  bookName: string;
  results: SearchResult[];
}

export interface ResultGroupTestament {
  testament: "ot" | "nt";
  title: string;
  books: ResultGroupBook[];
}

export const TESTAMENT_TITLES = {
  ot: "Antiguo Testamento",
  nt: "Nuevo Testamento",
} as const;

/**
 * Agrupa jerárquicamente: Antiguo Testamento → libro → capítulo/versículo,
 * y Nuevo Testamento → libro → capítulo/versículo. Libros en orden canónico y
 * versículos en orden numérico.
 */
export function groupResults(
  results: SearchResult[],
  books: CatalogBook[] = [],
  versionOrder: string[] = [],
  options: { preserveOrder?: boolean } = {}
): ResultGroupTestament[] {
  const catalog = new Map(books.map((b) => [b.file, b]));
  if (options.preserveOrder) {
    // Respeta el orden de entrada (p. ej. coincidencias relacionadas primero),
    // agrupando por testamento y libro en el orden en que aparecen.
    const tGroups = new Map<"ot" | "nt", Map<string, SearchResult[]>>();
    const tOrder: ("ot" | "nt")[] = [];
    for (const r of dedupeResults(results)) {
      const t = testamentOfBook(r.bookFile);
      if (!t) continue;
      let bookMap = tGroups.get(t);
      if (!bookMap) {
        bookMap = new Map();
        tGroups.set(t, bookMap);
        tOrder.push(t);
      }
      const list = bookMap.get(r.bookFile);
      if (list) list.push(r);
      else bookMap.set(r.bookFile, [r]);
    }
    const out: ResultGroupTestament[] = [];
    for (const t of tOrder) {
      const bookMap = tGroups.get(t)!;
      const groups: ResultGroupBook[] = [...bookMap.entries()].map(([file, list]) => ({
        bookFile: file,
        bookName: catalog.get(file)?.bookName || list[0]?.bookName || file,
        results: list,
      }));
      if (groups.length > 0) out.push({ testament: t, title: TESTAMENT_TITLES[t], books: groups });
    }
    return out;
  }
  const byTestament: Record<"ot" | "nt", Map<string, SearchResult[]>> = { ot: new Map(), nt: new Map() };
  for (const r of dedupeResults(results)) {
    const t = testamentOfBook(r.bookFile);
    if (!t) continue;
    const list = byTestament[t].get(r.bookFile);
    if (list) list.push(r);
    else byTestament[t].set(r.bookFile, [r]);
  }
  const out: ResultGroupTestament[] = [];
  for (const t of ["ot", "nt"] as const) {
    const bookMap = byTestament[t];
    const files = [...bookMap.keys()].sort((a, b) => bookOrdinal(a) - bookOrdinal(b));
    const groups: ResultGroupBook[] = files.map((file) => {
      const list = bookMap.get(file)!.slice().sort((a, b) => {
        if (a.chapter !== b.chapter) return a.chapter - b.chapter;
        if (a.verse !== b.verse) return a.verse - b.verse;
        return compareCanonical(a, b, versionOrder);
      });
      return {
        bookFile: file,
        bookName: catalog.get(file)?.bookName || list[0]?.bookName || file,
        results: list,
      };
    });
    if (groups.length > 0) out.push({ testament: t, title: TESTAMENT_TITLES[t], books: groups });
  }
  return out;
}

export interface HighlightSpan {
  start: number;
  end: number;
  kind: "original" | "synonym" | "family";
  text: string;
}

export interface HighlightResult {
  html: string;
  spans: HighlightSpan[];
}

const KIND_PRIORITY: Record<string, number> = { original: 0, family: 1, synonym: 2 };

/**
 * Calcula y renderiza el resaltado de coincidencias sobre el texto original.
 * - Solo resalta tokens completos normalizados (nunca prefijos accidentales).
 * - Escapa siempre el texto antes de insertar etiquetas (sin XSS).
 * - No altera el texto original.
 */
export function highlightVerse(
  text: string,
  matchedTerms: MatchedTerm[],
  literalTokens: string[] | null = null
): HighlightResult {
  const tokens = tokenizeWithOffsets(text);
  const kinds = new Map<string, "original" | "synonym" | "family">();
  for (const t of matchedTerms) {
    const prev = kinds.get(t.token);
    if (!prev || KIND_PRIORITY[t.kind] < KIND_PRIORITY[prev]) kinds.set(t.token, t.kind);
  }
  const rawSpans: HighlightSpan[] = [];
  // Frase literal: un único resaltado continuo sobre la secuencia exacta de tokens.
  if (literalTokens && literalTokens.length > 1) {
    const normTokens = tokens.map((t) => t.norm);
    const idx = findTokenSequence(normTokens, literalTokens);
    if (idx >= 0) {
      const first = tokens[idx];
      const last = tokens[idx + literalTokens.length - 1];
      rawSpans.push({ start: first.start, end: last.end, kind: "original", text: text.slice(first.start, last.end) });
    }
  } else {
    for (const t of tokens) {
      const kind = kinds.get(t.norm);
      if (!kind) continue;
      rawSpans.push({ start: t.start, end: t.end, kind, text: text.slice(t.start, t.end) });
    }
  }
  // Ordenar y eliminar solapamientos (prioridad: original > familia > sinónimo).
  rawSpans.sort((a, b) => a.start - b.start || KIND_PRIORITY[a.kind] - KIND_PRIORITY[b.kind] || b.end - a.end);
  const spans: HighlightSpan[] = [];
  for (const span of rawSpans) {
    const last = spans[spans.length - 1];
    if (last && span.start < last.end) {
      if (KIND_PRIORITY[span.kind] < KIND_PRIORITY[last.kind]) {
        // Sustituir solo si la prioridad es mayor y no rompe el orden.
        if (span.end >= last.end) {
          spans[spans.length - 1] = span;
        }
      }
      continue;
    }
    spans.push(span);
  }
  let html = "";
  let cursor = 0;
  for (const span of spans) {
    if (span.start > cursor) html += escapeHtmlSafe(text.slice(cursor, span.start));
    html += `<mark class="search-hl search-hl-${span.kind}">${escapeHtmlSafe(text.slice(span.start, span.end))}</mark>`;
    cursor = span.end;
  }
  if (cursor < text.length) html += escapeHtmlSafe(text.slice(cursor));
  return { html, spans };
}
