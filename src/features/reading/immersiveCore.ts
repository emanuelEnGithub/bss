import type { BookEntry } from "../../app/state.ts";

/** Lógica pura del modo Lectura inmersiva (sin DOM): navegación, gestos, zoom y sesión. */

export interface ChapterRef {
  file: string;
  chapter: number;
}

export type ImmersiveEdge = "start" | "end";
export type ImmersiveZone = "prev" | "center" | "next";
export type ImmersiveStep = -1 | 1;

export type ImmersiveStepResult =
  | { kind: "navigate"; target: ChapterRef; edge: null }
  | { kind: "edge"; target: null; edge: ImmersiveEdge };

export interface ImmersiveExitResult {
  chapter: ChapterRef;
  navigated: boolean;
  /** Sin navegación, Lectura normal conserva su scroll y su versículo seleccionado. */
  preserveReadingPosition: boolean;
}

export const IMMERSIVE_FONT_KEY = "study-suite-immersive-fontsize";
export const IMMERSIVE_FONT_MIN = 16;
export const IMMERSIVE_FONT_MAX = 40;
export const IMMERSIVE_FONT_DEFAULT = 20;
export const IMMERSIVE_FONT_STEP = 2;

/** Porcentaje del ancho en cada borde para capítulo anterior/siguiente; el resto es centro. */
export const IMMERSIVE_TAP_EDGE_RATIO = 0.3;
export const IMMERSIVE_SWIPE_MIN_PX = 60;
export const IMMERSIVE_SWIPE_MAX_OFF_AXIS_PX = 80;
export const IMMERSIVE_TAP_MAX_PX = 12;

export interface FontStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** Capítulo anterior/siguiente respetando los límites del canon (null en Génesis 1 y Apocalipsis 22). */
export function stepChapter(
  books: readonly BookEntry[],
  file: string,
  chapter: number,
  dir: ImmersiveStep
): ChapterRef | null {
  const idx = books.findIndex((b) => b.file === file);
  if (idx < 0) return null;
  const book = books[idx];
  const chIdx = book.chapters.indexOf(chapter);
  if (chIdx < 0) return null;
  if (dir > 0) {
    if (chIdx < book.chapters.length - 1) return { file, chapter: book.chapters[chIdx + 1] };
    const nextBook = books[idx + 1];
    return nextBook && nextBook.chapters.length
      ? { file: nextBook.file, chapter: nextBook.chapters[0] }
      : null;
  }
  if (chIdx > 0) return { file, chapter: book.chapters[chIdx - 1] };
  const prevBook = books[idx - 1];
  return prevBook && prevBook.chapters.length
    ? { file: prevBook.file, chapter: prevBook.chapters[prevBook.chapters.length - 1] }
    : null;
}

/** Aviso breve al intentar salir del canon (Génesis 1 hacia atrás o Apocalipsis 22 hacia delante). */
export function boundaryMessage(
  books: readonly BookEntry[],
  file: string,
  chapter: number,
  dir: ImmersiveStep
): string {
  const name = books.find((b) => b.file === file)?.bookName;
  if (name) return `Ya estás en ${name} ${chapter}`;
  return dir > 0 ? "No hay capítulo siguiente" : "No hay capítulo anterior";
}

/** Zona del toque: borde izquierdo anterior, centro capa de UI, borde derecho siguiente. */
export function tapZone(x: number, width: number): ImmersiveZone {
  if (!(width > 0) || !Number.isFinite(x)) return "center";
  const ratio = x / width;
  if (ratio < IMMERSIVE_TAP_EDGE_RATIO) return "prev";
  if (ratio > 1 - IMMERSIVE_TAP_EDGE_RATIO) return "next";
  return "center";
}

/** Swipe horizontal: izquierda (dx < 0) = siguiente (+1), derecha (dx > 0) = anterior (-1). */
export function swipeDirection(dx: number, dy: number): -1 | 0 | 1 {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ax < IMMERSIVE_SWIPE_MIN_PX) return 0;
  if (ax < ay * 1.5) return 0;
  if (ay > IMMERSIVE_SWIPE_MAX_OFF_AXIS_PX) return 0;
  return dx < 0 ? 1 : -1;
}

