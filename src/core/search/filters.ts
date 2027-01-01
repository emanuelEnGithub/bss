/**
 * Filtros combinables y catálogo canónico de BSS.
 * El testamento se deriva del orden canónico del catálogo (39 libros AT, 27 NT),
 * nunca del nombre del libro.
 */
import type { SearchFilters, TestamentFilter } from "./types.ts";

export interface CatalogBook {
  file: string;
  bookName: string;
  chapters: number[];
}

export const OLD_TESTAMENT_BOOKS = 39;
export const NEW_TESTAMENT_BOOKS = 27;

/** Número de libro canónico (1..66) a partir del archivo "01".."66". */
export function bookOrdinal(bookFile: string): number {
  const n = parseInt(String(bookFile), 10);
  return Number.isFinite(n) ? n : 0;
}

/** Testamento según el orden canónico del catálogo de BSS. */
export function testamentOfBook(bookFile: string): "ot" | "nt" | null {
  const n = bookOrdinal(bookFile);
  if (n >= 1 && n <= OLD_TESTAMENT_BOOKS) return "ot";
  if (n > OLD_TESTAMENT_BOOKS && n <= OLD_TESTAMENT_BOOKS + NEW_TESTAMENT_BOOKS) return "nt";
  return null;
}

export function booksForTestament(books: CatalogBook[], testament: TestamentFilter): CatalogBook[] {
  if (testament === "all") return books.slice();
  return books.filter((b) => testamentOfBook(b.file) === testament);
}

export function chaptersForBook(books: CatalogBook[], bookFile: string | null): number[] {
  if (!bookFile) return [];
  return books.find((b) => b.file === bookFile)?.chapters.slice() ?? [];
}

export interface FilterDraft {
  testament: TestamentFilter;
  bookFile: string | null;
  chapter: number | null;
}

/**
 * Reconciliación de filtros dependientes:
 * - Al cambiar testamento, si el libro actual no pertenece, se limpia libro y capítulo.
 * - Al cambiar libro, si el capítulo no existe en el nuevo libro, se limpia el capítulo.
 * - Si no hay libro, el capítulo queda en null (selector deshabilitado).
 */
export function reconcileFilters(
  books: CatalogBook[],
  draft: FilterDraft,
  change: { testament?: TestamentFilter; bookFile?: string | null; chapter?: number | null }
): FilterDraft {
  let { testament, bookFile, chapter } = draft;
  if (change.testament !== undefined) testament = change.testament;
  if (change.bookFile !== undefined) bookFile = change.bookFile;
  if (change.chapter !== undefined) chapter = change.chapter;

  if (bookFile && testament !== "all" && testamentOfBook(bookFile) !== testament) {
    bookFile = null;
    chapter = null;
  }
  if (!bookFile) {
    chapter = null;
  } else if (chapter !== null) {
    const chapters = chaptersForBook(books, bookFile);
    if (!chapters.includes(chapter)) chapter = null;
    // Si el capítulo indicado no existe pero hay uno de 1..N fuera de rango, se limpia.
  }
  return { testament, bookFile, chapter };
}

export function matchesFilters(bookFile: string, chapter: number, filters: Pick<SearchFilters, "testament" | "bookFile" | "chapter">): boolean {
  if (filters.bookFile && bookFile !== filters.bookFile) return false;
  if (filters.chapter !== null && chapter !== filters.chapter) return false;
  if (filters.testament !== "all" && testamentOfBook(bookFile) !== filters.testament) return false;
  return true;
}

/** Filtra ids canónicos BBCCCVVV antes de cargar textos de versículos. */
export function idMatchesFilters(id: number, filters: Pick<SearchFilters, "testament" | "bookFile" | "chapter">): boolean {
  const bookFile = String(Math.floor(id / 1_000_000)).padStart(2, "0");
  const chapter = Math.floor(id / 1000) % 1000;
  return matchesFilters(bookFile, chapter, filters);
}
