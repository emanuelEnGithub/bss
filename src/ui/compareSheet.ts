import type { Segment } from "../core/types";
import {
  loadVersionsManifest,
  loadVersionChapter,
  versionById,
} from "../core/versionLoader.ts";
import type { VersionMeta } from "../core/versionLoader.ts";
import { renderDiffHtml } from "../core/diff.ts";

export interface CompareHost {
  setSheet: (title: string, html: string, handler: (e: MouseEvent) => void) => number;
  token: () => number;
  body: () => HTMLElement | null;
  close: () => void;
}

export interface CompareInitial {
  bookFile: string;
  chapter: number;
  verse: number;
}

export interface CompareDeps {
  bookName: (file: string) => string;
}

interface CompareState {
  verA: string;
  verB: string;
  file: string;
  chapter: number;
  verse: number;
  pickerOpen: boolean;
}

let state: CompareState = { verA: "rv1909", verB: "bes", file: "01", chapter: 1, verse: 1, pickerOpen: false };
let manifest: VersionMeta[] = [];
let deps: CompareDeps = { bookName: (f) => f };

function escapeHtml(str: string): string {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function complexityLabel(c: VersionMeta["complexity"]): string {
  return c === "compleja" ? "Compleja" : c === "comun" ? "Común" : "Simple";
}

function tagsHtml(v: VersionMeta): string {
  return `<span class="version-tag tag-complexity-${v.complexity}">${escapeHtml(complexityLabel(v.complexity))}</span><span class="version-tag tag-year">${escapeHtml(v.year)}</span>`;
}

function refLabel(file: string, chapter: number, verse: number): string {
  return `${deps.bookName(file)} ${chapter}:${verse}`;
}

function versionsListHtml(): string {
  return manifest
    .map((v) => {
      const isA = v.id === state.verA;
      const isB = v.id === state.verB;
      return `<div class="version-item compare-version-row ${isA || isB ? "active" : ""}">
        <span class="version-item-main">
          <span class="version-short">${escapeHtml(v.shortName)}</span>
          <span class="version-name">${escapeHtml(v.name)}</span>
        </span>
        <span class="version-tags">${tagsHtml(v)}</span>
        <span class="compare-ab">
          <button class="ab-btn ${isA ? "active" : ""}" data-cmp-set="a" data-cmp-ver="${escapeHtml(v.id)}" aria-label="Elegir ${escapeHtml(v.shortName)} como versión A">A</button>
          <button class="ab-btn ${isB ? "active" : ""}" data-cmp-set="b" data-cmp-ver="${escapeHtml(v.id)}" aria-label="Elegir ${escapeHtml(v.shortName)} como versión B">B</button>
        </span>
      </div>`;
    })
    .join("");
}

function compareBodyHtml(verses: number[]): string {
  const a = versionById(manifest, state.verA);
  const b = versionById(manifest, state.verB);
  const picker = state.pickerOpen
    ? `<div class="compare-picker">${verses
        .map((n) => {
          const label = refLabel(state.file, state.chapter, n);
          return `<button class="chooser-chapter-btn ${n === state.verse ? "current" : ""}" data-cmp-verse="${n}">${label}</button>`;
        })
        .join("")}</div>`
    : "";

  return `
    <div class="sheet-section-label">Versiones (elige A y B)</div>
    <div class="version-list compare-version-list">${versionsListHtml()}</div>
    <div class="sheet-section-label">Comparación</div>
    <div class="compare-nav">
      <button class="compare-nav-btn" data-cmp-prev aria-label="Versículo anterior">‹</button>
      <button class="compare-ref" data-cmp-ref aria-label="Elegir versículo">${escapeHtml(refLabel(state.file, state.chapter, state.verse))}</button>
      <button class="compare-nav-btn" data-cmp-next aria-label="Versículo siguiente">›</button>
    </div>
    ${picker}
    <div class="compare-heads">
      <div class="compare-head"><span class="version-short">${escapeHtml(a?.shortName || state.verA)}</span><span class="version-tags">${a ? tagsHtml(a) : ""}</span></div>
      <div class="compare-head"><span class="version-short">${escapeHtml(b?.shortName || state.verB)}</span><span class="version-tags">${b ? tagsHtml(b) : ""}</span></div>
    </div>
    <div class="compare-legend"><span class="diff-add">añadido</span><span class="diff-del">eliminado</span><span class="compare-legend-hint">A → B</span></div>
    <div id="cmp-diff-area" class="compare-diff-area"><p class="sheet-placeholder">Cargando comparación…</p></div>`;
}

function verseNumber(segments: Segment[] | null, verse: number): string | null {
  if (!segments) return null;
  const seg = segments.find((s) => s.number === verse);
  return seg ? seg.text : null;
}

function unionVerses(a: Segment[] | null, b: Segment[] | null): number[] {
  const set = new Set<number>();
  for (const s of a || []) set.add(s.number);
  for (const s of b || []) set.add(s.number);
  return Array.from(set).sort((x, y) => x - y);
}

async function renderSheet(host: CompareHost): Promise<void> {
  const myToken = host.setSheet("Comparador de versiones", `<p class="sheet-placeholder">Cargando versiones…</p>`, (e) => onSheetClick(host, e));
  try {
    manifest = await loadVersionsManifest();
    if (!versionById(manifest, state.verA)) state.verA = "rv1909";
    if (!versionById(manifest, state.verB)) state.verB = "bes";
    if (host.token() !== myToken) return;

    host.setSheet("Comparador de versiones", compareBodyHtml([]), (e) => onSheetClick(host, e));
    if (host.token() !== myToken) return;

    const [segsA, segsB] = await Promise.all([
      loadVersionChapter(state.verA, state.file, state.chapter),
      loadVersionChapter(state.verB, state.file, state.chapter),
    ]);
    if (host.token() !== myToken) return;

    const verses = unionVerses(segsA, segsB);
    if (verses.length > 0 && !verses.includes(state.verse)) {
      // Ajustar al versículo válido más cercano.
      state.verse = verses.reduce((best, n) => (Math.abs(n - state.verse) < Math.abs(best - state.verse) ? n : best), verses[0]);
    }
    const area = host.body()?.querySelector<HTMLElement>("#cmp-diff-area");
    const pickerEl = host.body()?.querySelector<HTMLElement>(".compare-picker");
    if (pickerEl) {
      pickerEl.innerHTML = verses
        .map((n) => {
          const label = refLabel(state.file, state.chapter, n);
          return `<button class="chooser-chapter-btn ${n === state.verse ? "current" : ""}" data-cmp-verse="${n}">${escapeHtml(label)}</button>`;
        })
        .join("");
    }
    const refBtn = host.body()?.querySelector<HTMLElement>("[data-cmp-ref]");
    if (refBtn) refBtn.textContent = refLabel(state.file, state.chapter, state.verse);
    if (!area) return;

    const textA = verseNumber(segsA, state.verse);
    const textB = verseNumber(segsB, state.verse);
    const nameA = versionById(manifest, state.verA)?.shortName || state.verA;
    const nameB = versionById(manifest, state.verB)?.shortName || state.verB;

    const colA = textA !== null
      ? `<p class="compare-text">${escapeHtml(textA)}</p>`
      : `<p class="sheet-placeholder">${escapeHtml(nameA)} no tiene ${escapeHtml(refLabel(state.file, state.chapter, state.verse))}.</p>`;
    const colB = textB !== null
      ? `<p class="compare-text">${escapeHtml(textB)}</p>`
      : `<p class="sheet-placeholder">${escapeHtml(nameB)} no tiene ${escapeHtml(refLabel(state.file, state.chapter, state.verse))}.</p>`;

    let diffHtml: string;
    if (textA === null || textB === null) {
      diffHtml = `<p class="sheet-placeholder">No hay texto en ambas versiones para comparar ${escapeHtml(refLabel(state.file, state.chapter, state.verse))}.</p>`;
    } else if (textA.trim() === textB.trim()) {
      diffHtml = `<p class="compare-identical">Texto idéntico en ${escapeHtml(nameA)} y ${escapeHtml(nameB)}.</p>`;
    } else {
      diffHtml = `<div class="compare-diff">${renderDiffHtml(textA, textB)}</div>`;
    }

    area.innerHTML = `
      <div class="compare-cols">
        <div class="compare-col"><div class="compare-col-label">${escapeHtml(nameA)}</div>${colA}</div>
        <div class="compare-col"><div class="compare-col-label">${escapeHtml(nameB)}</div>${colB}</div>
      </div>
      <div class="sheet-section-label">Diferencia por palabras</div>
      ${diffHtml}`;
  } catch (err) {
    if (host.token() !== myToken) return;
    host.setSheet(
      "Comparador de versiones",
      `<p class="sheet-placeholder">No se pudo cargar el comparador: ${escapeHtml(String((err as Error).message || err))}</p>`,
      (e) => onSheetClick(host, e)
    );
  }
}

async function moveVerse(host: CompareHost, dir: -1 | 1): Promise<void> {
  try {
    const [segsA, segsB] = await Promise.all([
      loadVersionChapter(state.verA, state.file, state.chapter),
      loadVersionChapter(state.verB, state.file, state.chapter),
    ]);
    const verses = unionVerses(segsA, segsB);
    if (verses.length === 0) return;
    const idx = verses.indexOf(state.verse);
    const nextIdx = idx < 0 ? 0 : Math.max(0, Math.min(verses.length - 1, idx + dir));
    state.verse = verses[nextIdx];
  } catch {}
  await renderSheet(host);
}

function onSheetClick(host: CompareHost, e: MouseEvent): void {
  const target = e.target as Element;
  const setBtn = target.closest("[data-cmp-set]");
  if (setBtn) {
    const which = setBtn.getAttribute("data-cmp-set");
    const ver = setBtn.getAttribute("data-cmp-ver");
    if (ver && (which === "a" || which === "b")) {
      if (which === "a") {
        if (ver === state.verB) state.verB = state.verA;
        state.verA = ver;
      } else {
        if (ver === state.verA) state.verA = state.verB;
        state.verB = ver;
      }
      void renderSheet(host);
    }
    return;
  }
  if (target.closest("[data-cmp-prev]")) {
    void moveVerse(host, -1);
    return;
  }
  if (target.closest("[data-cmp-next]")) {
    void moveVerse(host, 1);
    return;
  }
  if (target.closest("[data-cmp-ref]")) {
    state.pickerOpen = !state.pickerOpen;
    void renderSheet(host);
    return;
  }
  const verseBtn = target.closest("[data-cmp-verse]");
  if (verseBtn) {
    const n = parseInt(verseBtn.getAttribute("data-cmp-verse") || "", 10);
    if (Number.isFinite(n)) {
      state.verse = n;
      state.pickerOpen = false;
      void renderSheet(host);
    }
  }
}

export function openCompareSheet(host: CompareHost, initial: CompareInitial, dependencies: CompareDeps): void {
  deps = dependencies;
  state = {
    verA: state.verA,
    verB: state.verB,
    file: initial.bookFile || "01",
    chapter: initial.chapter || 1,
    verse: initial.verse || 1,
    pickerOpen: false,
  };
  void renderSheet(host);
}
