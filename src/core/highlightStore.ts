/**
 * Persistencia de resaltados: un array por versión + versículo.
 * Clave nueva `bss-highlights-v2`; migra sin perder las marcas antiguas de
 * `bss-phrase-marks-v1` (se conservan como respaldo). Si localStorage falla,
 * usa memoria para la sesión.
 */
import { normalizeHighlights, migrateLegacyMarks, type Highlight } from "./highlights.ts";

export const HIGHLIGHTS_KEY = "bss-highlights-v2";
export const LEGACY_HIGHLIGHTS_KEY = "bss-phrase-marks-v1";

export type HighlightStore = Record<string, Highlight[]>;

function getStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

let memory: HighlightStore = {};
let loaded = false;

function parseObject(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const data = JSON.parse(raw);
    return data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function persist(): void {
  const ls = getStorage();
  if (!ls) return;
  try {
    ls.setItem(HIGHLIGHTS_KEY, JSON.stringify(memory));
  } catch {
    /* cuota o almacenamiento bloqueado: sigue en memoria */
  }
}

function load(): HighlightStore {
  if (loaded) return memory;
  loaded = true;
  const ls = getStorage();
  let v2: Record<string, unknown> = {};
  let legacy: Record<string, unknown> = {};
  try {
    if (ls) {
      v2 = parseObject(ls.getItem(HIGHLIGHTS_KEY));
      legacy = parseObject(ls.getItem(LEGACY_HIGHLIGHTS_KEY));
    }
  } catch {
    /* sin almacenamiento */
  }
  const out: HighlightStore = {};
  for (const [key, value] of Object.entries(v2)) {
    if (Array.isArray(value)) out[key] = normalizeHighlights(value);
  }
  let migrated = false;
  for (const [key, value] of Object.entries(legacy)) {
    const old = migrateLegacyMarks(value);
    if (!old.length) continue;
    // Lo nuevo va primero: si ya existe el mismo rango, gana el de v2.
    out[key] = normalizeHighlights([...(out[key] || []), ...old]);
    migrated = true;
  }
  memory = out;
  if (migrated) persist();
  return memory;
}

export function highlightKey(versionId: string, segmentId: string): string {
  return `${versionId}|${segmentId}`;
}

export function loadHighlightsFor(versionId: string, segmentId: string): Highlight[] {
  const list = load()[highlightKey(versionId, segmentId)];
  return Array.isArray(list) ? list.slice() : [];
}

export function saveHighlightsFor(versionId: string, segmentId: string, marks: Highlight[]): void {
  const store = load();
  const key = highlightKey(versionId, segmentId);
  if (marks.length) store[key] = marks.slice();
  else delete store[key];
  persist();
}
