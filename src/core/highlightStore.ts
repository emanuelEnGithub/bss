/**
 * Persistencia de resaltados por versículo en IndexedDB (almacén `highlights`
 * de la base `bbs-cache`) con caché en memoria para lectura síncrona.
 *
 * Cada registro guarda los intervalos `{ id, start, end, color }` de un
 * versículo identificado por (versionId, segmentId) y metadatos de
 * (bookFile, chapter). Migra sin perder datos los resaltados antiguos de
 * localStorage (`bss-highlights-v2` y `bss-phrase-marks-v1`): el versículo
 * completo pasa a [0, length] y las frases se aplican encima.
 */
import { STORE_HIGHLIGHTS, storeDelete, storeGetAll, storePut } from "./cache/idb.ts";
import {
  highlightsToRanges,
  migrateLegacyMarks,
  normalizeHighlights,
  normalizeRanges,
  rangesToHighlights,
  type Highlight,
  type HighlightRange,
} from "./highlights.ts";

export const HIGHLIGHTS_KEY = "bss-highlights-v2";
export const LEGACY_HIGHLIGHTS_KEY = "bss-phrase-marks-v1";
export const HIGHLIGHTS_MIGRATED_KEY = "bss-highlights-migrated-v3";

export interface HighlightRecord {
  key: string;
  versionId: string;
  bookFile?: string;
  chapter?: number;
  segmentId: string;
  ranges: HighlightRange[];
  updatedAt: number;
}

export interface HighlightMeta {
  bookFile?: string | null;
  chapter?: number | null;
}

export type HighlightStore = Record<string, Highlight[]>;

function getStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function parseObject(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const data = JSON.parse(raw);
    return data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const records = new Map<string, HighlightRecord>();
const failedKeys = new Set<string>();
let loaded = false;
let loadPromise: Promise<void> | null = null;
let writeChain: Promise<void> = Promise.resolve();

export function highlightKey(versionId: string, segmentId: string): string {
  return `${versionId}|${segmentId}`;
}

function readLegacyLocal(ls: Storage | null): Map<string, HighlightRange[]> {
  const out = new Map<string, HighlightRange[]>();
  if (!ls) return out;
  let v2: Record<string, unknown> = {};
  let legacy: Record<string, unknown> = {};
  try {
    v2 = parseObject(ls.getItem(HIGHLIGHTS_KEY));
    legacy = parseObject(ls.getItem(LEGACY_HIGHLIGHTS_KEY));
  } catch {
    /* sin almacenamiento */
  }
  for (const [key, value] of Object.entries(v2)) {
    if (!Array.isArray(value)) continue;
    const ranges = highlightsToRanges(normalizeHighlights(value));
    if (ranges.length) out.set(key, ranges);
  }
  for (const [key, value] of Object.entries(legacy)) {
    if (out.has(key)) continue;
    const ranges = highlightsToRanges(migrateLegacyMarks(value));
    if (ranges.length) out.set(key, ranges);
  }
  return out;
}

async function loadFromIdb(): Promise<void> {
  const stored = await storeGetAll<HighlightRecord>(STORE_HIGHLIGHTS);
  for (const raw of stored) {
    if (!raw || typeof raw !== "object" || typeof raw.key !== "string") continue;
    const ranges = normalizeRanges(raw.ranges);
    if (!ranges.length) continue;
    const record: HighlightRecord = {
      key: raw.key,
      versionId: String(raw.versionId || raw.key.split("|")[0] || ""),
      segmentId: String(raw.segmentId || raw.key.split("|").slice(1).join("|") || ""),
      ranges,
      updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now(),
    };
    if (typeof raw.bookFile === "string") record.bookFile = raw.bookFile;
    if (typeof raw.chapter === "number" && Number.isFinite(raw.chapter)) record.chapter = raw.chapter;
    records.set(record.key, record);
  }

  const ls = getStorage();
  let migrated = false;
  try {
    migrated = ls?.getItem(HIGHLIGHTS_MIGRATED_KEY) === "1";
  } catch {
    /* sin almacenamiento */
  }
  if (!migrated) {
    const legacy = readLegacyLocal(ls);
    const toPersist: HighlightRecord[] = [];
    for (const [key, ranges] of legacy) {
      if (records.has(key)) continue;
      const [versionId, ...rest] = key.split("|");
      const segmentId = rest.join("|");
      if (!versionId || !segmentId || !ranges.length) continue;
      const record: HighlightRecord = {
        key,
        versionId,
        segmentId,
        ranges,
        updatedAt: Date.now(),
      };
      records.set(key, record);
      toPersist.push(record);
    }
    let migratedOk = true;
    if (toPersist.length) {
      const results = await Promise.all(toPersist.map((record) => storePut(STORE_HIGHLIGHTS, record)));
      for (let i = 0; i < toPersist.length; i += 1) {
        if (!results[i]) {
          migratedOk = false;
          failedKeys.add(toPersist[i].key);
        }
      }
    }
    if (migratedOk) {
      try {
        ls?.setItem(HIGHLIGHTS_MIGRATED_KEY, "1");
      } catch {
        /* cuota o almacenamiento bloqueado */
      }
    }
  }
  loaded = true;
}

/** Carga los resaltados de IndexedDB y migra los antiguos de localStorage una sola vez. */
export function ensureHighlightsLoaded(): Promise<void> {
  if (loaded) return Promise.resolve();
  if (!loadPromise) {
    loadPromise = loadFromIdb().catch((err) => {
      console.error("No se pudieron cargar los resaltados:", err);
      loaded = true;
    });
  }
  return loadPromise;
}

export function isHighlightsLoaded(): boolean {
  return loaded;
}

function persistRecord(key: string, record: HighlightRecord | null): void {
  writeChain = writeChain
    .then(async () => {
      const ok = record
        ? await storePut(STORE_HIGHLIGHTS, record)
        : await storeDelete(STORE_HIGHLIGHTS, key);
      if (ok) failedKeys.delete(key);
      else failedKeys.add(key);
    })
    .catch(() => {
      failedKeys.add(key);
    });
}

/** true si alguna escritura de resaltados no se confirmó en IndexedDB. */
export function hasFailedHighlightWrites(): boolean {
  return failedKeys.size > 0;
}

/** Reintenta las escrituras de resaltados que fallaron; true si todas se confirman. */
export function retryFailedHighlightWrites(): Promise<boolean> {
  const keys = [...failedKeys];
  for (const key of keys) {
    const record = records.get(key) ?? null;
    persistRecord(key, record);
  }
  return writeChain.then(() => failedKeys.size === 0);
}

/** Intervalos guardados de un versículo (lectura síncrona desde memoria). */
export function loadHighlightRanges(versionId: string, segmentId: string): HighlightRange[] {
  const record = records.get(highlightKey(versionId, segmentId));
  return record ? record.ranges.map((r) => ({ ...r })) : [];
}

/** Guarda los intervalos de un versículo y los persiste en IndexedDB. */
export function saveHighlightRanges(
  versionId: string,
  segmentId: string,
  ranges: readonly HighlightRange[],
  meta: HighlightMeta = {}
): void {
  const clean = normalizeRanges(ranges);
  const key = highlightKey(versionId, segmentId);
  if (!clean.length) {
    if (records.delete(key)) persistRecord(key, null);
    return;
  }
  const prev = records.get(key);
  const record: HighlightRecord = {
    key,
    versionId,
    segmentId,
    ranges: clean,
    updatedAt: Date.now(),
  };
  const bookFile = meta.bookFile ?? prev?.bookFile;
  if (bookFile) record.bookFile = bookFile;
  const chapter = meta.chapter ?? prev?.chapter;
  if (typeof chapter === "number" && Number.isFinite(chapter)) record.chapter = chapter;
  records.set(key, record);
  persistRecord(key, record);
}

/* ---------- Compatibilidad con el modelo antiguo (versículo + frases) ---------- */

export function loadHighlightsFor(versionId: string, segmentId: string): Highlight[] {
  return rangesToHighlights(loadHighlightRanges(versionId, segmentId));
}

export function saveHighlightsFor(versionId: string, segmentId: string, marks: Highlight[]): void {
  saveHighlightRanges(versionId, segmentId, highlightsToRanges(marks));
}
