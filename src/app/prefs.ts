import {
  state,
  LAST_KEY,
  ACTIVITY_KEY,
  THEME_KEY,
  FONT_KEY,
  FONT_MIN,
  FONT_MAX,
} from "./state.ts";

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

export function initTheme(): void {
  const t = localStorage.getItem(THEME_KEY);
  if (t === "light" || t === "dark") {
    document.documentElement.setAttribute("data-theme", t);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", t === "light" ? "#fbf8ff" : "#111318");
  }
}

export function setTheme(theme: "dark" | "light"): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {}
  document.documentElement.setAttribute("data-theme", theme);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", theme === "light" ? "#fbf8ff" : "#111318");
}

export function currentTheme(): "dark" | "light" {
  return document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
}

export function applyFontSize(px: number): void {
  state.fontSize = Math.max(FONT_MIN, Math.min(FONT_MAX, Math.round(px)));
  document.documentElement.style.setProperty("--reading-font", `${state.fontSize}px`);
}

export function initFont(): void {
  const stored = parseInt(localStorage.getItem(FONT_KEY) || "", 10);
  applyFontSize(Number.isFinite(stored) ? stored : 17);
}

export function changeFontSize(delta: number): void {
  applyFontSize(state.fontSize + delta);
  try {
    localStorage.setItem(FONT_KEY, String(state.fontSize));
  } catch {}
}
