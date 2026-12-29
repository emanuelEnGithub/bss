/** Panel desplegable anclado a un trigger, con scroll propio y cierre por fuera/Escape. */
import { icon } from "./icons.ts";
import { closeLayerFromUi, isReplayingBack, layerStack, pushLayer, registerLayerCloser } from "../app/history.ts";

export interface DropdownRequest {
  /** Elemento bajo el que se ancla el panel (normalmente el grupo .split-pill). */
  anchor: HTMLElement;
  title: string;
  /** HTML interno de la zona con scroll. */
  body: string;
  /** Se llama en cada clic dentro del panel que no sea de cierre. */
  onSelect?: (e: MouseEvent) => void;
}

function esc(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function setExpanded(anchor: HTMLElement | null, open: boolean): void {
  if (!anchor) return;
  if (anchor.hasAttribute("aria-haspopup")) anchor.setAttribute("aria-expanded", String(open));
  anchor.querySelectorAll("[aria-haspopup]").forEach((el) => el.setAttribute("aria-expanded", String(open)));
}

export function isDropdownOpen(): boolean {
  return !!document.getElementById("dd-layer");
}

let cleanupCurrent: (() => void) | null = null;

function closeDropdownDom(): void {
  cleanupCurrent?.();
  cleanupCurrent = null;
  const layer = document.getElementById("dd-layer");
  if (!layer) return;
  setExpanded(layer.dataset.anchor ? document.getElementById(layer.dataset.anchor) : null, false);
  layer.remove();
}

export function closeDropdown(): void {
  const hadLayer = !!document.getElementById("dd-layer");
  closeDropdownDom();
  if (hadLayer && !isReplayingBack()) closeLayerFromUi("dropdown");
}

registerLayerCloser("dropdown", () => closeDropdown());

/** Anula el gesto táctil del panel para que no llegue al swipe de Lectura. */
const TOUCH_EVENTS = ["touchstart", "touchmove", "touchend"] as const;

export function openDropdown(req: DropdownRequest): void {
  const hadLayer = !!document.getElementById("dd-layer");
  closeDropdownDom();
  if (hadLayer) {
    // Cambiar de panel no apila otra capa: se reutiliza la entrada del historial.
    layerStack.removeTop("dropdown");
  }
  const { anchor, title, body } = req;
  const layer = document.createElement("div");
  layer.id = "dd-layer";
  layer.className = "dd-layer";
  if (anchor.id) layer.dataset.anchor = anchor.id;
  layer.innerHTML = `<div class="dd-backdrop" data-dd-close="1"></div>
    <div class="dd-panel" role="dialog" aria-label="${esc(title)}">
      <div class="dd-head">
        <span class="dd-title">${esc(title)}</span>
        <button type="button" class="dd-close" data-dd-close="1" aria-label="Cerrar">${icon("close")}</button>
      </div>
      <div class="dd-scroll" id="dd-scroll">${body}</div>
    </div>`;
  document.body.appendChild(layer);

  const panel = layer.querySelector<HTMLElement>(".dd-panel");
  if (panel) {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rect = anchor.getBoundingClientRect();
    const width = Math.min(320, vw - 24);
    const left = Math.max(12, Math.min(rect.left, vw - 12 - width));
    panel.style.width = `${width}px`;
    panel.style.left = `${left}px`;
    const below = vh - rect.bottom - 18;
    const above = rect.top - 18;
    if (below < 280 && above > below) {
      panel.style.bottom = `${vh - rect.top + 6}px`;
      panel.style.maxHeight = `${Math.min(vh * 0.62, above)}px`;
    } else {
      panel.style.top = `${rect.bottom + 6}px`;
      panel.style.maxHeight = `${Math.min(vh * 0.62, below)}px`;
    }
    for (const type of TOUCH_EVENTS) panel.addEventListener(type, (e) => e.stopPropagation(), { passive: true });
    panel.addEventListener("pointerdown", (e) => e.stopPropagation());
  }

  setExpanded(anchor, true);

  pushLayer("dropdown", title);

  layer.addEventListener("click", (e) => {
    const target = e.target as Element;
    if (!target.closest(".dd-panel")) {
      closeDropdown();
      return;
    }
    if (target.closest("[data-dd-close]")) {
      closeDropdown();
      return;
    }
    req.onSelect?.(e);
  });

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") closeDropdown();
  };
  document.addEventListener("keydown", onKey);
  const onResize = () => closeDropdown();
  window.addEventListener("resize", onResize);
  cleanupCurrent = () => {
    document.removeEventListener("keydown", onKey);
    window.removeEventListener("resize", onResize);
  };
}
