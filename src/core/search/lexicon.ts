/**
 * Léxico ligero del corpus (sugerencias y frecuencia para elegir sentido MCR).
 * Formato de lexicon.json: [[display, normalizado, frecuencia], ...].
 */
export type LexiconRow = [display: string, norm: string, freq: number];

export interface LexiconData {
  rows: LexiconRow[];
  freq: Record<string, number>;
  display: Map<string, string>;
}

export function createLexicon(rows: LexiconRow[]): LexiconData {
  const freq: Record<string, number> = {};
  const display = new Map<string, string>();
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 3) continue;
    const [disp, norm, count] = row;
    freq[norm] = Number(count) || 0;
    if (!display.has(norm)) display.set(norm, String(disp));
  }
  return { rows, freq, display };
}

const BASE = () =>
  new URL(`${import.meta.env.BASE_URL || "/"}data/search/`, self.location.origin).href.replace(/\/$/, "");

let lexiconPromise: Promise<LexiconData> | null = null;

/** Carga perezosa y única del léxico de sugerencias (1 archivo compacto). */
export function loadLexicon(): Promise<LexiconData> {
  if (lexiconPromise) return lexiconPromise;
  lexiconPromise = fetch(`${BASE()}/lexicon.json`)
    .then(async (res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status} cargando léxico`);
      const data = (await res.json()) as LexiconRow[];
      if (!Array.isArray(data)) throw new Error("Léxico inválido");
      return createLexicon(data);
    })
    .catch((err) => {
      lexiconPromise = null;
      throw err;
    });
  return lexiconPromise;
}

export function clearLexiconCache(): void {
  lexiconPromise = null;
}
