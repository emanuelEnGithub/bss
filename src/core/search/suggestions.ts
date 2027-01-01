/**
 * Predicciones en vivo a partir de estructuras ligeras precalculadas:
 * historial + léxico del corpus + lemas MCR. Sin búsquedas en todos los versículos.
 */
import { normalizeQuery } from "./text.ts";
import type { LexiconRow } from "./lexicon.ts";

export type SuggestionSource = "history" | "corpus" | "mcr";

export interface Suggestion {
  value: string;
  norm: string;
  source: SuggestionSource;
  score: number;
}

export interface SuggestionInput {
  prefix: string;
  /** Consultas recientes ordenadas de más reciente a más antigua. */
  history: string[];
  /** Léxico del corpus [[display, norm, freq]]. */
  corpus: LexiconRow[];
  /** Lemas normalizados de MCR del prefijo cargado. */
  mcrLemmas?: string[];
  limit?: number;
}

export const DEFAULT_SUGGESTION_LIMIT = 8;

/** Normaliza y ordena sugerencias por prefijo, con prioridad a historial y frecuencia. */
export function buildSuggestions(input: SuggestionInput): Suggestion[] {
  const prefix = normalizeQuery(input.prefix);
  if (prefix.length < 1) return [];
  const limit = input.limit ?? DEFAULT_SUGGESTION_LIMIT;
  const byNorm = new Map<string, Suggestion>();

  const add = (value: string, norm: string, source: SuggestionSource, score: number) => {
    if (!norm || !norm.startsWith(prefix)) return;
    const prev = byNorm.get(norm);
    if (!prev || score > prev.score) {
      // El texto visible prefiere formas con acentos procedentes del corpus/historial.
      const preferValue = prev && prev.source === "corpus" && source !== "corpus" ? prev.value : value;
      byNorm.set(norm, { value: preferValue, norm, source: score >= prev?.score! ? source : prev?.source ?? source, score });
    }
  };

  input.history.forEach((query, index) => {
    const norm = normalizeQuery(query);
    if (!norm) return;
    // Historial: máxima prioridad, ordenado por recencia.
    add(String(query).trim(), norm, "history", 1_000_000_000 + (input.history.length - index) * 1000);
  });

  for (const row of input.corpus) {
    if (!Array.isArray(row) || row.length < 3) continue;
    const [display, norm, freq] = row;
    if (!String(norm).startsWith(prefix)) continue;
    // Coincidencia exacta de prefijo completo y frecuencia del corpus.
    const exactBonus = norm === prefix ? 100_000 : 0;
    add(String(display), String(norm), "corpus", exactBonus + (Number(freq) || 0));
  }

  if (input.mcrLemmas) {
    for (const lemma of input.mcrLemmas) {
      if (!lemma.startsWith(prefix)) continue;
      add(lemma, lemma, "mcr", 1 + (lemma === prefix ? 500 : 0));
    }
  }

  return [...byNorm.values()]
    .sort((a, b) => b.score - a.score || a.norm.localeCompare(b.norm))
    .slice(0, limit);
}

/** Navegación por teclado del panel de sugerencias (índice -1 = campo). */
export function nextSuggestionIndex(current: number, delta: 1 | -1, count: number): number {
  if (count <= 0) return -1;
  if (delta === 1) return current >= count - 1 ? 0 : current + 1;
  return current <= 0 ? count - 1 : current - 1;
}
