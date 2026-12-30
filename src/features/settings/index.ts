import "./styles.css";
import { byId, escapeHtml, isDebug } from "../../app/data.ts";
import { currentTheme, lastReadLabel } from "../../app/prefs.ts";
import { registerAction, registerGlobalTool, registerInit, registerView } from "../../app/registry.ts";
import { showView } from "../../app/router.ts";
import { openSheetView } from "../../app/sheet.ts";
import { state } from "../../app/state.ts";
import { preferences } from "../../core/preferences.ts";
import { listVaultNotes } from "../../core/vault/store.ts";
import { initPreferenceApplication } from "./apply.ts";
import { hideConfigView, initConfigView, showConfigView } from "./view.ts";

function diagHtml(): string {
  const rows: [string, string][] = [
    ["Vista actual", state.currentView],
    ["Libros en índice", String(state.books.length)],
    ["Capítulos en memoria", String(state.chapterCache.size)],
    [
      "Buscador",
      state.searchResults.length
        ? `${state.searchResults.length} resultados`
        : state.searchQuery
          ? "sin resultados"
          : "inactivo",
    ],
    ["Última lectura", lastReadLabel()],
    ["Tema", currentTheme()],
    ["Tamaño de letra", `${state.fontSize}px`],
    ["Notas guardadas", String(listVaultNotes().length)],
    ["Modo debug", isDebug() ? "?debug=1 activo" : "no"],
    [
      "Service Worker",
      "serviceWorker" in navigator
        ? navigator.serviceWorker.controller
          ? "activo"
          : "disponible"
        : "no soportado",
    ],
    ["IndexedDB", "indexedDB" in window ? "disponible" : "no soportado"],
    ["Preferencias", "bss:preferences.v1"],
  ];
  return `<div class="diag-list">${rows
    .map(([k, v]) => `<div class="diag-row"><span>${escapeHtml(k)}</span><span>${escapeHtml(v)}</span></div>`)
    .join("")}</div>`;
}

function openDiagSheet(): void {
  openSheetView("Diagnóstico", diagHtml());
}

function openSettingsView(): void {
  showView("config");
}

function applyStartScreen(): void {
  if (preferences.get("app.startScreen") !== "lectura") return;
  if (state.currentView !== "home") return;
  showView("lectura");
}

export function register(): void {
  registerView({ id: "config", onShow: showConfigView, onHide: hideConfigView });
  registerAction("settings:open", () => openSettingsView());
  registerAction("settings:diag", () => openDiagSheet());
  registerGlobalTool({ key: "ajustes", label: "Ajustes", short: "Configuración", ico: "settings", open: () => openSettingsView() });
  registerInit(() => {
    initPreferenceApplication();
    initConfigView();
    applyStartScreen();
    const homeSettings = byId("home-settings-btn");
    if (homeSettings) homeSettings.setAttribute("aria-label", "Configuración");
  });
}
