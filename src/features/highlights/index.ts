import "./styles.css";
import { byId, bookEntry, chapterKey, ensureVersions, escapeHtml, versionInfo } from "../../app/data.ts";
import { on } from "../../app/bus.ts";
import {
  hasAction,
  registerAction,
  registerGlobalTool,
  registerInit,
  registerVerseTool,
  runAction,
} from "../../app/registry.ts";
import { closeSheet, getSheetToken, openSheetView } from "../../app/sheet.ts";
import { state } from "../../app/state.ts";
import { skeletonHtml } from "../../ui/skeleton.ts";
import {
  BUILTIN_ACTIONS,
  COLOR_LABELS,
  DEFAULT_CITATION_TEMPLATE,
  DEFAULT_VERSE_COPY_TEMPLATE,
  HIGHLIGHT_COLORS,
  defaultSettings,
  filterHighlights,
  findVerseHighlight,
  isValidColor,
  normalizeSettings,
  renderPhraseMarkup,
  renderTemplate,
  sortHighlights,
  togglePhraseHighlight,
  toggleVerseHighlight,
  validateActionDraft,
  type CustomAction,
  type Highlight,
  type HighlightColor,
  type HighlightSettings,
  type TemplateData,
} from "./logic.ts";
import { del as storeDel, getAll as storeGetAll, put as storePut } from "./store.ts";

/* ---------- Estado en memoria ---------- */

let highlights: Highlight[] = [];
let actions: CustomAction[] = [];
let settings: HighlightSettings = defaultSettings();
let loaded = false;
let loadedPromise: Promise<void> | null = null;
let loadError: string | null = null;

let paletteSegmentId: string | null = null;

interface PendingPhrase {
  segmentId: string;
  start: number;
  end: number;
  text: string;
}

let pendingPhrase: PendingPhrase | null = null;
let suppressSelection = false;

interface PanelState {
  tab: "list" | "actions";
  color: HighlightColor | "all";
  versionId: string | "all";
  sort: "recent" | "ref";
  error: string | null;
  editing: string | null;
  adding: boolean;
  draft: { name: string; template: string; share: boolean };
}

const panel: PanelState = {
  tab: "list",
  color: "all",
  versionId: "all",
  sort: "recent",
  error: null,
  editing: null,
  adding: false,
  draft: { name: "", template: DEFAULT_CITATION_TEMPLATE, share: false },
};

/* ---------- Utilidades ---------- */

function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function nowIso(): string {
  return new Date().toISOString();
}

