/**
 * Cascarón DOM de Lectura dividida: dos paneles apilados, barra divisoria
 * horizontal y menú flotante compacto (Intercambiar paneles / Cerrar lectura
 * dividida). Reutiliza el canvas y el contenedor de versículos existentes para
 * el panel superior y crea un contenedor nuevo para el inferior.
 */
import { icon } from "../../ui/icons.ts";
import { on } from "../../app/bus.ts";
import type { PanelId } from "./panelState.ts";

export interface SplitShellHost {
  onActivatePanel: (id: PanelId) => void;
  onSwap: () => void;
  onClose: () => void;
}

export interface SplitShell {
  root: HTMLElement;
  topPanel: HTMLElement;
  bottomPanel: HTMLElement;
  bottomCanvas: HTMLElement;
  bottomContainer: HTMLElement;
  topRef: HTMLElement;
  bottomRef: HTMLElement;
  setActive: (id: PanelId) => void;
  setPanelRef: (id: PanelId, text: string) => void;
  closeMenu: () => void;
  destroy: () => void;
}

function panelHeadHtml(id: PanelId): string {
  return `<div class="reading-panel-head">
      <span class="reading-panel-tag" data-panel-tag="${id}"></span>
      <span class="reading-panel-ref" data-panel-ref="${id}"></span>
      <span class="reading-panel-active"><span class="reading-panel-dot" aria-hidden="true"></span>Activo</span>
    </div>`;
}

const WIDE_LAYOUT_QUERY = "(min-width: 600px) and (min-height: 480px)";

