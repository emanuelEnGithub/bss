import { emit } from "./bus.ts";
import { byId } from "./data.ts";
import { isReplayingBack, pushLayer, registerLayerCloser } from "./history.ts";
import { getView } from "./registry.ts";
import { closeSheet } from "./sheet.ts";
import { setCurrentView, setSelectedSegmentId, state, type ViewName } from "./state.ts";

const scrollMemory = new WeakMap<Element, number>();

function isVerticalScroller(el: HTMLElement): boolean {
  const style = getComputedStyle(el);
  if (style.overflowY !== "auto" && style.overflowY !== "scroll") return false;
  return el.scrollHeight > el.clientHeight + 1;
}

/** Guarda la posición de desplazamiento de los contenedores de una vista antes de ocultarla. */
function rememberScroll(root: HTMLElement | null): void {
  if (!root) return;
  const nodes: HTMLElement[] = [root, ...root.querySelectorAll<HTMLElement>("*")];
  for (const el of nodes) {
    if (isVerticalScroller(el)) scrollMemory.set(el, el.scrollTop);
  }
}

/** Restaura la posición guardada al volver a mostrar la vista (sin recrear su DOM). */
function restoreScroll(root: HTMLElement | null): void {
  if (!root) return;
  const nodes: HTMLElement[] = [root, ...root.querySelectorAll<HTMLElement>("*")];
  for (const el of nodes) {
    const saved = scrollMemory.get(el);
    if (saved !== undefined) el.scrollTop = saved;
  }
}

/** Navegación entre vistas: alterna la clase `.active` y avisa a la vista entrante/saliente. */
export function showView(name: ViewName): void {
  const previous = state.currentView;
  const changed = previous !== name;
  if (changed && !isReplayingBack()) {
    // Cada cambio de vista apila su vista anterior: el atrás vuelve a ella.
    pushLayer("view", previous);
  }
  const previousEl = byId(`view-${previous}`);
  if (changed) rememberScroll(previousEl);
  if (previous === "vault" && name !== "vault") getView("vault")?.onHide?.();
  setCurrentView(name);
  document.querySelectorAll<HTMLElement>(".view").forEach((v) => v.classList.remove("active"));
  const nextEl = byId(`view-${name}`);
  nextEl?.classList.add("active");
  if (name !== "lectura") {
    closeSheet();
    setSelectedSegmentId(null);
  }
  getView(name)?.onShow?.();
  if (changed) restoreScroll(nextEl);
  emit("view:changed", { from: previous, to: name });
}

registerLayerCloser("view", (id) => showView(id as ViewName));
