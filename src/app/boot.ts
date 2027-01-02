import { ensureVaultLoaded, flushVault } from "../core/vault/store.ts";
import { ensureNotebooksLoaded, flushNotebooks } from "../core/notebooks/store.ts";
import { ensureBooks } from "./data.ts";
import { registerModules } from "./modules.ts";
import { initFont, initTheme } from "./prefs.ts";
import { runAction, runInits } from "./registry.ts";
import { initHistory } from "./history.ts";
import { initSheetChrome } from "./sheet.ts";
import { state } from "./state.ts";
import { ensureIconSprite } from "../ui/icons.ts";
import { initDrawer } from "../ui/drawer.ts";
import { initBottomNav } from "../ui/bottomNav.ts";

export function initApp(): void {
  void ensureIconSprite();
  initTheme();
  initFont();
  initSheetChrome();
  initDrawer();
  initHistory();
  registerModules();
  runInits();
  initBottomNav();

  window.addEventListener("pagehide", () => {
    void flushVault();
    void flushNotebooks();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      void flushVault();
      void flushNotebooks();
    }
  });
  void ensureVaultLoaded();
  void ensureNotebooksLoaded();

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