function attr(value: string): string {
  return escapeHtml(value).replace(/"/g, "&quot;");
}

function versionLabelFor(versionId: string): string {
  return versionInfo(versionId)?.shortName || versionId.toUpperCase();
}

function ensureLoaded(): Promise<void> {
  if (loaded) return Promise.resolve();
  if (!loadedPromise) {
    loadedPromise = (async () => {
      try {
        const [h, a, s] = await Promise.all([
          storeGetAll<Highlight>("highlights"),
          storeGetAll<CustomAction>("actions"),
          storeGetAll<HighlightSettings>("settings"),
        ]);
        highlights = Array.isArray(h) ? h : [];
        actions = Array.isArray(a) ? a.slice().sort((x, y) => (x.order ?? 0) - (y.order ?? 0)) : [];
        settings = normalizeSettings(Array.isArray(s) ? s[0] : s);
        loadError = null;
      } catch (err) {
        console.error(err);
        loadError = "No se pudieron cargar los marcadores.";
      } finally {
        loaded = true;
      }
    })();
  }
  return loadedPromise;
}

async function saveHighlightRecord(h: Highlight): Promise<void> {
  const idx = highlights.findIndex((x) => x.id === h.id);
  if (idx >= 0) highlights[idx] = h;
  else highlights.push(h);
  await storePut("highlights", h);
}

async function removeHighlightRecord(id: string): Promise<void> {
  highlights = highlights.filter((h) => h.id !== id);
  await storeDel("highlights", id);
}

async function saveActionRecord(a: CustomAction): Promise<void> {
  const idx = actions.findIndex((x) => x.id === a.id);
  if (idx >= 0) actions[idx] = a;
  else actions.push(a);
  actions.sort((x, y) => x.order - y.order);
  await storePut("actions", a);
}

async function removeActionRecord(id: string): Promise<void> {
  actions = actions.filter((a) => a.id !== id);
  await storeDel("actions", id);
}

async function saveSettingsRecord(): Promise<void> {
  await storePut("settings", { id: "settings", ...settings });
}

interface VerseCtx {
  segmentId: string;
  versionId: string;
  bookFile: string;
  bookName: string;
  chapter: number;
  verse: number;
  text: string;
  ref: string;
  versionLabel: string;
}

function contextForSegment(segmentId: string): VerseCtx | null {
  const file = state.selectedBookFile;
  const chapter = state.selectedChapter;
  if (!file || chapter === null) return null;
  const versionId = state.currentVersionId;
  const seg = state.chapterCache.get(chapterKey(file, chapter, versionId))?.find((s) => s.id === segmentId);
  if (!seg) return null;
  const bookName = bookEntry(file)?.bookName || seg.ref.replace(/\s+\d+:\d+$/, "");
  return {
    segmentId,
    versionId,
    bookFile: file,
    bookName,
    chapter,
    verse: seg.number,
    text: seg.text,
    ref: seg.ref,
    versionLabel: versionLabelFor(versionId),
  };
}

function templateData(ctx: VerseCtx, text?: string): TemplateData {
  return {
    text: text ?? ctx.text,
    ref: ctx.ref,
    version: ctx.versionLabel,
    book: ctx.bookName,
    chapter: ctx.chapter,
    verse: ctx.verse,
  };
}

/* ---------- Aviso y portapapeles ---------- */

let toastTimer: number | undefined;

function toast(message: string): void {
  let el = byId("hl-toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "hl-toast";
    el.className = "hl-toast";
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    document.body.appendChild(el);
  }
  el.textContent = message;
  el.classList.add("show");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => byId("hl-toast")?.classList.remove("show"), 2200);
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

/* ---------- Render de resaltados sobre el capítulo ---------- */

let applyScheduled = false;

function scheduleApply(): void {
  if (applyScheduled) return;
  applyScheduled = true;
  requestAnimationFrame(() => {
    applyScheduled = false;
    applyDecorations();
  });
}

function applyDecorations(): void {
  const container = byId("verses-container");
  if (!container) return;
  if (paletteSegmentId && !byId("hl-palette-bar")) paletteSegmentId = null;
  if (!loaded) return;

  const file = state.selectedBookFile;
  const chapter = state.selectedChapter;
  const versionId = state.currentVersionId;
  if (!file || chapter === null) return;

  const segs = state.chapterCache.get(chapterKey(file, chapter, versionId)) || [];
  const verseMap = new Map<number, Highlight>();
  const phraseMap = new Map<number, Highlight[]>();
  for (const h of highlights) {
    if (h.versionId !== versionId || h.bookFile !== file || h.chapter !== chapter) continue;
    if (h.scope === "verse") verseMap.set(h.verse, h);
    else if (h.scope === "phrase") {
      const arr = phraseMap.get(h.verse);
      if (arr) arr.push(h);
      else phraseMap.set(h.verse, [h]);
    }
  }

  container.querySelectorAll<HTMLElement>(".verse[data-segment-id]").forEach((el) => {
    const segId = el.getAttribute("data-segment-id") || "";
    const seg = segs.find((s) => s.id === segId);
    let verse = seg?.number;
    if (verse === undefined) {
      const parsed = parseInt(el.querySelector(".verse-number")?.textContent || "", 10);
      if (Number.isFinite(parsed)) verse = parsed;
    }
    if (verse === undefined) return;

    el.classList.remove("hl-verse", ...HIGHLIGHT_COLORS.map((c) => `hl-c-${c}`));
    const vh = verseMap.get(verse);
    if (vh) {
      el.classList.add("hl-verse", `hl-c-${vh.color}`);
      el.dataset.hlColor = vh.color;
    } else {
      delete el.dataset.hlColor;
    }

    const p = el.querySelector<HTMLElement>(".verse-text");
    if (p) {
      const plain = seg?.text ?? p.textContent ?? "";
      const phrases = (phraseMap.get(verse) || []).map((h) => ({
        id: h.id,
        start: h.start ?? 0,
        end: h.end ?? 0,
        color: h.color,
      }));
      const html = renderPhraseMarkup(plain, phrases);
      if (p.innerHTML !== html) p.innerHTML = html;
    }
  });
}

/* ---------- Paleta inline por versículo ---------- */

function closePalette(): void {
  byId("hl-palette-bar")?.remove();
  paletteSegmentId = null;
}

function openPalette(segmentId: string): void {
  const container = byId("verses-container");
  const verseEl = container?.querySelector<HTMLElement>(`.verse[data-segment-id="${CSS.escape ? CSS.escape(segmentId) : segmentId}"]`);
  if (!verseEl) {
    toast("Selecciona un versículo en Lectura.");
    return;
  }
  closePalette();
  paletteSegmentId = segmentId;
  const ctx = contextForSegment(segmentId);
  const current = ctx ? findVerseHighlight(highlights, ctx)?.color : undefined;
  const row = document.createElement("div");
  row.className = "hl-color-row";
  row.id = "hl-palette-bar";
  row.setAttribute("role", "group");
  row.setAttribute("aria-label", "Color del resaltado");
  row.innerHTML =
    `<span class="hl-color-label">Color</span>` +
    HIGHLIGHT_COLORS.map(
      (c) =>
        `<button type="button" class="hl-dot hl-c-${c}${current === c ? " active" : ""}" data-hl-pick="${c}" aria-label="${COLOR_LABELS[c]}" title="${COLOR_LABELS[c]}"></button>`
    ).join("") +
    `<button type="button" class="hl-chip" data-hl-pick="none">Quitar</button>` +
    `<button type="button" class="hl-chip" data-hl-pick="close">Cerrar</button>`;
  const actionsRow = verseEl.querySelector(".verse-actions");
  if (actionsRow) actionsRow.insertAdjacentElement("afterend", row);
  else verseEl.appendChild(row);
}

async function handlePick(pick: string): Promise<void> {
  if (pick === "close") {
    closePalette();
    return;
  }
  const segmentId = paletteSegmentId;
  const ctx = segmentId ? contextForSegment(segmentId) : null;
  if (!ctx) {
    closePalette();
    return;
  }
  if (pick === "none") {
    const existing = findVerseHighlight(highlights, ctx);
    if (existing) {
      await removeHighlightRecord(existing.id);
      toast("Resaltado eliminado.");
    }
    closePalette();
    applyDecorations();
    return;
  }
  if (!isValidColor(pick)) {
    closePalette();
    return;
  }
  const res = toggleVerseHighlight(
    highlights,
    {
      versionId: ctx.versionId,
      bookFile: ctx.bookFile,
      chapter: ctx.chapter,
      verse: ctx.verse,
      segmentId: ctx.segmentId,
      color: pick,
      text: ctx.text,
      ref: ctx.ref,
    },
    nowIso(),
    uid("hl")
  );
  highlights = res.list;
  if (res.action === "removed") await storeDel("highlights", res.highlight.id);
  else await storePut("highlights", res.highlight);
  toast(res.action === "removed" ? "Resaltado eliminado." : "Versículo resaltado.");
  closePalette();
  applyDecorations();
}

/* ---------- Barra flotante de selección de frase ---------- */

function hideSelectionMore(): void {
  byId("hl-selection-more")?.remove();
  byId("hl-selection-bar")?.querySelector("[data-hl-sel='mas']")?.setAttribute("aria-expanded", "false");
}

function hideSelectionBar(): void {
  hideSelectionMore();
  byId("hl-selection-bar")?.remove();
}

const SEL_ICONS: Record<string, string> = {
  copiar:
    '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>',
  citar:
    '<path d="M9 7H5a2 2 0 0 0-2 2v3a2 2 0 0 0 2 2h2v1a2 2 0 0 1-2 2"/><path d="M19 7h-4a2 2 0 0 0-2 2v3a2 2 0 0 0 2 2h2v1a2 2 0 0 1-2 2"/>',
  nota: '<path d="M4 20l4-1 10-10-3-3L5 16z"/><path d="M14 6l3 3"/>',
  quitar:
    '<path d="M9 15l-4 4h8l4-4"/><path d="M12 4l7 7-5 5-7-7z"/>',
};

function selIcon(name: string): string {
  if (name === "mas") {
    return '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="5" cy="12" r="1.8" fill="currentColor"/><circle cx="12" cy="12" r="1.8" fill="currentColor"/><circle cx="19" cy="12" r="1.8" fill="currentColor"/></svg>';
  }
  const body = SEL_ICONS[name] || SEL_ICONS.nota;
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
}

function findActivePhrase(ctx: VerseCtx, p: PendingPhrase): Highlight | null {
  return (
    highlights.find(
      (h) =>
        h.scope === "phrase" &&
        h.versionId === ctx.versionId &&
        h.bookFile === ctx.bookFile &&
        h.chapter === ctx.chapter &&
        h.verse === ctx.verse &&
        h.start !== undefined &&
        h.end !== undefined &&
        h.start < p.end &&
        h.end > p.start
    ) || null
  );
}

function selectionOverflowHtml(ctx: VerseCtx, p: PendingPhrase, active: Highlight | null): string {
  const narrow = window.innerWidth <= 359;
  const citeInMore = narrow || (!!active && window.innerWidth <= 430);
  const removeInMore = !!active && narrow;
  const items: { key: string; label: string; icon: string }[] = [];
  if (citeInMore) items.push({ key: "citar", label: "Copiar cita", icon: "citar" });
  if (removeInMore) items.push({ key: "quitar", label: "Quitar resaltado", icon: "quitar" });
  if (hasAction("vault:openVerseNote")) items.push({ key: "nota", label: "Crear nota", icon: "nota" });
  for (const a of orderedCustom().filter((x) => x.enabled)) {
    items.push({ key: `custom:${a.id}`, label: a.name, icon: "nota" });
  }
  void ctx;
  void p;
  return items
    .map(
      (it) =>
        `<button type="button" class="hl-more-item" data-hl-sel="${attr(it.key)}" aria-label="${attr(it.label)}" title="${attr(it.label)}">${selIcon(it.icon)}<span>${escapeHtml(it.label)}</span></button>`
    )
    .join("");
}

function toggleSelectionMore(): void {
  if (byId("hl-selection-more")) {
    hideSelectionMore();
    return;
  }
  const p = pendingPhrase;
  const ctx = p ? contextForSegment(p.segmentId) : null;
  if (!p || !ctx) return;
  const active = findActivePhrase(ctx, p);
  const html = selectionOverflowHtml(ctx, p, active);
  if (!html) return;
  const more = document.createElement("div");
  more.id = "hl-selection-more";
  more.className = "hl-selection-more";
  more.setAttribute("role", "menu");
  more.setAttribute("aria-label", "Más acciones sobre la selección");
  more.innerHTML = html;
  more.addEventListener("mousedown", (e) => e.preventDefault());
  document.body.appendChild(more);
  byId("hl-selection-bar")?.querySelector("[data-hl-sel='mas']")?.setAttribute("aria-expanded", "true");
}

function clearBrowserSelection(): void {
  try {
    suppressSelection = true;
    window.getSelection?.()?.removeAllRanges();
  } catch {}
  window.setTimeout(() => {
    suppressSelection = false;
  }, 60);
}

function onSelectionMaybe(): void {
  if (suppressSelection) return;
  try {
    const sel = typeof window.getSelection === "function" ? window.getSelection() : null;
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
      pendingPhrase = null;
      hideSelectionBar();
      return;
    }
    const range = sel.getRangeAt(0);
    const startNode = range.startContainer;
    const endNode = range.endContainer;
    const startEl = (startNode.nodeType === 1 ? (startNode as Element) : startNode.parentElement)?.closest(
      ".verse[data-segment-id]"
    );
    const endEl = (endNode.nodeType === 1 ? (endNode as Element) : endNode.parentElement)?.closest(
      ".verse[data-segment-id]"
    );
    if (!startEl || !endEl || startEl !== endEl) {
      pendingPhrase = null;
      hideSelectionBar();
      return;
    }
    const container = byId("verses-container");
    if (!container || !container.contains(startEl)) {
      pendingPhrase = null;
      hideSelectionBar();
      return;
    }
    const textEl = startEl.querySelector<HTMLElement>(".verse-text");
    if (!textEl) {
      pendingPhrase = null;
      hideSelectionBar();
      return;
    }
    const segId = startEl.getAttribute("data-segment-id") || "";
    const ctx = contextForSegment(segId);
    if (!ctx) {
      pendingPhrase = null;
      hideSelectionBar();
      return;
    }
    const pre = document.createRange();
    pre.selectNodeContents(textEl);
    pre.setEnd(range.startContainer, range.startOffset);
    const before = pre.toString();
    const selected = range.toString();
    const plain = textEl.textContent || "";
    const start = before.length;
    const end = start + selected.length;
    if (selected.length <= 1 || !selected.trim() || end > plain.length || plain.slice(start, end) !== selected) {
      pendingPhrase = null;
      hideSelectionBar();
      return;
    }
    pendingPhrase = { segmentId: segId, start, end, text: selected };
    const rect = range.getBoundingClientRect();
    showSelectionBar(rect);
  } catch {
    hideSelectionBar();
  }
}

