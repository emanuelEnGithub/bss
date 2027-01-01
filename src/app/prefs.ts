import { state, LAST_KEY, ACTIVITY_KEY, FONT_MIN, FONT_MAX } from "./state.ts";
import { preferences } from "../core/preferences.ts";

/** Persistencia local: última lectura, actividad, tema y tamaño de letra. */

export interface LastRead {
  file: string;
  chapter: number;
  bookName: string;
  at: string;
}

export function getLastRead(): LastRead | null {
  try {
    const raw = localStorage.getItem(LAST_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (typeof data?.file !== "string" || typeof data?.chapter !== "number") return null;
    return { file: data.file, chapter: data.chapter, bookName: String(data.bookName || ""), at: String(data.at || "") };
  } catch {
    return null;
  }
}

export function saveLastRead(file: string, chapter: number, bookName: string): void {
  try {
    const data: LastRead = { file, chapter, bookName, at: new Date().toISOString() };
    localStorage.setItem(LAST_KEY, JSON.stringify(data));
  } catch {}
}

export function lastReadLabel(): string {
  const last = getLastRead();
  return last ? `${last.bookName} ${last.chapter}` : "Sin lecturas";
}

export function dayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function loadActivity(): Record<string, number> {
  try {
    const data = JSON.parse(localStorage.getItem(ACTIVITY_KEY) || "{}");
    return data && typeof data === "object" ? data : {};
  } catch {
    return {};
  }
}

export function recordActivity(): void {
  try {
    const data = loadActivity();
    const today = dayKey(new Date());
    data[today] = (Number(data[today]) || 0) + 1;
    const keys = Object.keys(data).sort();
    while (keys.length > 60) {
      const old = keys.shift();
      if (old) delete data[old];
    }
    localStorage.setItem(ACTIVITY_KEY, JSON.stringify(data));
  } catch {}
}

function systemPrefersLight(): boolean {
  try {
    return typeof matchMedia !== "undefined" && matchMedia("(prefers-color-scheme: light)").matches;
  } catch {
    return false;
  }
}

export function resolvedTheme(): "dark" | "light" {
  const pref = preferences.get("appearance.theme");
  if (pref === "light") return "light";
  if (pref === "system") return systemPrefersLight() ? "light" : "dark";
  return "dark";
}

export function applyThemePreference(): void {
  const t = resolvedTheme();
  document.documentElement.setAttribute("data-theme", t);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", t === "light" ? "#f1f0f5" : "#111318");
}

export function initTheme(): void {
  applyThemePreference();
  try {
    if (typeof matchMedia === "undefined") return;
    const mql = matchMedia("(prefers-color-scheme: light)");
    mql.addEventListener("change", () => {
      if (preferences.get("appearance.theme") === "system") applyThemePreference();
    });
  } catch {}
}

export function setTheme(theme: "dark" | "light" | "system"): void {
  preferences.set("appearance.theme", theme);
  applyThemePreference();
}

export function currentTheme(): "dark" | "light" {
  return document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
}

export function applyFontSize(px: number): void {
  state.fontSize = Math.max(FONT_MIN, Math.min(FONT_MAX, Math.round(px)));
  document.documentElement.style.setProperty("--reading-font", `${state.fontSize}px`);
}

export function initFont(): void {
  applyFontSize(preferences.get("accessibility.readingFontSize"));
}

export function changeFontSize(delta: number): void {
  const target = Math.max(FONT_MIN, Math.min(FONT_MAX, Math.round(state.fontSize + delta)));
  preferences.set("accessibility.readingFontSize", target);
  applyFontSize(target);
}
