/**
 * Barra de navegación inferior global y persistente: 5 destinos
 * (Inicio, Biblia, Notebooks, Recursos, Configuración). No se destruye ni
 * reconstruye al cambiar de pantalla: solo mueve el indicador y sincroniza el
 * estado activo con `state.currentView`.
 */
import { byId } from "../app/data.ts";
import { hasAction, runAction } from "../app/registry.ts";
import { showView } from "../app/router.ts";
import { state, subscribe, type ViewName } from "../app/state.ts";

export type NavTab = "home" | "lectura" | "notebooks" | "recursos" | "config";

const TAB_FOR_VIEW: Record<ViewName, NavTab> = {
  home: "home",
  lectura: "lectura",
  recursos: "recursos",
  config: "config",
  stats: "recursos",
  diccionario: "recursos",
  buscador: "home",
  vault: "notebooks",
  planes: "home",
};

function activeTab(): NavTab {
  if (state.currentView === "buscador") {
    const from = state.searchReturnView;
    return TAB_FOR_VIEW[from] ?? "home";
  }
  return TAB_FOR_VIEW[state.currentView] ?? "home";
}

function navRoot(): HTMLElement | null {
  return byId("bottom-nav");
}

function tabButton(tab: NavTab): HTMLElement | null {
  return navRoot()?.querySelector<HTMLElement>(`[data-nav-tab="${tab}"]`) ?? null;
}

function moveIndicator(animate: boolean): void {
  const nav = navRoot();
  const indicator = byId("bottom-nav-indicator");
  const button = tabButton(activeTab());
  if (!nav || !indicator || !button) return;
  const navRect = nav.getBoundingClientRect();
  const btnRect = button.getBoundingClientRect();
  if (btnRect.width === 0) return;
  const center = btnRect.left - navRect.left + btnRect.width / 2;
  if (!animate) {
    indicator.style.transition = "none";
    indicator.style.transform = `translateX(${center}px) translateX(-50%)`;
    // Fuerza el recalculo para que la siguiente animación parta de la posición actual.
    void indicator.offsetWidth;
    indicator.style.transition = "";
    return;
  }
  indicator.style.transform = `translateX(${center}px) translateX(-50%)`;
}

function sync(animate: boolean): void {
  const nav = navRoot();
  if (!nav) return;
  const active = activeTab();
  nav.querySelectorAll<HTMLElement>("[data-nav-tab]").forEach((btn) => {
    const isActive = btn.getAttribute("data-nav-tab") === active;
    btn.classList.toggle("is-active", isActive);
    if (isActive) btn.setAttribute("aria-current", "page");
    else btn.removeAttribute("aria-current");
  });
  moveIndicator(animate);
}

function openTab(tab: NavTab): void {
  if (tab === "notebooks") {
    if (hasAction("vault:open")) runAction("vault:open");
    else if (state.currentView !== "vault") showView("vault");
    return;
  }
  if (tab === "lectura") {
    if (state.currentView !== "lectura") showView("lectura");
    if (!state.lecturaCargada) {
      state.lecturaCargada = true;
      if (hasAction("reading:load")) void runAction("reading:load");
    }
    return;
  }
  if (state.currentView !== tab) showView(tab);
}

export function initBottomNav(): void {
  const nav = navRoot();
  if (!nav) return;
  nav.addEventListener("click", (e) => {
    const btn = (e.target as Element).closest<HTMLElement>("[data-nav-tab]");
    if (!btn) return;
    const tab = btn.getAttribute("data-nav-tab");
    if (tab === "home" || tab === "lectura" || tab === "notebooks" || tab === "recursos" || tab === "config") openTab(tab);
  });
  subscribe((key) => {
    if (key === "currentView") sync(true);
  });
  window.addEventListener("resize", () => moveIndicator(false));
  if (typeof document !== "undefined" && document.fonts?.ready) {
    void document.fonts.ready.then(() => moveIndicator(false)).catch(() => {});
  }
  sync(false);
  requestAnimationFrame(() => moveIndicator(false));
}
