/**
 * Web Worker de búsqueda léxica RV1909 con índice invertido.
 *
 * Datos (utils/build-search-index.mjs):
 *   /data/rv1909/search/inv/{prefix}.json       token normalizado → [ids de versículos]
 *   /data/rv1909/search/verses/{bookFile}.json  [[id, ref, chapter, number, text], ...]
 *
 * - Una palabra: lookup directo en el shard de su prefijo; se unen las posting lists de los
 *   tokens que empiezan por la palabra (así «Espíritu» también encuentra «espíritus»).
 *   Solo se cargan los libros con resultados.
 * - Frase: se unen las posting lists por prefijo de cada token, se cruza desde la más corta
 *   y se verifica la frase normalizada en el texto normalizado (solo sobre esos candidatos).
 * Shards y versículos se cachean en memoria del worker y en IndexedDB; los libros con
 * candidatos se cargan en paralelo por tandas.
 */
import { idbGet, idbSet } from "../core/cache/idb.ts";
import { invPrefix, normalizeQuery, tokenizeNormalized } from "../core/search/text.ts";

// Respeta la base de la app (raíz o subruta) en lugar de asumir "/".
const BASE = new URL(`${import.meta.env.BASE_URL || "/"}data/rv1909/search`, self.location.origin).href.replace(/\/+$/, "");
const TOTAL_BOOKS = 66;
const MAX_BATCH = 60;
const BOOK_CONCURRENCY = 8;

interface VerseRow {
  id: number;
  ref: string;
  chapter: number;
  number: number;
  text: string;
}

interface SearchMatch {
  id: string;
  ref: string;
  number: number;
  chapter: number;
  text: string;
  bookFile: string;
}

const ctx = self as unknown as {
  postMessage: (msg: unknown) => void;
  onmessage: ((ev: MessageEvent) => void) | null;
};

const invMemory = new Map<string, Record<string, number[]> | null>();
const versesMemory = new Map<string, Map<number, VerseRow>>();

let currentJob = 0;
let currentController: AbortController | null = null;

function isAborted(jobId: number, signal: AbortSignal): boolean {
  return signal.aborted || jobId !== currentJob;
}

/**
 * Descarga un JSON y devuelve undefined si el recurso no existe. Algunos servidores
 * (preview de Vite, hosting SPA) responden 200 con index.html en rutas ausentes; en ese
 * caso el parseo falla y se trata como shard inexistente en vez de romper la búsqueda.
 */
async function fetchJsonMaybe<T>(url: string, signal: AbortSignal): Promise<T | undefined> {
  const res = await fetch(url, { signal });
  if (res.status === 404) return undefined;
  if (!res.ok) throw new Error(`HTTP ${res.status} cargando datos del buscador`);
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    return undefined;
  }
}

async function loadInvShard(prefix: string, signal: AbortSignal): Promise<Record<string, number[]> | null> {
  if (invMemory.has(prefix)) return invMemory.get(prefix) ?? null;
  const idbKey = `search:inv:${prefix}`;
  const stored = await idbGet<Record<string, number[]>>(idbKey);
  if (signal.aborted) throw new DOMException("Aborted", "AbortError");
  if (stored && typeof stored === "object" && !Array.isArray(stored)) {
    invMemory.set(prefix, stored);
    return stored;
  }
  const data = await fetchJsonMaybe<Record<string, number[]>>(
    `${BASE}/inv/${encodeURIComponent(prefix)}.json`,
    signal
  );
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    invMemory.set(prefix, null);
    return null;
  }
  invMemory.set(prefix, data);
  void idbSet(idbKey, data);
  return data;
}

async function loadVerses(bookFile: string, signal: AbortSignal): Promise<Map<number, VerseRow>> {
  const cached = versesMemory.get(bookFile);
  if (cached) return cached;
  const idbKey = `search:verses:${bookFile}`;
  let tuples = await idbGet<[number, string, number, number, string][]>(idbKey);
  if (signal.aborted) throw new DOMException("Aborted", "AbortError");
  if (!Array.isArray(tuples)) {
    const data = await fetchJsonMaybe<[number, string, number, number, string][]>(
      `${BASE}/verses/${encodeURIComponent(bookFile)}.json`,
      signal
    );
    tuples = Array.isArray(data) ? data : [];
    if (Array.isArray(data)) void idbSet(idbKey, tuples);
  }
  const map = new Map<number, VerseRow>();
  for (const t of tuples) {
    if (!Array.isArray(t)) continue;
    map.set(Number(t[0]), {
      id: Number(t[0]),
      ref: String(t[1] ?? ""),
      chapter: Number(t[2] ?? 0),
      number: Number(t[3] ?? 0),
      text: String(t[4] ?? ""),
    });
  }
  versesMemory.set(bookFile, map);
  return map;
}

