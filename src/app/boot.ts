import { initLegacy } from "./legacy.ts";
import { registerModules } from "./modules.ts";
import { initFont, initTheme } from "./prefs.ts";
import { runInits } from "./registry.ts";
import { initSheetChrome } from "./sheet.ts";

export function initApp(): void {
  initTheme();
  initFont();
  initSheetChrome();
  registerModules();
  runInits();
  initLegacy();
}