let selectionTimer: number | undefined;
function scheduleSelectionCheck(): void {
  window.clearTimeout(selectionTimer);
  selectionTimer = window.setTimeout(onSelectionMaybe, 160);
}

function showSelectionBar(_rect?: DOMRect): void {
  hideSelectionBar();
  const p = pendingPhrase;
  const ctx = p ? contextForSegment(p.segmentId) : null;
  if (!p || !ctx) return;
  const active = findActivePhrase(ctx, p);
  const overflowHtml = selectionOverflowHtml(ctx, p, active);
  const bar = document.createElement("div");
  bar.id = "hl-selection-bar";
  bar.className = `hl-selection-bar${active ? " hl-has-remove" : ""}`;
  bar.setAttribute("role", "toolbar");
  bar.setAttribute("aria-label", "Acciones sobre el texto seleccionado");
  const dots = HIGHLIGHT_COLORS.map((c) => {
    const isActive = active?.color === c;
    const label = isActive ? `${COLOR_LABELS[c]} (activo)` : COLOR_LABELS[c];
    return `<button type="button" class="hl-sel-btn hl-sel-dot-btn" data-hl-sel="${c}" aria-label="${attr(label)}" title="${attr(label)}" aria-pressed="${isActive}"><span class="hl-dot hl-c-${c}${isActive ? " active" : ""}" aria-hidden="true"></span></button>`;
  }).join("");
  const removeBtn = active
    ? `<button type="button" class="hl-sel-btn hl-sel-remove" data-hl-sel="quitar" aria-label="Quitar resaltado" title="Quitar resaltado">${selIcon("quitar")}</button>`
    : "";
  const moreBtn = overflowHtml
    ? `<button type="button" class="hl-sel-btn" data-hl-sel="mas" aria-label="Más acciones" title="Más acciones" aria-haspopup="menu" aria-expanded="false">${selIcon("mas")}</button>`
    : "";
  bar.innerHTML =
    dots +
    `<span class="hl-sel-sep" aria-hidden="true"></span>` +
    `<button type="button" class="hl-sel-btn" data-hl-sel="copiar" aria-label="Copiar texto" title="Copiar texto">${selIcon("copiar")}</button>` +
    `<button type="button" class="hl-sel-btn hl-sel-cite" data-hl-sel="citar" aria-label="Copiar cita" title="Copiar cita">${selIcon("citar")}</button>` +
    removeBtn +
    moreBtn;
  bar.addEventListener("mousedown", (e) => e.preventDefault());
  document.body.appendChild(bar);
}

