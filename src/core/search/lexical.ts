export interface SearchItem {
  id: string;
  ref: string;
  number: number;
  chapter: number;
  text: string;
  norm: string;
}

export interface SearchMatch {
  id: string;
  ref: string;
  number: number;
  chapter: number;
  text: string;
  bookFile: string;
}

export interface LexicalSearchOptions {
  onBatch: (results: SearchMatch[], progress: { done: number; total: number }) => void;
  signal?: AbortSignal;
}

const SEARCH_BASE = "/data/rv1909/search";

// Cache de archivos descargados en memoria
const fileCache = new Map<string, SearchItem[]>();

export function clearSearchCache(): void {
  fileCache.clear();
}

export function normalizeQuery(q: string): string {
  return String(q ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

async function loadSearchFile(bookFile: string, signal?: AbortSignal): Promise<SearchItem[]> {
  const cached = fileCache.get(bookFile);
  if (cached) return cached;
  const resp = await fetch(`${SEARCH_BASE}/${bookFile}.json`, { signal });
  if (!resp.ok) throw new Error(`HTTP ${resp.status} cargando ${bookFile}.json`);
  const data = (await resp.json()) as SearchItem[];
  fileCache.set(bookFile, data);
  return data;
}

export async function searchLexical(
  query: string,
  { onBatch, signal }: LexicalSearchOptions
): Promise<SearchMatch[]> {
  const queryNorm = normalizeQuery(query);
  if (queryNorm.length < 2) {
    return [];
  }

  const bookFiles: string[] = [];
  for (let i = 1; i <= 66; i++) {
    bookFiles.push(String(i).padStart(2, "0"));
  }

  const accumulated: SearchMatch[] = [];
  const total = bookFiles.length;
  let done = 0;

  // Lotes de 6 en paralelo
  const batchSize = 6;
  for (let i = 0; i < bookFiles.length; i += batchSize) {
    if (signal?.aborted) break;
    const batch = bookFiles.slice(i, i + batchSize);
    const results = await Promise.all(
      batch.map(async (bf) => {
        if (signal?.aborted) return [];
        const items = await loadSearchFile(bf, signal);
        const matches: SearchMatch[] = [];
        for (const item of items) {
          if (item.norm.includes(queryNorm)) {
            matches.push({
              id: item.id,
              ref: item.ref,
              number: item.number,
              chapter: item.chapter,
              text: item.text,
              bookFile: bf,
            });
          }
        }
        return matches;
      })
    );
    if (signal?.aborted) break;
    for (const r of results) {
      accumulated.push(...r);
    }
    done += batch.length;
    onBatch([...accumulated], { done, total });
  }

  return accumulated;
}
