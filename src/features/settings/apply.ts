import { applyFontSize, applyThemePreference } from "../../app/prefs.ts";
import { DEFAULT_PREFERENCES, preferences } from "../../core/preferences.ts";

const UI_FONTS: Record<string, string> = {
  dmsans: '"DM Sans", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
  serif: '"Instrument Serif", Georgia, "Times New Roman", serif',
};

/** Aplica al DOM todas las preferencias visuales (tema, tipografía, escala, accesibilidad). */
export function applyVisualPreferences(): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  applyThemePreference();
  applyFontSize(preferences.get("accessibility.readingFontSize"));

  const uiFont = DEFAULT_PREFERENCES["appearance.uiFont"];
  root.dataset.uiFont = uiFont;
  root.style.setProperty("--font-ui", UI_FONTS[uiFont] || UI_FONTS.dmsans);
  root.dataset.density = DEFAULT_PREFERENCES["appearance.density"];
  root.dataset.animations = String(preferences.get("appearance.animations"));

  const scale = preferences.get("accessibility.scale");
  root.style.fontSize = scale === 100 ? "" : `${(16 * scale) / 100}px`;
  root.dataset.contrast = preferences.get("accessibility.contrast");
  root.dataset.reduceMotion = String(preferences.get("accessibility.reduceMotion"));
  root.dataset.lineHeight = preferences.get("accessibility.lineHeight");

  root.dataset.studyText = preferences.get("study.textSize");
  root.dataset.studyCompact = String(preferences.get("study.compactSheets"));
  root.dataset.xrefs = preferences.get("study.crossrefsVisible") ? "on" : "off";
}

/** Aplica y deja suscrito el DOM a cualquier cambio de preferencias. */
export function initPreferenceApplication(): void {
  applyVisualPreferences();
  preferences.subscribeAll(() => applyVisualPreferences());
}
