/**
 * Pila ligera de capas de UI (hoja, dropdown, vista, drawer, inmersiva) para el
 * botón atrás del sistema/navegador. La pila pura no toca el DOM y se prueba aislada.
 */

export type LayerKind = "sheet" | "dropdown" | "picker" | "view" | "drawer" | "immersive" | "plans" | "config";

export interface LayerEntry {
  layer: LayerKind;
  id: string;
}

/** Pila LIFO de capas, sin dependencias del DOM. */
export class LayerStack {
  private items: LayerEntry[] = [];

  push(entry: LayerEntry): void {
    this.items.push(entry);
  }

  pop(): LayerEntry | null {
    return this.items.pop() ?? null;
  }

  peek(): LayerEntry | null {
    return this.items.length ? this.items[this.items.length - 1] : null;
  }

  /** Quita la entrada más reciente de esa capa (cierre por ✕, Escape o tap fuera). */
  removeTop(layer: LayerKind): LayerEntry | null {
    for (let i = this.items.length - 1; i >= 0; i -= 1) {
      if (this.items[i].layer === layer) return this.items.splice(i, 1)[0];
    }
    return null;
  }

  size(): number {
    return this.items.length;
  }

  clear(): void {
    this.items.length = 0;
  }
}

export const layerStack = new LayerStack();

const closers = new Map<LayerKind, (id: string) => void>();
let suppressPop = 0;
let replaying = false;
const pendingPushes: LayerEntry[] = [];

/** Cada capa registra cómo cerrarse cuando llega un `popstate`. */
export function registerLayerCloser(kind: LayerKind, close: (id: string) => void): void {
  closers.set(kind, close);
}

/** true mientras se cierra una capa por `popstate` (evita apilar o re-cerrar). */
export function isReplayingBack(): boolean {
  return replaying;
}

function safeHistory(): History | null {
  return typeof history === "undefined" ? null : history;
}

function pushHistoryEntry(entry: LayerEntry): void {
  const h = safeHistory();
  if (!h) return;
  try {
    h.pushState({ layer: entry.layer, id: entry.id }, "", typeof location !== "undefined" ? location.href : "");
  } catch {
    // WebView sin historial: la capa ya está en la pila en memoria.
  }
}

function flushPendingPushes(): void {
  if (suppressPop > 0 || pendingPushes.length === 0) return;
  const queued = pendingPushes.splice(0, pendingPushes.length);
  for (const entry of queued) pushHistoryEntry(entry);
}

/** Apila una capa nueva y añade una entrada de historial. */
export function pushLayer(layer: LayerKind, id = ""): void {
  const entry: LayerEntry = { layer, id };
  layerStack.push(entry);
  // Si hay un `history.back()` pendiente (capa cerrada desde la UI), la entrada se
  // añade cuando el navegador termine de retroceder: un `pushState` síncrono tras
  // `back()` se cancela y dejaría el atrás apuntando fuera de la app.
  if (suppressPop > 0) {
    pendingPushes.push(entry);
    return;
  }
  pushHistoryEntry(entry);
}

/** Una capa se cerró desde la UI: sale de la pila y consume su entrada de historial. */
export function closeLayerFromUi(layer: LayerKind): void {
  const entry = layerStack.removeTop(layer);
  if (!entry) return;
  const h = safeHistory();
  if (!h) return;
  suppressPop += 1;
  try {
    h.back();
  } catch {
    suppressPop -= 1;
    flushPendingPushes();
  }
}

function closeEntry(entry: LayerEntry): void {
  replaying = true;
  try {
    closers.get(entry.layer)?.(entry.id);
  } finally {
    replaying = false;
  }
}

/** Escucha `popstate` y, si hay `@capacitor/app`, el botón atrás del sistema. */
export function initHistory(win: Window = window): void {
  win.addEventListener("popstate", () => {
    if (suppressPop > 0) {
      suppressPop -= 1;
      flushPendingPushes();
      return;
    }
    const entry = layerStack.pop();
    if (!entry) return; // Pila vacía: no se intercepta y el navegador sale.
    closeEntry(entry);
  });
  void initCapacitorBack();
}

interface CapacitorAppPlugin {
  addListener: (event: "backButton", cb: () => void) => Promise<unknown>;
  exitApp: () => Promise<void>;
}

async function initCapacitorBack(): Promise<void> {
  try {
    // Especificador en variable: la app web compila aunque @capacitor/app no esté instalado.
    const moduleName = "@capacitor/app";
    const mod = (await import(/* @vite-ignore */ moduleName)) as { App?: CapacitorAppPlugin };
    const App = mod.App;
    if (!App) return;
    await App.addListener("backButton", () => {
      if (layerStack.size() > 0) {
        history.back();
        return;
      }
      void App.exitApp();
    });
  } catch {
    // @capacitor/app no disponible: el popstate del navegador ya cubre el atrás.
  }
}
