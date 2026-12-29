import { ensureVaultLoaded, flushVault } from "../core/vault/store.ts";
import { emit } from "./bus.ts";
import { ensureBooks, ensureVersions } from "./data.ts";
import { registerModules } from "./modules.ts";
import { initFont, initTheme } from "./prefs.ts";
import { runAction, runInits } from "./registry.ts";
import { initHistory } from "./history.ts";
import { initSheetChrome } from "./sheet.ts";
import { state } from "./state.ts";
import { ensureIconSprite } from "../ui/icons.ts";
import { initDrawer } from "../ui/drawer.ts";

export function initApp(): void {
  void ensureIconSprite();
  initTheme();
  initFont();
  initSheetChrome();
  initDrawer();
  initHistory();
  registerModules();
  runInits();

  window.addEventListener("pagehide", () => void flushVault());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") void flushVault();
  });
  void ensureVaultLoaded();
  void ensureVersions()
    .then(() => {
      emit("versions:loaded");
    })
    .catch(() => {});

  runAction("home:render");
  void ensureBooks()
    .then(() => {
      if (state.currentView === "lectura" && !state.lecturaCargada) {
        state.lecturaCargada = true;
        void runAction("reading:load");
      }
    })
    .catch(() => {});
}
