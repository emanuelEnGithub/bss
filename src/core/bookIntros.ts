/**
 * Introducciones de los libros (Wikipedia ES, CC BY-SA 4.0).
 * Datos generados por utils/build-book-intros.mjs:
 *   public/data/intros/books.json
 * Caché en memoria + IndexedDB.
 */
import { idbGet, idbSet } from "./cache/idb.ts";

export interface BookIntroImage {
  src: string;
  alt: string;
  caption?: string;
  credit?: string;
}

export interface BookIntro {
  title: string;
  extract: string;
  markdown?: string;
  url: string;
  license: string;
  images?: BookIntroImage[];
}

const URL = "/data/intros/books.json";
// v2: invalida cachés antiguas sin markdown ni imágenes.
const IDB_KEY = "intros:books:v2";

let memory: Record<string, BookIntro> | null = null;
let inflight: Promise<Record<string, BookIntro>> | null = null;

/** Vacía la caché en memoria de introducciones de libros. */
export function clearBookIntrosCache(): void {
  memory = null;
}

export async function loadBookIntros(): Promise<Record<string, BookIntro>> {
  if (memory) return memory;
  if (inflight) return inflight;
  inflight = (async () => {
    const stored = await idbGet<Record<string, BookIntro>>(IDB_KEY);
    if (stored && typeof stored === "object" && !Array.isArray(stored)) {
      memory = stored;
      return stored;
    }
    const res = await fetch(URL);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as Record<string, BookIntro>;
    const map = data && typeof data === "object" && !Array.isArray(data) ? data : {};
    memory = map;
    void idbSet(IDB_KEY, map);
    return map;
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}

export async function getBookIntro(bookFile: string): Promise<BookIntro | null> {
  try {
    const map = await loadBookIntros();
    return map[bookFile] || null;
  } catch {
    return null;
  }
}