async function handleSelectionAction(action: string): Promise<void> {
  if (action === "mas") {
    toggleSelectionMore();
    return;
  }
  const p = pendingPhrase;
  hideSelectionBar();
  if (!p) return;
  const ctx = contextForSegment(p.segmentId);
  if (!ctx) {
    pendingPhrase = null;
    return;
  }
  if (action === "quitar") {
    const active = findActivePhrase(ctx, p);
    if (active) {
      await removeHighlightRecord(active.id);
      toast("Resaltado eliminado.");
      applyDecorations();
    }
    pendingPhrase = null;
    clearBrowserSelection();
    return;
  }
  if (action === "nota") {
    pendingPhrase = null;
    clearBrowserSelection();
    if (hasAction("vault:openVerseNote")) {
      void runAction("vault:openVerseNote", ctx.segmentId);
    } else {
      toast("Crear nota no está disponible.");
    }
    return;
  }
  if (action.startsWith("custom:")) {
    const act = actions.find((a) => a.id === action.slice(7));
    pendingPhrase = null;
    clearBrowserSelection();
    if (act) {
      const text = renderTemplate(act.template, templateData(ctx, p.text));
      if (act.share && typeof navigator.share === "function") {
        try {
          await navigator.share({ text });
          return;
        } catch (err) {
          if ((err as Error)?.name === "AbortError") return;
        }
      }
      const ok = await copyText(text);
      toast(ok ? `Copiado: ${act.name}` : "No se pudo copiar.");
    }
    return;
  }
  if (isValidColor(action)) {
    const res = togglePhraseHighlight(
      highlights,
      {
        versionId: ctx.versionId,
        bookFile: ctx.bookFile,
        chapter: ctx.chapter,
        verse: ctx.verse,
        segmentId: ctx.segmentId,
        start: p.start,
        end: p.end,
        text: p.text,
        ref: ctx.ref,
        color: action,
      },
      nowIso(),
      uid("phl")
    );
    highlights = res.list;
    if (res.action === "removed") await storeDel("highlights", res.highlight.id);
    else await storePut("highlights", res.highlight);
    toast(res.action === "removed" ? "Resaltado eliminado." : "Frase resaltada.");
    pendingPhrase = null;
    clearBrowserSelection();
    applyDecorations();
    return;
  }
  if (action === "copiar") {
    const ok = await copyText(p.text);
    toast(ok ? "Texto copiado." : "No se pudo copiar.");
  } else if (action === "citar") {
    const text = renderTemplate(settings.citationTemplate, templateData(ctx, p.text));
    const ok = await copyText(text);
    toast(ok ? "Cita copiada." : "No se pudo copiar.");
  }
  pendingPhrase = null;
  clearBrowserSelection();
}

/* ---------- Acciones integradas y custom sobre el versículo ---------- */

function isInsideSheet(el: Element): boolean {
  return !!el.closest("#bottom-sheet");
}

async function shareOrCopy(text: string, success: string): Promise<void> {
  if (typeof navigator.share === "function") {
    try {
      await navigator.share({ text });
      return;
    } catch (err) {
      if ((err as Error)?.name === "AbortError") return;
    }
  }
  const ok = await copyText(text);
  toast(ok ? success : "No se pudo copiar.");
}

async function handleBuiltin(action: string, segmentId: string, fromEl: Element): Promise<void> {
  const insideSheet = isInsideSheet(fromEl);
  if (action === "resaltar") {
    if (insideSheet) closeSheet();
    openPalette(segmentId);
    return;
  }
  const ctx = contextForSegment(segmentId);
  if (!ctx) {
    if (insideSheet) closeSheet();
    toast("Selecciona un versículo en Lectura.");
    return;
  }
  if (action === "quitar-resaltado") {
    if (insideSheet) closeSheet();
    const existing = findVerseHighlight(highlights, ctx);
    if (existing) {
      await removeHighlightRecord(existing.id);
      toast("Resaltado eliminado.");
    } else {
      toast("Este versículo no tiene resaltado.");
    }
    applyDecorations();
    return;
  }
  if (action === "copiar-versiculo") {
    if (insideSheet) closeSheet();
    const ok = await copyText(renderTemplate(DEFAULT_VERSE_COPY_TEMPLATE, templateData(ctx)));
    toast(ok ? "Versículo copiado." : "No se pudo copiar.");
    return;
  }
  if (action === "copiar-cita") {
    if (insideSheet) closeSheet();
    const ok = await copyText(renderTemplate(settings.citationTemplate, templateData(ctx)));
    toast(ok ? "Cita copiada." : "No se pudo copiar.");
    return;
  }
  if (action === "compartir") {
    if (insideSheet) closeSheet();
    await shareOrCopy(renderTemplate(settings.citationTemplate, templateData(ctx)), "Compartir no está disponible; cita copiada.");
    return;
  }
  if (action === "crear-nota") {
    if (insideSheet) closeSheet();
    if (hasAction("vault:openVerseNote")) {
      void runAction("vault:openVerseNote", ctx.segmentId);
    } else {
      const ok = await copyText(ctx.ref);
      toast(ok ? "Vault no está disponible; referencia copiada." : "No se pudo crear la nota.");
    }
  }
}

async function runCustomAction(actionId: string, segmentId: string): Promise<void> {
  const action = actions.find((a) => a.id === actionId);
  if (!action) return;
  const ctx = contextForSegment(segmentId);
  if (!ctx) {
    closeSheet();
    toast("Selecciona un versículo en Lectura.");
    return;
  }
  const text = renderTemplate(action.template, templateData(ctx));
  closeSheet();
  if (action.share && typeof navigator.share === "function") {
    try {
      await navigator.share({ text });
      return;
    } catch (err) {
      if ((err as Error)?.name === "AbortError") return;
    }
  }
  const ok = await copyText(text);
  toast(ok ? `Copiado: ${action.name}` : "No se pudo copiar.");
}

/* ---------- Click global (captura) ---------- */

function onDocumentClick(e: MouseEvent): void {
  const target = e.target as Element | null;
  if (!target || typeof target.closest !== "function") return;

  const pick = target.closest("[data-hl-pick]");
  if (pick) {
    e.preventDefault();
    e.stopPropagation();
    void handlePick(pick.getAttribute("data-hl-pick") || "");
    return;
  }

  const selBtn = target.closest("[data-hl-sel]");
  if (selBtn) {
    e.preventDefault();
    e.stopPropagation();
    void handleSelectionAction(selBtn.getAttribute("data-hl-sel") || "");
    return;
  }

  const custom = target.closest("[data-hl-custom]");
  if (custom) {
    e.preventDefault();
    e.stopPropagation();
    const id = custom.getAttribute("data-hl-custom") || "";
    const segId = custom.getAttribute("data-segment-id") || state.selectedSegmentId || "";
    void runCustomAction(id, segId);
    return;
  }

  const tool = target.closest("[data-tool]");
  if (tool) {
    const id = tool.getAttribute("data-tool") || "";
    if (id.startsWith("hl-")) {
      e.preventDefault();
      e.stopPropagation();
      const segId = tool.getAttribute("data-segment-id") || state.selectedSegmentId || "";
      void handleBuiltin(id.slice(3), segId, tool);
    }
  }
}

/* ---------- Mejora del menú `+` (orden, activadas y acciones custom) ---------- */

let menuScheduled = false;

function scheduleMenuEnhance(): void {
  if (menuScheduled) return;
  menuScheduled = true;
  requestAnimationFrame(() => {
    menuScheduled = false;
    enhanceVerseMenu();
  });
}

function builtinOrder(id: string): number {
  return settings.builtinActions[id]?.order ?? 99;
}

function orderedCustom(): CustomAction[] {
  return actions.slice().sort((a, b) => a.order - b.order);
}

function orderedBuiltins(): { id: string; name: string; enabled: boolean; order: number }[] {
  return BUILTIN_ACTIONS.map((b, i) => ({
    id: b.id,
    name: b.name,
    enabled: settings.builtinActions[b.id]?.enabled ?? true,
    order: settings.builtinActions[b.id]?.order ?? i,
  })).sort((a, b) => a.order - b.order);
}