export function openSplitShell(host: SplitShellHost): SplitShell | null {
  const view = document.getElementById("view-lectura");
  const primaryCanvas = document.getElementById("reading-canvas");
  const parent = primaryCanvas?.parentElement;
  if (!view || !primaryCanvas || !parent) return null;

  const anchor = primaryCanvas.nextElementSibling;
  const root = document.createElement("div");
  root.id = "split-reading";
  root.className = "split-reading";
  root.innerHTML = `
    <section class="reading-panel" data-panel="top" data-active="true" role="region" aria-label="Panel superior de lectura" aria-current="true">
      ${panelHeadHtml("top")}
    </section>
    <div class="split-divider">
      <button type="button" class="split-divider-btn" id="split-divider-btn" aria-label="Opciones de lectura dividida" title="Opciones de lectura dividida" aria-haspopup="menu" aria-expanded="false" aria-controls="split-divider-menu">
        <span class="split-divider-grip" aria-hidden="true"></span>
      </button>
      <div class="split-divider-menu" id="split-divider-menu" role="menu" aria-label="Lectura dividida" hidden>
        <button type="button" class="split-menu-btn" role="menuitem" data-split-action="swap" aria-label="Intercambiar paneles">${icon(
          "swap_horiz",
          { size: 20 }
        )}</button>
        <button type="button" class="split-menu-btn" role="menuitem" data-split-action="close" aria-label="Cerrar lectura dividida">${icon(
          "close",
          { size: 20 }
        )}</button>
      </div>
    </div>
    <section class="reading-panel" data-panel="bottom" data-active="false" role="region" aria-label="Panel inferior de lectura">
      ${panelHeadHtml("bottom")}
      <div class="reading-canvas" id="reading-canvas-bottom">
        <div class="reading-sheet verses-container" id="verses-container-bottom"></div>
      </div>
    </section>`;

  const topPanel = root.querySelector<HTMLElement>('[data-panel="top"]');
  const bottomPanel = root.querySelector<HTMLElement>('[data-panel="bottom"]');
  const dividerBtn = root.querySelector<HTMLButtonElement>("#split-divider-btn");
  const menu = root.querySelector<HTMLElement>("#split-divider-menu");
  const topRef = root.querySelector<HTMLElement>('[data-panel-ref="top"]');
  const bottomRef = root.querySelector<HTMLElement>('[data-panel-ref="bottom"]');
  const topTag = root.querySelector<HTMLElement>('[data-panel-tag="top"]');
  const bottomTag = root.querySelector<HTMLElement>('[data-panel-tag="bottom"]');
  const bottomCanvas = root.querySelector<HTMLElement>("#reading-canvas-bottom");
  const bottomContainer = root.querySelector<HTMLElement>("#verses-container-bottom");
  if (!topPanel || !bottomPanel || !dividerBtn || !menu || !topRef || !bottomRef || !topTag || !bottomTag || !bottomCanvas || !bottomContainer) {
    return null;
  }

  const wideQuery = typeof window.matchMedia === "function" ? window.matchMedia(WIDE_LAYOUT_QUERY) : null;
  const syncLayoutLabels = (): void => {
    const wide = !!wideQuery?.matches;
    topTag.textContent = wide ? "Izquierda" : "Superior";
    bottomTag.textContent = wide ? "Derecha" : "Inferior";
    topPanel.setAttribute("aria-label", wide ? "Panel izquierdo de lectura" : "Panel superior de lectura");
    bottomPanel.setAttribute("aria-label", wide ? "Panel derecho de lectura" : "Panel inferior de lectura");
  };
  syncLayoutLabels();
  wideQuery?.addEventListener("change", syncLayoutLabels);

  topPanel.appendChild(primaryCanvas);
  parent.insertBefore(root, anchor);

  const panels: Record<PanelId, HTMLElement> = { top: topPanel, bottom: bottomPanel };

  const isMenuOpen = (): boolean => !menu.hidden;

  const closeMenu = (): void => {
    if (menu.hidden) return;
    menu.hidden = true;
    dividerBtn.setAttribute("aria-expanded", "false");
  };

  const openMenu = (): void => {
    menu.hidden = false;
    dividerBtn.setAttribute("aria-expanded", "true");
  };

  const onDividerClick = (e: Event): void => {
    e.stopPropagation();
    if (isMenuOpen()) closeMenu();
    else openMenu();
  };

  const onMenuClick = (e: Event): void => {
    const btn = (e.target as Element | null)?.closest<HTMLElement>("[data-split-action]");
    if (!btn) return;
    e.stopPropagation();
    const action = btn.getAttribute("data-split-action");
    closeMenu();
    if (action === "swap") host.onSwap();
    else if (action === "close") host.onClose();
  };

  const onOutsidePointer = (e: Event): void => {
    if (!isMenuOpen()) return;
    const target = e.target as Element | null;
    if (!target) return;
    if (target.closest("#split-divider-menu") || target.closest("#split-divider-btn")) return;
    closeMenu();
  };

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key === "Escape" && isMenuOpen()) {
      e.preventDefault();
      closeMenu();
      dividerBtn.focus({ preventScroll: true });
    }
  };

  const onPanelPointer = (e: Event): void => {
    const target = e.target as Element | null;
    const panelEl = target?.closest<HTMLElement>(".reading-panel");
    if (!panelEl || !root.contains(panelEl)) return;
    const id = panelEl.getAttribute("data-panel");
    if (id === "top" || id === "bottom") host.onActivatePanel(id);
  };

  const offViewChanged = on("view:changed", () => closeMenu());

  dividerBtn.addEventListener("click", onDividerClick);
  menu.addEventListener("click", onMenuClick);
  root.addEventListener("pointerdown", onPanelPointer, true);
  root.addEventListener("click", onPanelPointer, true);
  document.addEventListener("pointerdown", onOutsidePointer, true);
  document.addEventListener("keydown", onKeyDown, true);

  const setActive = (id: PanelId): void => {
    (["top", "bottom"] as PanelId[]).forEach((panelId) => {
      const el = panels[panelId];
      const active = panelId === id;
      el.dataset.active = active ? "true" : "false";
      if (active) el.setAttribute("aria-current", "true");
      else el.removeAttribute("aria-current");
    });
  };

  const setPanelRef = (id: PanelId, text: string): void => {
    const el = id === "top" ? topRef : bottomRef;
    if (el) el.textContent = text;
  };

  let destroyed = false;
  const destroy = (): void => {
    if (destroyed) return;
    destroyed = true;
    closeMenu();
    dividerBtn.removeEventListener("click", onDividerClick);
    menu.removeEventListener("click", onMenuClick);
    root.removeEventListener("pointerdown", onPanelPointer, true);
    root.removeEventListener("click", onPanelPointer, true);
    document.removeEventListener("pointerdown", onOutsidePointer, true);
    document.removeEventListener("keydown", onKeyDown, true);
    wideQuery?.removeEventListener("change", syncLayoutLabels);
    offViewChanged();
    if (primaryCanvas.parentElement === topPanel) {
      if (anchor && anchor.parentElement === parent) parent.insertBefore(primaryCanvas, anchor);
      else parent.appendChild(primaryCanvas);
    }
    root.remove();
  };

  return {
    root,
    topPanel,
    bottomPanel,
    bottomCanvas,
    bottomContainer,
    topRef,
    bottomRef,
    setActive,
    setPanelRef,
    closeMenu,
    destroy,
  };
}
