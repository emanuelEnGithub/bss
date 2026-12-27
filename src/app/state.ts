import { DEFAULT_VERSION_ID, type VersionInfo } from "../core/versionLoader.ts";

export type Segment = { id: string; ref: string; text: string; number: number };
export type BookEntry = { file: string; bookName: string; chapters: number[] };
export type ViewName = "home" | "lectura" | "buscador" | "vault";
export type SearchResult = {
  id: string;
  ref: string;
  number: number;
  chapter: number;
  text: string;
  bookFile: string;
};
export type ChatMessage = { role: "user" | "assistant"; text: string };

export const CORPUS_TITLE = "Reina Valera 1909";
export const LOAD_TIMEOUT_MS = 10000;

export const LAST_KEY = "study-suite-last-read";
export const ACTIVITY_KEY = "study-suite-activity";
export const THEME_KEY = "study-suite-theme";
export const FONT_KEY = "study-suite-fontsize";
export const VERSION_KEY = "study-suite-version";

export const FONT_MIN = 14;
export const FONT_MAX = 26;

export function storedVersionId(): string {
  try {
    return localStorage.getItem(VERSION_KEY) || DEFAULT_VERSION_ID;
  } catch {
    return DEFAULT_VERSION_ID;
  }
}

/** Estado global mutable de la app. Los módulos lo leen y escriben a través de este objeto. */
export const state = {
  books: [] as BookEntry[],
  booksPromise: null as Promise<BookEntry[]> | null,
  chapterCache: new Map<string, Segment[]>(),
  versions: [] as VersionInfo[],
  versionsPromise: null as Promise<VersionInfo[]> | null,
  currentVersionId: storedVersionId(),
  selectedBookFile: null as string | null,
  selectedChapter: null as number | null,
  selectedSegmentId: null as string | null,
  navPrev: null as { file: string; chapter: number } | null,
  navNext: null as { file: string; chapter: number } | null,
  lecturaCargada: false,
  currentView: "home" as ViewName,
  searchReturnView: "home" as ViewName,
  fontSize: 17,
  // Cambia cada vez que se pinta o se cierra la hoja inferior (invalida cargas asíncronas viejas).
  sheetToken: 0,
  searchQuery: "",
  searchResults: [] as SearchResult[],
  searchVisibleCount: 50,
  searchAbortController: null as AbortController | null,
  chatMessages: [
    {
      role: "assistant",
      text: "Hola. Soy el asistente de estudio en modo local. El Chat IA estará disponible cuando se conecte la API.",
    },
  ] as ChatMessage[],
  chooserBookName: "",
};

export type State = typeof state;
export type StateListener = (key: keyof State) => void;

const listeners = new Set<StateListener>();

export function subscribe(listener: StateListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function notifyState(key: keyof State): void {
  listeners.forEach((listener) => listener(key));
}

export function setCurrentView(name: ViewName): void {
  state.currentView = name;
  notifyState("currentView");
}

export function setCurrentVersionId(id: string): void {
  state.currentVersionId = id;
  notifyState("currentVersionId");
}

export function setSelectedSegmentId(id: string | null): void {
  state.selectedSegmentId = id;
  notifyState("selectedSegmentId");
}

export function bumpSheetToken(): number {
  state.sheetToken += 1;
  return state.sheetToken;
}
