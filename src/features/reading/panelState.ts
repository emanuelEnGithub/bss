/**
 * Modelo puro del estado de Lectura dividida: dos estados de lectura
 * independientes (panel superior e inferior) y un panel activo compartido.
 * Sin DOM ni dependencias de la app para poder probarlo aislado.
 */

export type PanelId = "top" | "bottom";

export interface ReadingNavTarget {
  file: string;
  chapter: number;
}

export interface PanelReadingState {
  versionId: string;
  bookFile: string | null;
  chapter: number | null;
  selectedSegmentId: string | null;
  scrollTop: number;
  loading: boolean;
  error: string | null;
  navPrev: ReadingNavTarget | null;
  navNext: ReadingNavTarget | null;
  /** Secuencia de carga por panel: invalida respuestas asíncronas viejas. */
  loadSeq: number;
}

export interface SplitReadingState {
  active: boolean;
  activePanel: PanelId;
  panels: Record<PanelId, PanelReadingState>;
}

export function otherPanelId(id: PanelId): PanelId {
  return id === "top" ? "bottom" : "top";
}

function cloneTarget(target: ReadingNavTarget | null): ReadingNavTarget | null {
  return target ? { file: target.file, chapter: target.chapter } : null;
}

export function createPanelState(init: Partial<PanelReadingState> = {}): PanelReadingState {
  const scroll = typeof init.scrollTop === "number" && Number.isFinite(init.scrollTop) ? init.scrollTop : 0;
  return {
    versionId: init.versionId ?? "",
    bookFile: init.bookFile ?? null,
    chapter: init.chapter ?? null,
    selectedSegmentId: init.selectedSegmentId ?? null,
    scrollTop: Math.max(0, scroll),
    loading: init.loading ?? false,
    error: init.error ?? null,
    navPrev: cloneTarget(init.navPrev ?? null),
    navNext: cloneTarget(init.navNext ?? null),
    loadSeq: init.loadSeq ?? 0,
  };
}

export function clonePanelState(source: PanelReadingState): PanelReadingState {
  return createPanelState({
    versionId: source.versionId,
    bookFile: source.bookFile,
    chapter: source.chapter,
    selectedSegmentId: source.selectedSegmentId,
    scrollTop: source.scrollTop,
    loading: source.loading,
    error: source.error,
    navPrev: source.navPrev,
    navNext: source.navNext,
    loadSeq: source.loadSeq,
  });
}

export function createSplitState(initialTop: Partial<PanelReadingState> = {}): SplitReadingState {
  return {
    active: false,
    activePanel: "top",
    panels: {
      top: createPanelState(initialTop),
      bottom: createPanelState(),
    },
  };
}

/**
 * Elige una versión distinta para el panel inferior cuando hay más de una
 * disponible, para abrir la lectura dividida comparando versiones.
 */
export function pickAlternateVersionId(currentVersionId: string, availableIds: readonly string[]): string {
  const preferred = ["bes", "vbl", "blm", "rv1909", "rv1865", "oso1569"];
  for (const id of preferred) {
    if (id !== currentVersionId && availableIds.includes(id)) return id;
  }
  return availableIds.find((id) => id !== currentVersionId) ?? currentVersionId;
}

/** Estado inicial del panel inferior: otra versión (si existe) sobre el mismo pasaje del superior. */
export function createBottomPanelState(
  top: PanelReadingState,
  options: { versionId?: string; target?: ReadingNavTarget | null } = {}
): PanelReadingState {
  const target = options.target ?? null;
  return createPanelState({
    versionId: options.versionId || top.versionId,
    bookFile: target ? target.file : top.bookFile,
    chapter: target ? target.chapter : top.chapter,
    selectedSegmentId: null,
    scrollTop: 0,
    loading: true,
    error: null,
    navPrev: null,
    navNext: null,
  });
}

/**
 * Intercambio real de los dos estados completos: las referencias de estado se
 * intercambian entre los slots superior e inferior conservando versión, libro,
 * capítulo, selección, desplazamiento, navegación, carga y error. El panel
 * activo sigue siendo el mismo slot físico. Se invalidan las cargas en curso.
 */
export function swapPanelStates(split: SplitReadingState): SplitReadingState {
  const nextTop = split.panels.bottom;
  const nextBottom = split.panels.top;
  nextTop.loadSeq += 1;
  nextBottom.loadSeq += 1;
  return {
    active: split.active,
    activePanel: split.activePanel,
    panels: { top: nextTop, bottom: nextBottom },
  };
}

/** Estado que se conserva al cerrar la división: el del panel activo en ese momento. */
export function preservedPanelOnClose(split: SplitReadingState): PanelReadingState {
  return clonePanelState(split.panels[split.activePanel]);
}