function enhanceVerseMenu(): void {
  const body = byId("sheet-body");
  const sheet = byId("bottom-sheet");
  if (!body || !sheet || !sheet.classList.contains("open")) return;
  const all = Array.from(body.querySelectorAll<HTMLButtonElement>(".sheet-tool-list [data-tool^='hl-']"));
  if (!all.length) return;
  const targetList = all[0].closest<HTMLElement>(".sheet-tool-list");
  if (!targetList) return;

  const enabledCustom = orderedCustom().filter((a) => a.enabled);
  const sig = JSON.stringify([
    state.selectedSegmentId,
    orderedBuiltins().map((b) => [b.id, b.enabled, b.order]),
    enabledCustom.map((a) => [a.id, a.name]),
  ]);
  const existingCustom = targetList.querySelectorAll("[data-hl-custom]").length;
  if (targetList.dataset.hlSignature === sig && existingCustom === enabledCustom.length) return;

  targetList.querySelectorAll("[data-hl-custom], [data-hl-menu-sep]").forEach((el) => el.remove());

  const builtinsHere = all.slice().sort((a, b) => {
    const ida = (a.getAttribute("data-tool") || "").replace(/^hl-/, "");
    const idb = (b.getAttribute("data-tool") || "").replace(/^hl-/, "");
    return builtinOrder(ida) - builtinOrder(idb);
  });
  for (const btn of builtinsHere) {
    const id = (btn.getAttribute("data-tool") || "").replace(/^hl-/, "");
    btn.hidden = !(settings.builtinActions[id]?.enabled ?? true);
    targetList.appendChild(btn);
  }

  if (enabledCustom.length) {
    const sep = document.createElement("div");
    sep.className = "hl-menu-label";
    sep.setAttribute("data-hl-menu-sep", "1");
    sep.textContent = "Acciones propias";
    targetList.appendChild(sep);
    for (const a of enabledCustom) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sheet-tool-btn";
      btn.setAttribute("data-hl-custom", a.id);
      btn.setAttribute("data-segment-id", state.selectedSegmentId || "");
      btn.textContent = a.name;
      targetList.appendChild(btn);
    }
  }
  targetList.dataset.hlSignature = sig;
}

/* ---------- Panel Marcadores / Acciones ---------- */

const buildingForm = `<div class="hlp-hint">Marcadores disponibles: {text}, {ref}, {version}, {book}, {chapter}, {verse}</div>`;

function openPanel(tab: "list" | "actions" = "list"): void {
  panel.tab = tab;
  panel.error = null;
  panel.editing = null;
  panel.adding = false;
  openSheetView("Marcadores", skeletonHtml("list", 4));
  const token = getSheetToken();
  void Promise.all([ensureLoaded(), ensureVersions().catch(() => [])]).then(() => {
    if (getSheetToken() !== token) return;
    renderPanel();
  });
}

function renderPanel(): void {
  panel.error = loadError;
  const html = panel.tab === "list" ? panelListHtml() : panelActionsHtml();
  openSheetView("Marcadores", html, { click: onPanelClick, input: onPanelInput });
}

function panelTabsHtml(): string {
  const isList = panel.tab === "list";
  return `<div class="hlp-tabs" role="tablist">
    <button type="button" class="hlp-tab ${isList ? "active" : ""}" data-hlp-tab="list" role="tab" aria-selected="${isList}">Marcadores</button>
    <button type="button" class="hlp-tab ${!isList ? "active" : ""}" data-hlp-tab="actions" role="tab" aria-selected="${!isList}">Acciones</button>
  </div>`;
}

function groupHighlightsHtml(list: Highlight[]): string {
  const groups = new Map<string, { label: string; items: Highlight[] }>();
  for (const h of list) {
    const key = `${h.bookFile}|${h.chapter}`;
    let g = groups.get(key);
    if (!g) {
      const fallbackName = h.ref.replace(/\s*\d+:\d+\s*$/, "") || h.bookFile;
      g = { label: `${bookEntry(h.bookFile)?.bookName || fallbackName} ${h.chapter}`, items: [] };
      groups.set(key, g);
    }
    g.items.push(h);
  }
  let html = "";
  for (const g of groups.values()) {
    html += `<div class="hlp-group"><div class="sheet-section-label">${escapeHtml(g.label)}</div><div class="hlp-list">${g.items
      .map(
        (h) => `<button type="button" class="hlp-item" data-hlp-open="${attr(h.id)}">
          <span class="hlp-swatch hl-c-${h.color}" aria-hidden="true"></span>
          <span class="hlp-item-main">
            <span class="hlp-item-ref">${escapeHtml(h.ref)}<span class="hlp-badge">${h.scope === "phrase" ? "Frase" : "Versículo"}</span></span>
            <span class="hlp-item-text">${escapeHtml(h.text)}</span>
            <span class="hlp-item-meta">${escapeHtml(versionLabelFor(h.versionId))}</span>
          </span>
        </button>`
      )
      .join("")}</div></div>`;
  }
  return html;
}

function panelListHtml(): string {
  const tabs = panelTabsHtml();
  if (panel.error) {
    return `${tabs}<div class="sheet-state sheet-error"><p>${escapeHtml(panel.error)}</p>
      <button type="button" class="m3-btn btn-tonal hlp-btn" data-hlp-retry="1">Reintentar</button></div>`;
  }

  const filtered = filterHighlights(highlights, { color: panel.color, versionId: panel.versionId });
  const list = sortHighlights(filtered, panel.sort);

  const colorChips =
    `<button type="button" class="hlp-chip ${panel.color === "all" ? "active" : ""}" data-hlp-filter-color="all">Todos</button>` +
    HIGHLIGHT_COLORS.map(
      (c) =>
        `<button type="button" class="hlp-chip ${panel.color === c ? "active" : ""}" data-hlp-filter-color="${c}"><span class="hlp-swatch hl-c-${c}" aria-hidden="true"></span>${COLOR_LABELS[c]}</button>`
    ).join("");

  const versionIds = new Map<string, string>();
  versionIds.set("all", "Todas");
  for (const h of highlights) {
    if (!versionIds.has(h.versionId)) versionIds.set(h.versionId, versionLabelFor(h.versionId));
  }
  for (const v of state.versions) versionIds.set(v.id, v.shortName);
  const versionChips = Array.from(versionIds.entries())
    .map(
      ([id, label]) =>
        `<button type="button" class="hlp-chip ${panel.versionId === id ? "active" : ""}" data-hlp-filter-version="${attr(id)}">${escapeHtml(label)}</button>`
    )
    .join("");

  const sortChips =
    `<button type="button" class="hlp-chip ${panel.sort === "recent" ? "active" : ""}" data-hlp-sort="recent">Recientes</button>` +
    `<button type="button" class="hlp-chip ${panel.sort === "ref" ? "active" : ""}" data-hlp-sort="ref">Por referencia</button>`;

  const countText =
    `${list.length} marcador${list.length === 1 ? "" : "es"}` +
    (list.length !== highlights.length ? ` de ${highlights.length}` : "");

  const body =
    highlights.length === 0
      ? `<p class="sheet-placeholder">Aún no hay marcadores.</p>`
      : list.length === 0
        ? `<p class="sheet-placeholder">No hay marcadores con estos filtros.</p>`
        : groupHighlightsHtml(list);

  return `${tabs}
    <div class="hlp-toolbar">
      <button type="button" class="m3-btn btn-tonal hlp-btn" data-hlp-export="1">Exportar JSON</button>
      <button type="button" class="m3-btn btn-tonal hlp-btn" data-hlp-import="1">Importar JSON</button>
    </div>
    <div class="sheet-section-label">Color</div>
    <div class="hlp-filters" role="group" aria-label="Filtrar por color">${colorChips}</div>
    <div class="sheet-section-label">Versión</div>
    <div class="hlp-filters" role="group" aria-label="Filtrar por versión">${versionChips}</div>
    <div class="sheet-section-label">Orden</div>
    <div class="hlp-filters" role="group" aria-label="Ordenar marcadores">${sortChips}</div>
    <div class="hlp-count">${escapeHtml(countText)}</div>
    ${body}`;
}

