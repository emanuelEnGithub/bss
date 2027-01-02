/**
 * Drawer lateral (menú hamburguesa): navegación principal, herramientas
 * (Notebooks), Configuración y Salir. Se apila en el historial: atrás, Escape o
 * tap fuera lo cierran.
 */
import { closeLayerFromUi, isReplayingBack, pushLayer, registerLayerCloser } from "../app/history.ts";
import { showView } from "../app/router.ts";
import { runAction } from "../app/registry.ts";
import { byId } from "../app/data.ts";
import { state, subscribe } from "../app/state.ts";

function root(): HTMLElement | null {
  return byId("drawer-root");
}

export function isDrawerOpen(): boolean {
  return !!root()?.classList.contains("open");
}

function syncActive(): void {
  const r = root();
  if (!r) return;
  r.querySelectorAll<HTMLElement>("[data-drawer-nav]").forEach((btn) => {
    const target = btn.getAttribute("data-drawer-nav");
    const active = target === state.currentView || (target === "notas" && state.currentView === "vault");
    btn.classList.toggle("is-active", active);
    if (active) btn.setAttribute("aria-current", "page");
    else btn.removeAttribute("aria-current");
  });
}

export function openDrawer(): void {
  const r = root();
  if (!r || isDrawerOpen()) return;
  syncActive();
  r.classList.add("open");
  r.setAttribute("aria-hidden", "false");
  pushLayer("drawer", "menu");
}

export function closeDrawer(): void {
  const r = root();
  if (!r || !isDrawerOpen()) return;
  r.classList.remove("open");
  r.setAttribute("aria-hidden", "true");
  if (!isReplayingBack()) closeLayerFromUi("drawer");
}

registerLayerCloser("drawer", () => closeDrawer());

function openReadingView(): void {
  if (state.selectedBookFile && state.selectedChapter !== null) {
    showView("lectura");
    return;
  }
  showView("lectura");
  if (!state.lecturaCargada) {
    state.lecturaCargada = true;
    void runAction("reading:load");
  }
}

function showExitNotice(): void {
  const note = byId("drawer-note");
  if (!note) return;
  note.textContent = "No se pudo cerrar la ventana. Cierra la pestaña o la app.";
  note.hidden = false;
}

interface CapacitorAppPlugin {
  exitApp: () => Promise<void>;
}

async function exitApp(): Promise<void> {
  try {
    // Especificador en variable: la app web compila aunque @capacitor/app no esté instalado.
    const moduleName = "@capacitor/app";
    const mod = (await import(/* @vite-ignore */ moduleName)) as { App?: CapacitorAppPlugin };
    if (mod.App?.exitApp) {
      await mod.App.exitApp();
      return;
    }
  } catch {
    // Sin Capacitor: se intenta cerrar la ventana.
  }
  try {
    window.close();
  } catch {
    // WebView/browser puede bloquear window.close().
  }
  window.setTimeout(() => {
    if (!document.hidden) showExitNotice();
  }, 150);
}

export function initDrawer(): void {
  const r = root();
  if (!r) return;
  byId("read-drawer-btn")?.addEventListener("click", () => openDrawer());
  r.addEventListener("click", (e) => {
    const target = e.target as Element;
    if (target.closest("[data-drawer-close]")) {
      closeDrawer();
      return;
    }
    const nav = target.closest<HTMLElement>("[data-drawer-nav]");
    if (nav) {
      const to = nav.getAttribute("data-drawer-nav");
      closeDrawer();
      if (to === "home") showView("home");
      else if (to === "lectura") openReadingView();
      else if (to === "recursos") showView("recursos");
      else if (to === "planes") showView("planes");
      else if (to === "stats") showView("stats");
      else if (to === "notas") runAction("vault:open");
      return;
    }
    if (target.closest("[data-drawer-action='settings']")) {
      closeDrawer();
      runAction("settings:open");
      return;
    }
    if (target.closest("#drawer-exit")) {
      const note = byId("drawer-note");
      if (note) note.hidden = true;
      void exitApp();
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && isDrawerOpen()) closeDrawer();
  });
  subscribe((key) => {
    if (key === "currentView") syncActive();
  });
  syncActive();
}