export function clampImmersiveFont(px: number): number {
  if (!Number.isFinite(px)) return IMMERSIVE_FONT_DEFAULT;
  return Math.max(IMMERSIVE_FONT_MIN, Math.min(IMMERSIVE_FONT_MAX, Math.round(px)));
}

export function parseImmersiveFont(raw: string | null | undefined): number {
  const parsed = parseInt(String(raw ?? ""), 10);
  return clampImmersiveFont(Number.isFinite(parsed) ? parsed : IMMERSIVE_FONT_DEFAULT);
}

export function stepFontSize(current: number, delta: number): number {
  return clampImmersiveFont(current + delta);
}

export function pinchFontSize(startFont: number, startDistance: number, currentDistance: number): number {
  if (!Number.isFinite(startFont)) return IMMERSIVE_FONT_DEFAULT;
  if (!Number.isFinite(startDistance) || startDistance <= 0) return clampImmersiveFont(startFont);
  if (!Number.isFinite(currentDistance) || currentDistance <= 0) return clampImmersiveFont(startFont);
  return clampImmersiveFont(startFont * (currentDistance / startDistance));
}

export function loadImmersiveFont(storage?: FontStorage | null): number {
  if (!storage) return IMMERSIVE_FONT_DEFAULT;
  try {
    return parseImmersiveFont(storage.getItem(IMMERSIVE_FONT_KEY));
  } catch {
    return IMMERSIVE_FONT_DEFAULT;
  }
}

export function saveImmersiveFont(px: number, storage?: FontStorage | null): number {
  const clamped = clampImmersiveFont(px);
  if (storage) {
    try {
      storage.setItem(IMMERSIVE_FONT_KEY, String(clamped));
    } catch {
      // Almacenamiento no disponible (modo privado/WebView): el zoom sigue en memoria.
    }
  }
  return clamped;
}

/** Sesión pura del modo inmersivo: capítulo actual, si hubo navegación y visibilidad de la capa de UI. */
export class ImmersiveSession {
  private readonly entryRef: ChapterRef;
  private currentRef: ChapterRef;
  private navigatedFlag = false;
  private uiVisibleFlag = false;

  constructor(
    private readonly books: readonly BookEntry[],
    entry: ChapterRef
  ) {
    this.entryRef = { file: entry.file, chapter: entry.chapter };
    this.currentRef = { file: entry.file, chapter: entry.chapter };
  }

  get entry(): ChapterRef {
    return { file: this.entryRef.file, chapter: this.entryRef.chapter };
  }

  get current(): ChapterRef {
    return { file: this.currentRef.file, chapter: this.currentRef.chapter };
  }

  get navigated(): boolean {
    return this.navigatedFlag;
  }

  get uiVisible(): boolean {
    return this.uiVisibleFlag;
  }

  /** Intenta avanzar/retroceder; en los límites del canon devuelve `edge` sin cambiar de capítulo. */
  step(dir: ImmersiveStep): ImmersiveStepResult {
    const target = stepChapter(this.books, this.currentRef.file, this.currentRef.chapter, dir);
    if (!target) {
      return { kind: "edge", target: null, edge: dir > 0 ? "end" : "start" };
    }
    this.currentRef = { file: target.file, chapter: target.chapter };
    if (target.file !== this.entryRef.file || target.chapter !== this.entryRef.chapter) {
      this.navigatedFlag = true;
    }
    return { kind: "navigate", target: { file: target.file, chapter: target.chapter }, edge: null };
  }

  toggleUi(): boolean {
    this.uiVisibleFlag = !this.uiVisibleFlag;
    return this.uiVisibleFlag;
  }

  showUi(): void {
    this.uiVisibleFlag = true;
  }

  hideUi(): void {
    this.uiVisibleFlag = false;
  }

  exit(): ImmersiveExitResult {
    return {
      chapter: this.current,
      navigated: this.navigatedFlag,
      preserveReadingPosition: !this.navigatedFlag,
    };
  }
}
