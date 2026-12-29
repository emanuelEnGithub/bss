/**
 * Carga de capítulos de las versiones bíblicas en español.
 * - RV1909 sigue usando src/core/rv1909Loader.ts (su propio índice y caché).
 * - Las versiones nuevas (RV1865, Oso1569, VBL, BLM, BES) se sirven desde
 *   /data/versions/{id}/{libro}/{capitulo}.json y se cachean en IndexedDB.
 */
import type { Segment } from "./types";
import { idbGet, idbSet } from "./cache/idb.ts";
import { loadRV1909Chapter } from "./rv1909Loader.ts";

export type Complexity = "simple" | "comun" | "compleja";

export interface VersionInfo {
  id: string;
  name: string;
  shortName: string;
  year: number;
  license: string;
  complexity: Complexity;
  source?: string;
}

export const DEFAULT_VERSION_ID = "rv1909";

/** Error cuando una versión no tiene datos para el capítulo solicitado. */
export class VersionUnavailableError extends Error {
  constructor() {
    super("Versión no disponible para este capítulo");
    this.name = "VersionUnavailableError";
  }
}

const BASE = "/data/versions";
const MANIFEST_KEY = "versions:manifest";
const CHAPTER_PREFIX = "version:ch:";

const RV1909_INFO: VersionInfo = {
  id: DEFAULT_VERSION_ID,
  name: "Reina Valera 1909",
  shortName: "RV1909",
  year: 1909,
  license: "Dominio público",
  complexity: "compleja",
};

let manifestMemory: VersionInfo[] | null = null;

/** Vacía la caché en memoria del manifiesto de versiones. */
export function clearVersionCache(): void {
  manifestMemory = null;
}

/** Lista de versiones: RV1909 + manifest.json, ordenada por año. */
export async function loadVersions(): Promise<VersionInfo[]> {
  if (manifestMemory) return manifestMemory;

  const stored = await idbGet<VersionInfo[]>(MANIFEST_KEY);
  if (Array.isArray(stored) && stored.length > 1) {
    manifestMemory = stored;
    return stored;
  }

  const resp = await fetch(`${BASE}/manifest.json`);
  if (!resp.ok) throw new Error(`HTTP ${resp.status} cargando el manifiesto`);
  const data = (await resp.json()) as { versions?: Omit<VersionInfo, never>[] };
  const extra = Array.isArray(data?.versions) ? data.versions : [];
  const list = [RV1909_INFO, ...extra.map((v) => ({ ...v }))].sort((a, b) => a.year - b.year);

  manifestMemory = list;
  void idbSet(MANIFEST_KEY, list);
  return list;
}

/** Segmentos de un capítulo en la versión indicada (con caché en memoria fuera). */
export async function loadVersionChapter(
  versionId: string,
  bookFile: string,
  chapter: number
): Promise<Segment[]> {
  if (versionId === DEFAULT_VERSION_ID) return loadRV1909Chapter(bookFile, chapter);

  const key = `${CHAPTER_PREFIX}${versionId}:${bookFile}_${chapter}`;
  const stored = await idbGet<Segment[]>(key);
  if (Array.isArray(stored) && stored.length > 0) return stored;

  const resp = await fetch(`${BASE}/${versionId}/${bookFile}/${chapter}.json`);
  if (!resp.ok) throw new VersionUnavailableError();
  // El servidor puede devolver index.html (200) en rutas ausentes: validar el JSON.
  let segments: Segment[];
  try {
    const text = await resp.text();
    segments = JSON.parse(text) as Segment[];
  } catch {
    throw new VersionUnavailableError();
  }
  if (!Array.isArray(segments)) throw new VersionUnavailableError();

  void idbSet(key, segments);
  return segments;
}
