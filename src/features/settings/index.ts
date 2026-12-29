import { clearSearchCache } from "../../core/search/lexical.ts";
import { idbClearKv } from "../../core/cache/idb.ts";
import { clearRV1909Cache } from "../../core/rv1909Loader.ts";
import { clearVersionCache } from "../../core/versionLoader.ts";
import { clearCrossrefsCache } from "../../core/crossrefs.ts";
import { clearBookIntrosCache } from "../../core/bookIntros.ts";
import { clearInterlinearCache } from "../../core/interlinear.ts";
import { clearCommentariesCache } from "../../core/commentaries.ts";
import { listVaultNotes } from "../../core/vault/store.ts";
import { state } from "../../app/state.ts";
import { escapeHtml, isDebug, byId, chapterKey } from "../../app/data.ts";
import { currentTheme, setTheme, changeFontSize, lastReadLabel } from "../../app/prefs.ts";
import { openSheetView } from "../../app/sheet.ts";
import { icon } from "../../ui/icons.ts";
import { registerAction, registerGlobalTool, runAction } from "../../app/registry.ts";
function diagHtml(): string {
  const rows: [string, string][] = [
    ["Vista actual", state.currentView],
    ["Libros en índice", String(state.books.length)],
    ["Capítulos en memoria", String(state.chapterCache.size)],
    ["Buscador", state.searchResults.length ? `${state.searchResults.length} resultados` : state.searchQuery ? "sin resultados" : "inactivo"],
    ["Última lectura", lastReadLabel()],
    ["Tema", currentTheme()],
    ["Tamaño de letra", `${state.fontSize}px`],
    ["Notas guardadas", String(listVaultNotes().length)],
    ["Modo debug", isDebug() ? "?debug=1 activo" : "no"],
    ["Service Worker", "serviceWorker" in navigator ? (navigator.serviceWorker.controller ? "activo" : "disponible") : "no soportado"],
    ["IndexedDB", "indexedDB" in window ? "disponible" : "no soportado"],
  ];
  return `<div class="diag-list">${rows
    .map(([k, v]) => `<div class="diag-row"><span>${escapeHtml(k)}</span><span>${escapeHtml(v)}</span></div>`)
    .join("")}</div>`;
}

function openDiagSheet(): void {
  openSheetView("Diagnóstico", diagHtml());
}

async function clearCaches(): Promise<string> {
  const memCount = state.chapterCache.size;
  state.chapterCache.clear();
  clearRV1909Cache();
  clearVersionCache();
  clearCrossrefsCache();
  clearBookIntrosCache();
  clearInterlinearCache();
  clearCommentariesCache();
  clearSearchCache();
  // Solo se vacía la caché `kv`: las notas del vault (IndexedDB) no se borran.
  const kvCleared = await idbClearKv();

  // Recarga el capítulo visible para que las herramientas del versículo sigan teniendo contexto.
  let reloaded = false;
  const file = state.selectedBookFile;
  const chapter = state.selectedChapter;
  if (file && chapter !== null) {
    await runAction<Promise<void>>("reading:goToChapter", file, chapter, state.selectedSegmentId);
    reloaded = state.chapterCache.has(chapterKey(file, chapter));
  }

  const base = `Cachés limpiadas: ${kvCleared ? 1 : 0} almacén(es) de caché y ${memCount} capítulo(s) en memoria. Las notas del vault se conservan.`;
  return reloaded ? `${base} Capítulo actual recargado.` : base;
}

function openSettingsSheet(): void {
  const theme = currentTheme();
  const html = `
    <div class="setting-row">
      <div>
        <div class="setting-label">Tema</div>
        <div class="setting-desc">Oscuro por defecto</div>
      </div>
      <div class="segmented" role="group" aria-label="Tema">
        <button data-setting="theme" data-value="dark" class="${theme === "dark" ? "active" : ""}">Oscuro</button>
        <button data-setting="theme" data-value="light" class="${theme === "light" ? "active" : ""}">Claro</button>
      </div>
    </div>
    <div class="setting-row">
      <div>
        <div class="setting-label">Tamaño de letra</div>
        <div class="setting-desc">Texto de lectura</div>
      </div>
      <div class="stepper">
        <button data-font="dec" aria-label="Reducir letra">${icon("remove")}</button>
        <span id="font-size-val">${state.fontSize} px</span>
        <button data-font="inc" aria-label="Aumentar letra">${icon("add")}</button>
      </div>
    </div>
    <div class="setting-row">
      <div>
        <div class="setting-label">Cachés</div>
        <div class="setting-desc">Datos temporales del buscador y de los capítulos</div>
      </div>
      <button class="m3-btn btn-tonal" data-action="clear-cache">Limpiar</button>
    </div>
    <div class="cache-status" id="cache-status"></div>
    ${
      isDebug()
        ? `<div class="setting-row">
      <div>
        <div class="setting-label">Diagnóstico</div>
        <div class="setting-desc">Estado interno de la app</div>
      </div>
      <button class="m3-btn btn-tonal" data-action="open-diag">Abrir</button>
    </div>`
        : ""
    }`;

  openSheetView("Configuración", html, {
    click: (e) => {
      const target = e.target as Element;
      const themeBtn = target.closest("[data-setting='theme']");
      if (themeBtn) {
        const value = themeBtn.getAttribute("data-value");
        if (value === "light" || value === "dark") {
          setTheme(value);
          openSettingsSheet();
        }
        return;
      }
      const fontBtn = target.closest("[data-font]");
      if (fontBtn) {
        changeFontSize(fontBtn.getAttribute("data-font") === "inc" ? 1 : -1);
        const val = byId("font-size-val");
        if (val) val.textContent = `${state.fontSize} px`;
        return;
      }
      if (target.closest("[data-action='open-diag']")) {
        runAction("settings:diag");
        return;
      }
      const clearBtn = target.closest("[data-action='clear-cache']");
      if (clearBtn) {
        const status = byId("cache-status");
        if (status) status.textContent = "Limpiando…";
        void clearCaches().then((msg) => {
          const st = byId("cache-status");
          if (st) st.textContent = msg;
        });
      }
    },
  });
}
export function register(): void {
  registerAction("settings:open", () => openSettingsSheet());
  registerAction("settings:diag", () => openDiagSheet());
  registerGlobalTool({ key: "ajustes", label: "Ajustes", short: "Tema y letra", ico: "settings", open: () => openSettingsSheet() });
}