function builtinRowsHtml(): string {
  return orderedBuiltins()
    .map(
      (b) => `<div class="hlp-row">
        <div class="hlp-row-main"><div class="hlp-row-title">${escapeHtml(b.name)}</div></div>
        <div class="hlp-row-actions">
          <button type="button" class="hlp-chip ${b.enabled ? "active" : ""}" data-hlp-builtin-toggle="${b.id}" aria-pressed="${b.enabled}">${b.enabled ? "Activa" : "Inactiva"}</button>
          <button type="button" class="hlp-chip" data-hlp-builtin-move="${b.id}" data-dir="-1" aria-label="Subir ${attr(b.name)}">Subir</button>
          <button type="button" class="hlp-chip" data-hlp-builtin-move="${b.id}" data-dir="1" aria-label="Bajar ${attr(b.name)}">Bajar</button>
        </div>
      </div>`
    )
    .join("");
}

function customRowsHtml(): string {
  const list = orderedCustom();
  const editingDraft = panel.adding || panel.editing ? actionFormHtml() : "";
  if (!list.length && !panel.adding) {
    return `<p class="sheet-placeholder">Aún no hay acciones propias.</p>${editingDraft}`;
  }
  const rows = list
    .map(
      (a) => `<div class="hlp-row">
        <div class="hlp-row-main">
          <div class="hlp-row-title">${escapeHtml(a.name)} <span class="hlp-badge">${a.enabled ? "Activa" : "Inactiva"}</span></div>
          <div class="hlp-row-sub">${escapeHtml(a.template)} · ${a.share ? "Compartir" : "Copiar"}</div>
        </div>
        <div class="hlp-row-actions">
          <button type="button" class="hlp-chip ${a.enabled ? "active" : ""}" data-hlp-action-toggle="${attr(a.id)}">${a.enabled ? "Desactivar" : "Activar"}</button>
          <button type="button" class="hlp-chip" data-hlp-action-edit="${attr(a.id)}">Editar</button>
          <button type="button" class="hlp-chip" data-hlp-action-move="${attr(a.id)}" data-dir="-1" aria-label="Subir ${attr(a.name)}">Subir</button>
          <button type="button" class="hlp-chip" data-hlp-action-move="${attr(a.id)}" data-dir="1" aria-label="Bajar ${attr(a.name)}">Bajar</button>
          <button type="button" class="hlp-chip hlp-chip-danger" data-hlp-action-delete="${attr(a.id)}">Eliminar</button>
        </div>
      </div>${panel.editing === a.id ? editingDraft : ""}`
    )
    .join("");
  return `${rows}${panel.editing ? "" : editingDraft}`;
}

function actionFormHtml(): string {
  const d = panel.draft;
  return `<div class="hlp-form">
    <label class="hlp-label">Nombre
      <input type="text" class="hlp-input" data-hlp-field="name" value="${attr(d.name)}" placeholder="Ej.: Cita WhatsApp" autocomplete="off">
    </label>
    <label class="hlp-label">Plantilla
      <textarea class="hlp-input" data-hlp-field="template" rows="2">${escapeHtml(d.template)}</textarea>
    </label>
    ${buildingForm}
    <div class="hlp-row-actions">
      <button type="button" class="hlp-chip ${d.share ? "active" : ""}" data-hlp-draft-share="1" aria-pressed="${d.share}">${d.share ? "Compartir" : "Copiar"}</button>
      <button type="button" class="m3-btn btn-tonal hlp-btn" data-hlp-draft-save="1">Guardar</button>
      <button type="button" class="m3-btn btn-tonal hlp-btn" data-hlp-draft-cancel="1">Cancelar</button>
    </div>
  </div>`;
}

function panelActionsHtml(): string {
  const tabs = panelTabsHtml();
  const colorDots = HIGHLIGHT_COLORS.map(
    (c) =>
      `<button type="button" class="hl-dot hl-c-${c} ${settings.defaultColor === c ? "active" : ""}" data-hlp-default-color="${c}" aria-label="${COLOR_LABELS[c]}" title="${COLOR_LABELS[c]}"></button>`
  ).join("");
  return `${tabs}
    <div class="sheet-section-label">Color por defecto</div>
    <div class="hlp-color-settings" role="group" aria-label="Color por defecto">${colorDots}</div>
    <div class="sheet-section-label">Acciones integradas</div>
    ${builtinRowsHtml()}
    <div class="sheet-section-label">Plantilla de cita</div>
    <label class="hlp-label">Texto al usar Copiar cita
      <textarea class="hlp-input" data-hlp-citation="1" rows="2">${escapeHtml(settings.citationTemplate)}</textarea>
    </label>
    ${buildingForm}
    <div class="hlp-save-row"><button type="button" class="m3-btn btn-tonal hlp-btn" data-hlp-save-citation="1">Guardar plantilla</button></div>
    <div class="sheet-section-label">Acciones personalizadas</div>
    ${customRowsHtml()}
    <div class="hlp-save-row"><button type="button" class="m3-btn btn-filled hlp-btn" data-hlp-action-new="1">Nueva acción</button></div>`;
}

function syncDraftFromDom(): void {
  const body = byId("sheet-body");
  const nameEl = body?.querySelector<HTMLInputElement>('[data-hlp-field="name"]');
  const templateEl = body?.querySelector<HTMLTextAreaElement>('[data-hlp-field="template"]');
  if (nameEl) panel.draft.name = nameEl.value;
  if (templateEl) panel.draft.template = templateEl.value;
}

function onPanelInput(e: Event): void {
  const el = e.target as HTMLElement | null;
  if (!el || typeof el.getAttribute !== "function") return;
  const field = el.getAttribute("data-hlp-field");
  if (field === "name") panel.draft.name = (el as HTMLInputElement).value;
  else if (field === "template") panel.draft.template = (el as HTMLTextAreaElement).value;
}

