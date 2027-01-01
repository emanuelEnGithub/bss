/**
 * Web Worker del buscador bíblico (índice por versión, índice invertido por prefijo).
 *
 * Datos generados por utils/build-search-index-v2.mjs:
 *   /data/search/{versionId}/inv/{prefijo}.json   token → [ids canónicos]
 *   /data/search/{versionId}/verses/{libro}.json  [[id, ref, chapter, number, text], ...]
 *
 * El worker solo descarga shards y versículos de los libros con candidatos;
 * la puntuación, deduplicación y filtros viven en src/core/search/engine.ts.
 */
import { idbGet, idbSet } from "../core/cache/idb.ts";
import { invPrefix } from "../core/search/text.ts";
import { executeSearch, type SearchRepository } from "../core/search/engine.ts";
import type { SearchPlan, VerseRow } from "../core/search/types.ts";

const BASE = new URL(
  `${import.meta.env.BASE_URL || "/"}data/search`,
  self.location.origin
).href.replace(/\/+$/, "");

const ctx = self as unknown as {
  postMessage: (msg: unknown) => void;
  onmessage: ((ev: MessageEvent) => void) | null;
};

const invMemory = new Map<string, Record<string, number[]> | null>();
const verseMemory = new Map<string, Map<number, VerseRow>>();
let currentJob = 0;

async function fetchJsonMaybe<T>(url: string, signal?: AbortSignal): Promise<T | undefined> {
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

async function loadInvShard(versionId: string, prefix: string): Promise<Record<string, number[]>> {
  const key = `${versionId}:${prefix}`;
  if (invMemory.has(key)) return invMemory.get(key) ?? {};
  const idbKey = `search2:inv:${key}`;
  const stored = await idbGet<Record<string, number[]>>(idbKey);
  if (stored && typeof stored === "object" && !Array.isArray(stored)) {
    invMemory.set(key, stored);
    return stored;
  }
  const data = await fetchJsonMaybe<Record<string, number[]>>(
    `${BASE}/${encodeURIComponent(versionId)}/inv/${encodeURIComponent(prefix)}.json`
  );
  const value = data && typeof data === "object" && !Array.isArray(data) ? data : {};
  invMemory.set(key, value);
  void idbSet(idbKey, value);
  return value;
}

function parseRows(tuples: unknown): Map<number, VerseRow> {
  const map = new Map<number, VerseRow>();
  if (!Array.isArray(tuples)) return map;
  for (const t of tuples) {
    if (!Array.isArray(t)) continue;
    const id = Number(t[0]);
    if (!Number.isFinite(id)) continue;
    map.set(id, {
      id,
      ref: String(t[1] ?? ""),
      chapter: Number(t[2] ?? 0),
      number: Number(t[3] ?? 0),
      text: String(t[4] ?? ""),
    });
  }
  return map;
}

async function loadVerses(versionId: string, bookFile: string): Promise<Map<number, VerseRow>> {
  const key = `${versionId}:${bookFile}`;
  const cached = verseMemory.get(key);
  if (cached) return cached;
  const idbKey = `search2:verses:${key}`;
  let tuples = await idbGet<unknown>(idbKey);
  if (!Array.isArray(tuples)) {
    tuples = await fetchJsonMaybe<unknown>(
      `${BASE}/${encodeURIComponent(versionId)}/verses/${encodeURIComponent(bookFile)}.json`
    );
    if (Array.isArray(tuples)) void idbSet(idbKey, tuples);
  }
  const map = parseRows(tuples);
  verseMemory.set(key, map);
  return map;
}

const repository: SearchRepository = {
  async getPostings(versionId, token) {
    const bucket = await loadInvShard(versionId, invPrefix(token));
    const ids = bucket[token];
    return Array.isArray(ids) ? ids : [];
  },
  getVerses: loadVerses,
};

async function runSearch(jobId: number, plan: SearchPlan): Promise<void> {
  const response = await executeSearch(plan, repository);
  if (jobId !== currentJob) return;
  ctx.postMessage({ type: "done", jobId, ...response });
}

ctx.onmessage = (ev: MessageEvent) => {
  const msg = ev.data as { type?: string; jobId?: number; plan?: SearchPlan };
  if (!msg || typeof msg.jobId !== "number") return;
  if (msg.type === "search" && msg.plan) {
    currentJob = msg.jobId;
    const jobId = msg.jobId;
    runSearch(jobId, msg.plan).catch((err) => {
      if (jobId !== currentJob) return;
      ctx.postMessage({
        type: "error",
        jobId,
        message: String((err as Error)?.message || err),
      });
    });
  } else if (msg.type === "cancel" && msg.jobId === currentJob) {
    currentJob = 0;
  }
};