/** El id numérico contiene libro(2), capítulo(3) y versículo(3): 100 + BB + CCC + VVV. */
function bookOfId(id: number): string {
  return String(id).slice(3, 5);
}

async function runSearch(jobId: number, rawQuery: string, signal: AbortSignal): Promise<void> {
  const qnorm = normalizeQuery(rawQuery);
  const tokens = tokenizeNormalized(qnorm);
  const post = (msg: Record<string, unknown>) => {
    if (!isAborted(jobId, signal)) ctx.postMessage({ ...msg, jobId });
  };

  if (qnorm.length < 2 || tokens.length === 0) {
    post({ type: "done", total: 0 });
    return;
  }

  // 1) Posting lists de cada token (un solo shard por prefijo de 2 caracteres).
  //    Se incluyen los tokens que empiezan por el token buscado (búsqueda por palabra).
  const uniqueTokens = [...new Set(tokens)];
  const lists = await Promise.all(
    uniqueTokens.map(async (token) => {
      const bucket = await loadInvShard(invPrefix(token), signal);
      const ids = new Set<number>();
      if (bucket) {
        for (const key of Object.keys(bucket)) {
          if (key.startsWith(token)) {
            for (const id of bucket[key]) ids.add(id);
          }
        }
      }
      return ids;
    })
  );
  if (isAborted(jobId, signal)) return;
  if (lists.some((l) => l.size === 0)) {
    post({ type: "done", total: 0 });
    return;
  }

  // 2) Candidatos: posting list directa (palabra) o intersección desde la más corta (frase).
  let candidates: number[];
  if (uniqueTokens.length === 1) {
    candidates = [...lists[0]];
  } else {
    let shortest = 0;
    for (let i = 1; i < lists.length; i++) {
      if (lists[i].size < lists[shortest].size) shortest = i;
    }
    const others = lists.filter((_, i) => i !== shortest);
    candidates = [...lists[shortest]].filter((id) => others.every((s) => s.has(id)));
  }
  candidates.sort((a, b) => a - b);
  if (candidates.length === 0) {
    post({ type: "done", total: 0 });
    return;
  }

  // 3) Agrupar por libro y cargar solo los libros con candidatos.
  const byBook = new Map<string, number[]>();
  for (const id of candidates) {
    const bf = bookOfId(id);
    const list = byBook.get(bf);
    if (list) list.push(id);
    else byBook.set(bf, [id]);
  }
  const isPhrase = uniqueTokens.length > 1;
  let done = 0;
  let total = 0;
  let pendingBatch: SearchMatch[] = [];
  const flush = (force: boolean) => {
    if (pendingBatch.length === 0) return;
    if (!force && pendingBatch.length < MAX_BATCH) return;
    post({ type: "batch", results: pendingBatch, progress: { done, total: TOTAL_BOOKS } });
    pendingBatch = [];
  };

  const entries = [...byBook.entries()].sort(([a], [b]) => a.localeCompare(b));
  for (let i = 0; i < entries.length; i += BOOK_CONCURRENCY) {
    if (isAborted(jobId, signal)) return;
    const chunk = entries.slice(i, i + BOOK_CONCURRENCY);
    // Carga en paralelo los libros de esta tanda (el worker no bloquea la UI).
    await Promise.all(chunk.map(([bookFile]) => loadVerses(bookFile, signal)));
    if (isAborted(jobId, signal)) return;
    for (const [bookFile, ids] of chunk) {
      const verses = versesMemory.get(bookFile);
      if (verses) {
        for (const id of ids) {
          const row = verses.get(id);
          if (!row) continue;
          if (isPhrase && !normalizeQuery(row.text).includes(qnorm)) continue;
          pendingBatch.push({
            id: String(id),
            ref: row.ref,
            number: row.number,
            chapter: row.chapter,
            text: row.text,
            bookFile,
          });
          total += 1;
          flush(false);
        }
      }
      done += 1;
    }
    flush(false);
  }
  flush(true);
  post({ type: "done", total, progress: { done: TOTAL_BOOKS, total: TOTAL_BOOKS } });
}

ctx.onmessage = (ev: MessageEvent) => {
  const msg = ev.data as { type?: string; jobId?: number; query?: string };
  if (!msg || typeof msg.jobId !== "number") return;
  if (msg.type === "search") {
    currentController?.abort();
    const ctrl = new AbortController();
    currentController = ctrl;
    currentJob = msg.jobId;
    runSearch(msg.jobId, String(msg.query ?? ""), ctrl.signal).catch((err) => {
      if (ctrl.signal.aborted || msg.jobId !== currentJob) return;
      ctx.postMessage({
        type: "error",
        jobId: msg.jobId,
        message: String((err as Error)?.message || err),
      });
    });
  } else if (msg.type === "cancel" && msg.jobId === currentJob) {
    currentController?.abort();
  }
};