function moveInArray<T>(list: readonly T[], from: number, dir: number): T[] {
  const to = from + dir;
  if (from < 0 || to < 0 || to >= list.length) return list.slice();
  const copy = list.slice();
  const [item] = copy.splice(from, 1);
  copy.splice(to, 0, item);
  return copy;
}

function exportJson(): void {
  const payload = {
    app: "bss",
    kind: "highlights-export",
    version: 1,
    exportedAt: nowIso(),
    highlights,
    actions: orderedCustom(),
    settings,
  };
  try {
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "bss-marcadores.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast("Archivo exportado.");
  } catch {
    toast("No se pudo exportar.");
  }
}

function triggerImport(): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "application/json,.json";
  input.style.display = "none";
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (!file) {
      input.remove();
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      void applyImport(String(reader.result || "")).finally(() => input.remove());
    };
    reader.onerror = () => {
      toast("No se pudo leer el archivo.");
      input.remove();
    };
    reader.readAsText(file);
  });
  document.body.appendChild(input);
  input.click();
}

function sanitizeHighlight(raw: any): Highlight | null {
  if (!raw || typeof raw !== "object") return null;
  if (typeof raw.id !== "string" || !raw.id) return null;
  if (typeof raw.versionId !== "string" || typeof raw.bookFile !== "string") return null;
  const color = isValidColor(raw.color) ? raw.color : null;
  const scope = raw.scope === "phrase" ? "phrase" : raw.scope === "verse" ? "verse" : null;
  if (!color || !scope) return null;
  const chapter = Number(raw.chapter);
  const verse = Number(raw.verse);
  if (!Number.isFinite(chapter) || !Number.isFinite(verse)) return null;
  const now = nowIso();
  const h: Highlight = {
    id: raw.id,
    versionId: raw.versionId,
    bookFile: raw.bookFile,
    chapter,
    verse,
    scope,
    color,
    text: typeof raw.text === "string" ? raw.text : "",
    ref: typeof raw.ref === "string" ? raw.ref : "",
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : now,
  };
  if (typeof raw.segmentId === "string") h.segmentId = raw.segmentId;
  if (typeof raw.note === "string") h.note = raw.note;
  if (scope === "phrase") {
    const start = Number(raw.start);
    const end = Number(raw.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
    h.start = start;
    h.end = end;
  }
  return h;
}

function sanitizeAction(raw: any): CustomAction | null {
  if (!raw || typeof raw !== "object") return null;
  if (typeof raw.id !== "string" || !raw.id) return null;
  if (typeof raw.name !== "string" || !raw.name.trim()) return null;
  if (typeof raw.template !== "string" || !raw.template.trim()) return null;
  const a: CustomAction = {
    id: raw.id,
    name: raw.name.trim(),
    template: raw.template,
    enabled: raw.enabled !== false,
    order: typeof raw.order === "number" && Number.isFinite(raw.order) ? raw.order : actions.length,
  };
  if (typeof raw.icon === "string") a.icon = raw.icon;
  if (raw.share === true) a.share = true;
  return a;
}

async function applyImport(raw: string): Promise<void> {
  let data: any;
  try {
    data = JSON.parse(raw);
  } catch {
    toast("Archivo JSON no válido.");
    return;
  }
  const inHighlights = Array.isArray(data?.highlights) ? data.highlights : [];
  const inActions = Array.isArray(data?.actions) ? data.actions : [];
  let countH = 0;
  let countA = 0;
  for (const item of inHighlights) {
    const h = sanitizeHighlight(item);
    if (!h) continue;
    await saveHighlightRecord(h);
    countH += 1;
  }
  for (const item of inActions) {
    const a = sanitizeAction(item);
    if (!a) continue;
    await saveActionRecord(a);
    countA += 1;
  }
  if (data?.settings && typeof data.settings === "object") {
    settings = normalizeSettings(data.settings);
    await saveSettingsRecord();
  }
  renderPanel();
  toast(`Importados: ${countH} marcador(es), ${countA} acción(es).`);
  applyDecorations();
  scheduleMenuEnhance();
}

function onPanelClick(e: MouseEvent): void {
  const target = e.target as Element | null;
  if (!target || typeof target.closest !== "function") return;
  const find = (sel: string): Element | null => target.closest(sel);
  const body = byId("sheet-body");

  const tabBtn = find("[data-hlp-tab]");
  if (tabBtn) {
    panel.tab = tabBtn.getAttribute("data-hlp-tab") === "actions" ? "actions" : "list";
    panel.editing = null;
    panel.adding = false;
    renderPanel();
    return;
  }

  const retryBtn = find("[data-hlp-retry]");
  if (retryBtn) {
    loaded = false;
    loadedPromise = null;
    loadError = null;
    openPanel(panel.tab);
    return;
  }

  const fColor = find("[data-hlp-filter-color]");
  if (fColor) {
    const value = fColor.getAttribute("data-hlp-filter-color") || "all";
    panel.color = value === "all" || !isValidColor(value) ? "all" : value;
    renderPanel();
    return;
  }
  const fVersion = find("[data-hlp-filter-version]");
  if (fVersion) {
    panel.versionId = fVersion.getAttribute("data-hlp-filter-version") || "all";
    renderPanel();
    return;
  }
  const sortBtn = find("[data-hlp-sort]");
  if (sortBtn) {
    panel.sort = sortBtn.getAttribute("data-hlp-sort") === "ref" ? "ref" : "recent";
    renderPanel();
    return;
  }
  const openBtn = find("[data-hlp-open]");
  if (openBtn) {
    const id = openBtn.getAttribute("data-hlp-open") || "";
    const h = highlights.find((x) => x.id === id);
    if (!h) return;
    if (!hasAction("reading:open")) {
      toast("No se puede abrir Lectura en esta versión de la app.");
      return;
    }
    closeSheet();
    void runAction("reading:open", h.bookFile, h.chapter, h.verse);
    return;
  }
  if (find("[data-hlp-export]")) {
    exportJson();
    return;
  }
  if (find("[data-hlp-import]")) {
    triggerImport();
    return;
  }

  const defaultBtn = find("[data-hlp-default-color]");
  if (defaultBtn) {
    const c = defaultBtn.getAttribute("data-hlp-default-color");
    if (isValidColor(c)) {
      settings.defaultColor = c;
      void saveSettingsRecord();
      renderPanel();
    }
    return;
  }

  const bToggle = find("[data-hlp-builtin-toggle]");
  if (bToggle) {
    const id = bToggle.getAttribute("data-hlp-builtin-toggle") || "";
    const st = settings.builtinActions[id];
    if (st) {
      st.enabled = !st.enabled;
      void saveSettingsRecord();
      renderPanel();
      scheduleMenuEnhance();
    }
    return;
  }
  const bMove = find("[data-hlp-builtin-move]");
  if (bMove) {
    const id = bMove.getAttribute("data-hlp-builtin-move") || "";
    const dir = parseInt(bMove.getAttribute("data-dir") || "0", 10) || 0;
    const arr = orderedBuiltins().map((b) => b.id);
    const idx = arr.indexOf(id);
    const moved = moveInArray(arr, idx, dir);
    moved.forEach((bid, order) => {
      if (settings.builtinActions[bid]) settings.builtinActions[bid].order = order;
    });
    void saveSettingsRecord();
    renderPanel();
    scheduleMenuEnhance();
    return;
  }

  if (find("[data-hlp-save-citation]")) {
    const ta = body?.querySelector<HTMLTextAreaElement>('[data-hlp-citation="1"]');
    const value = (ta ? ta.value : settings.citationTemplate).trim();
    if (!value) {
      toast("La plantilla de cita no puede estar vacía.");
      return;
    }
    settings.citationTemplate = value;
    void saveSettingsRecord();
    toast("Plantilla guardada.");
    return;
  }

  if (find("[data-hlp-action-new]")) {
    panel.adding = true;
    panel.editing = null;
    panel.draft = { name: "", template: DEFAULT_CITATION_TEMPLATE, share: false };
    renderPanel();
    return;
  }

  const aToggle = find("[data-hlp-action-toggle]");
  if (aToggle) {
    const id = aToggle.getAttribute("data-hlp-action-toggle") || "";
    const a = actions.find((x) => x.id === id);
    if (a) {
      a.enabled = !a.enabled;
      void saveActionRecord(a);
      renderPanel();
      scheduleMenuEnhance();
    }
    return;
  }
  const aEdit = find("[data-hlp-action-edit]");
  if (aEdit) {
    const id = aEdit.getAttribute("data-hlp-action-edit") || "";
    const a = actions.find((x) => x.id === id);
    if (a) {
      panel.editing = id;
      panel.adding = false;
      panel.draft = { name: a.name, template: a.template, share: a.share === true };
      renderPanel();
    }
    return;
  }
  const aMove = find("[data-hlp-action-move]");
  if (aMove) {
    const id = aMove.getAttribute("data-hlp-action-move") || "";
    const dir = parseInt(aMove.getAttribute("data-dir") || "0", 10) || 0;
    const list = orderedCustom();
    const idx = list.findIndex((a) => a.id === id);
    const moved = moveInArray(list, idx, dir);
    moved.forEach((a, order) => {
      a.order = order;
      void storePut("actions", a);
    });
    actions = moved;
    renderPanel();
    scheduleMenuEnhance();
    return;
  }
  const aDelete = find("[data-hlp-action-delete]");
  if (aDelete) {
    const id = aDelete.getAttribute("data-hlp-action-delete") || "";
    void removeActionRecord(id).then(() => {
      if (panel.editing === id) {
        panel.editing = null;
        panel.adding = false;
      }
      renderPanel();
      scheduleMenuEnhance();
      toast("Acción eliminada.");
    });
    return;
  }

  if (find("[data-hlp-draft-share]")) {
    syncDraftFromDom();
    panel.draft.share = !panel.draft.share;
    renderPanel();
    return;
  }
  if (find("[data-hlp-draft-cancel]")) {
    panel.editing = null;
    panel.adding = false;
    renderPanel();
    return;
  }
  if (find("[data-hlp-draft-save]")) {
    syncDraftFromDom();
    const check = validateActionDraft(panel.draft);
    if (!check.ok) {
      toast(check.error);
      return;
    }
    const name = panel.draft.name.trim();
    const template = panel.draft.template.trim();
    if (panel.editing) {
      const a = actions.find((x) => x.id === panel.editing);
      if (a) {
        a.name = name;
        a.template = template;
        if (panel.draft.share) a.share = true;
        else delete a.share;
        void saveActionRecord(a).then(() => {
          panel.editing = null;
          renderPanel();
          scheduleMenuEnhance();
          toast("Acción guardada.");
        });
      }
    } else {
      const nextOrder = actions.reduce((max, a) => Math.max(max, a.order), -1) + 1;
      const newAction: CustomAction = {
        id: uid("act"),
        name,
        template,
        enabled: true,
        order: nextOrder,
      };
      if (panel.draft.share) newAction.share = true;
      void saveActionRecord(newAction).then(() => {
        panel.adding = false;
        renderPanel();
        scheduleMenuEnhance();
        toast("Acción creada.");
      });
    }
  }
}

/* ---------- Inicialización y registro ---------- */

function initHighlights(): void {
  const container = byId("verses-container");
  if (container) {
    const mo = new MutationObserver(() => scheduleApply());
    mo.observe(container, { childList: true });
  }

  const sheet = byId("bottom-sheet");
  if (sheet) {
    const smo = new MutationObserver(() => {
      if (sheet.classList.contains("open")) hideSelectionBar();
      scheduleMenuEnhance();
    });
    smo.observe(sheet, { attributes: true, attributeFilter: ["class"], childList: true, subtree: true });
  }

  document.addEventListener("click", onDocumentClick, true);
  document.addEventListener("contextmenu", (e) => {
    const target = e.target as Element | null;
    if (!target || typeof target.closest !== "function" || !target.closest("#verses-container")) return;
    const sel = typeof window.getSelection === "function" ? window.getSelection() : null;
    if (sel && sel.rangeCount > 0 && !sel.isCollapsed) e.preventDefault();
  });
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (!byId("hl-selection-bar") && !byId("hl-selection-more")) return;
      const target = e.target as Element | null;
      if (!target || typeof target.closest !== "function") return;
      if (target.closest("#hl-selection-bar, #hl-selection-more, #verses-container .verse-text")) return;
      hideSelectionBar();
    },
    true
  );
  document.addEventListener(
    "scroll",
    () => {
      if (byId("hl-selection-bar") || byId("hl-selection-more")) hideSelectionBar();
    },
    true
  );
  document.addEventListener("selectionchange", scheduleSelectionCheck);
  document.addEventListener("mouseup", () => window.setTimeout(onSelectionMaybe, 10));
  document.addEventListener(
    "touchend",
    () => {
      window.setTimeout(onSelectionMaybe, 180);
    },
    { passive: true }
  );

  on("chapter:loaded", () => {
    hideSelectionBar();
    pendingPhrase = null;
    closePalette();
    scheduleApply();
  });
  on("verse:selected", () => scheduleApply());
  on("version:changed", () => {
    hideSelectionBar();
    pendingPhrase = null;
    closePalette();
    scheduleApply();
  });

  void ensureLoaded().then(() => scheduleApply());
}

export function register(): void {
  const tools: { id: string; label: string }[] = [
    { id: "hl-resaltar", label: "Resaltar" },
    { id: "hl-quitar-resaltado", label: "Quitar resaltado" },
    { id: "hl-copiar-versiculo", label: "Copiar versículo" },
    { id: "hl-copiar-cita", label: "Copiar cita" },
    { id: "hl-compartir", label: "Compartir" },
    { id: "hl-crear-nota", label: "Crear nota" },
  ];
  for (const t of tools) registerVerseTool(t);

  registerGlobalTool({
    key: "marcadores",
    label: "Marcadores",
    short: "Resaltados",
    ico: "◈",
    open: () => openPanel("list"),
  });

  registerAction("highlights:open", (tab?: "list" | "actions") => openPanel(tab === "actions" ? "actions" : "list"));
  registerInit(initHighlights);
}
