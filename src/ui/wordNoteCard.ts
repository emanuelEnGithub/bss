/**
 * Tarjeta flotante cuadrada de Nota de palabra (marcador).
 * Se abre sobre la palabra/rango subrayado (o desde `bookmark_add` del MAS),
 * con autosave, eliminar con toast y "Ver en Notas". Popover, nunca modal.
 */
import "./wordNoteCard.css";
import { state } from "../app/state.ts";
import { emit, on } from "../app/bus.ts";
import { hasAction, runAction } from "../app/registry.ts";
import {
  formatWordNoteRef,
  parseSegmentLocation,
  type WordNote,
  type WordNoteDraft,
} from "../core/wordNotes.ts";
import {
  deleteWordNote,
  ensureWordNotesLoaded,
  findWordNoteForRange,
  getWordNote,
  saveWordNote,
} from "../core/wordNoteStore.ts";
import { icon } from "./icons.ts";

interface ActiveCard {
  noteId: string | null;
  draft: WordNoteDraft;
  body: string;
  savedBody: string;
}

const AUTOSAVE_MS = 300;
const TOAST_MS = 2000;
const CARD_MARGIN = 8;
const CARD_GAP = 10;
const CARD_FALLBACK_SIZE = 240;

let card: HTMLElement | null = null;
let input: HTMLTextAreaElement | null = null;
let toast: HTMLElement | null = null;
let active: ActiveCard | null = null;
let saveTimer = 0;
let toastTimer = 0;
let initialized = false;
let opChain: Promise<void> = Promise.resolve();

function enqueue(fn: () => Promise<void>): Promise<void> {
  opChain = opChain.then(fn).catch((err) => {
    console.error(err);
    showToast("Error al guardar");
  });
  return opChain;
}

function showToast(message: string): void {
  ensureElements();
  if (!toast) return;
  toast.textContent = message;
  toast.hidden = false;
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    if (toast) toast.hidden = true;
  }, TOAST_MS);
}

/* ---------- DOM de la tarjeta ---------- */

function ensureElements(): void {
  if (typeof document === "undefined" || !document.body) return;
  if (!card) {
    card = document.createElement("div");
    card.id = "wordnote-card";
    card.className = "wordnote-card";
    card.hidden = true;
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-label", "Nota de palabra");
    card.setAttribute("aria-hidden", "true");
    card.innerHTML = `<div class="wordnote-head">
        <span class="wordnote-title">Nota</span>
        <div class="wordnote-head-actions">
          <button type="button" class="wordnote-icon-btn" data-wn-action="edit" aria-label="Editar nota" title="Editar">${icon("edit", {
            size: 20,
          })}</button>
          <button type="button" class="wordnote-icon-btn" data-wn-action="close" aria-label="Cerrar" title="Cerrar">${icon(
            "close",
            { size: 20 }
          )}</button>
        </div>
      </div>
      <textarea class="wordnote-input" data-wn-input placeholder="Escribe una nota…" aria-label="Nota de palabra" spellcheck="false"></textarea>
      <div class="wordnote-foot">
        <button type="button" class="wordnote-icon-btn wordnote-delete" data-wn-action="delete" aria-label="Eliminar nota" title="Eliminar nota">${icon(
          "delete",
          { size: 20 }
        )}</button>
        <button type="button" class="wordnote-open" data-wn-action="open" aria-label="Ver en Notas" title="Ver en Notas">${icon(
          "open_in_new",
          { size: 18 }
        )}<span>Ver en Notas</span></button>
      </div>
      <span class="wordnote-arrow" data-wn-arrow aria-hidden="true"></span>`;
    document.body.appendChild(card);
    input = card.querySelector<HTMLTextAreaElement>("[data-wn-input]");
    card.addEventListener("click", onCardClick);
    card.addEventListener("input", onCardInput);
  }
  if (!toast) {
    toast = document.createElement("div");
    toast.id = "wordnote-toast";
    toast.className = "wordnote-toast";
    toast.setAttribute("role", "status");
    toast.setAttribute("aria-live", "polite");
    toast.hidden = true;
    document.body.appendChild(toast);
  }
}

function hideCard(): void {
  if (!card) return;
  card.hidden = true;
  card.classList.remove("open");
  card.setAttribute("aria-hidden", "true");
  card.removeAttribute("data-wordnote-id");
}

/* ---------- Anclaje y posición ---------- */

function findVerseText(draft: Pick<WordNoteDraft, "segmentId" | "bookFile" | "chapter" | "verse">): HTMLElement | null {
  const container = document.getElementById("verses-container");
  if (!container) return null;
  const verses = container.querySelectorAll<HTMLElement>(".verse");
  if (draft.segmentId) {
    for (const verse of verses) {
      if (verse.getAttribute("data-segment-id") === draft.segmentId) {
        return verse.querySelector<HTMLElement>(".verse-text");
      }
    }
  }
  if (draft.bookFile && draft.chapter && draft.verse) {
    for (const verse of verses) {
      const sid = verse.getAttribute("data-segment-id") || "";
      if (!sid) continue;
      const loc = parseSegmentLocation(sid, state.currentVersionId);
      if (loc.bookFile === draft.bookFile && loc.chapter === draft.chapter && loc.verse === draft.verse) {
        return verse.querySelector<HTMLElement>(".verse-text");
      }
    }
  }
  return null;
}

function findSegmentIdForNote(note: WordNote): string {
  const container = document.getElementById("verses-container");
  if (!container) return "";
  for (const verse of container.querySelectorAll<HTMLElement>(".verse")) {
    const sid = verse.getAttribute("data-segment-id") || "";
    if (!sid) continue;
    const loc = parseSegmentLocation(sid, state.currentVersionId);
    if (loc.bookFile === note.bookFile && loc.chapter === note.chapter && loc.verse === note.verse) return sid;
  }
  return "";
}

function rangeForOffsets(root: HTMLElement, start: number, end: number): Range | null {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let pos = 0;
  let startNode: Text | null = null;
  let startOffset = 0;
  let endNode: Text | null = null;
  let endOffset = 0;
  let node: Node | null = walker.nextNode();
  while (node) {
    const text = node as Text;
    const len = text.data.length;
    if (!startNode && start <= pos + len) {
      startNode = text;
      startOffset = Math.max(0, Math.min(start - pos, len));
    }
    if (!endNode && end <= pos + len) {
      endNode = text;
      endOffset = Math.max(0, Math.min(end - pos, len));
    }
    pos += len;
    if (startNode && endNode) break;
    node = walker.nextNode();
  }
  if (!startNode || !endNode) return null;
  const range = document.createRange();
  try {
    range.setStart(startNode, startOffset);
    range.setEnd(endNode, endOffset);
  } catch {
    return null;
  }
  if (range.collapsed) return null;
  return range;
}

function rectForDraft(draft: WordNoteDraft): DOMRect | null {
  const textEl = findVerseText(draft);
  if (!textEl) return null;
  const full = textEl.textContent || "";
  const start = Math.max(0, Math.min(draft.start, full.length));
  const end = Math.max(start + 1, Math.min(draft.end, full.length));
  const range = rangeForOffsets(textEl, start, Math.min(end, full.length));
  if (range) {
    const rect = range.getBoundingClientRect();
    if (rect.width > 0 || rect.height > 0) return rect;
  }
  const fallback = textEl.getBoundingClientRect();
  return fallback.width || fallback.height ? fallback : null;
}

function positionCard(): void {
  if (!active || !card || card.hidden) return;
  const rect = rectForDraft(active.draft);
  const vv = window.visualViewport;
  const vLeft = vv?.offsetLeft ?? 0;
  const vTop = vv?.offsetTop ?? 0;
  const vw = vv?.width ?? (window.innerWidth || document.documentElement.clientWidth || 390);
  const vh = vv?.height ?? (window.innerHeight || document.documentElement.clientHeight || 844);
  const cw = card.offsetWidth || CARD_FALLBACK_SIZE;
  const ch = card.offsetHeight || CARD_FALLBACK_SIZE;
  const minLeft = vLeft + CARD_MARGIN;
  const maxLeft = Math.max(minLeft, vLeft + vw - CARD_MARGIN - cw);
  const minTop = vTop + CARD_MARGIN;
  const maxTop = Math.max(minTop, vTop + vh - CARD_MARGIN - ch);
  let placement: "above" | "below";
  let left: number;
  let top: number;
  let anchorX: number;
  if (rect) {
    placement = rect.top - ch - CARD_GAP >= minTop ? "above" : "below";
    if (placement === "below" && rect.bottom + ch + CARD_GAP > vTop + vh - CARD_MARGIN) {
      placement = rect.top - vTop >= vTop + vh - rect.bottom ? "above" : "below";
    }
    top = placement === "above" ? rect.top - ch - CARD_GAP : rect.bottom + CARD_GAP;
    left = rect.left + rect.width / 2 - cw / 2;
    anchorX = rect.left + rect.width / 2;
  } else {
    placement = "above";
    top = vTop + (vh - ch) / 2;
    left = vLeft + (vw - cw) / 2;
    anchorX = vLeft + vw / 2;
  }
  left = Math.max(minLeft, Math.min(left, maxLeft));
  top = Math.max(minTop, Math.min(top, maxTop));
  const arrowX = Math.max(20, Math.min(anchorX - left, Math.max(20, cw - 20)));
  card.style.left = `${Math.round(left)}px`;
  card.style.top = `${Math.round(top)}px`;
  card.style.setProperty("--wn-arrow-x", `${Math.round(arrowX)}px`);
  card.dataset.placement = placement;
}

/* ---------- Guardado y acciones ---------- */

function saveToken(token: ActiveCard, body: string): Promise<WordNote | null> {
  return saveWordNote({
    id: token.noteId || undefined,
    versionId: token.draft.versionId,
    segmentId: token.draft.segmentId,
    bookFile: token.draft.bookFile,
    chapter: token.draft.chapter,
    verse: token.draft.verse,
    start: token.draft.start,
    end: token.draft.end,
    text: token.draft.text,
    body,
  });
}

function scheduleAutosave(): void {
  if (saveTimer) window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    saveTimer = 0;
    const token = active;
    if (!token) return;
    const body = token.body;
    if (!body.trim() || body === token.savedBody) return;
    void enqueue(async () => {
      if (!body.trim() || body === token.savedBody) return;
      const saved = await saveToken(token, body);
      if (!saved) return;
      token.noteId = saved.id;
      token.savedBody = saved.body;
      if (active === token && card) card.setAttribute("data-wordnote-id", saved.id);
      emit("wordnotes:changed");
    });
  }, AUTOSAVE_MS);
}

async function flushActiveSave(): Promise<void> {
  if (saveTimer) {
    window.clearTimeout(saveTimer);
    saveTimer = 0;
  }
  const token = active;
  if (!token) return;
  const body = token.body;
  if (!body.trim() || body === token.savedBody) return;
  await enqueue(async () => {
    if (!body.trim() || body === token.savedBody) return;
    const saved = await saveToken(token, body);
    if (!saved) return;
    token.noteId = saved.id;
    token.savedBody = saved.body;
    emit("wordnotes:changed");
  });
}

/** Cierra la tarjeta: guarda si hay texto o elimina el marcador si quedó vacía. */
async function closeCard(): Promise<void> {
  if (saveTimer) {
    window.clearTimeout(saveTimer);
    saveTimer = 0;
  }
  const token = active;
  if (!token) return;
  active = null;
  hideCard();
  const body = token.body;
  await enqueue(async () => {
    if (body.trim()) {
      if (body === token.savedBody && token.noteId) return;
      const saved = await saveToken(token, body);
      if (!saved) return;
      token.noteId = saved.id;
      token.savedBody = saved.body;
      emit("wordnotes:changed");
    } else if (token.noteId) {
      const id = token.noteId;
      token.noteId = null;
      const ok = await deleteWordNote(id);
      if (!ok) throw new Error("No se pudo eliminar la nota de palabra.");
      emit("wordnotes:changed");
    }
  });
}

async function deleteActive(): Promise<void> {
  if (saveTimer) {
    window.clearTimeout(saveTimer);
    saveTimer = 0;
  }
  const token = active;
  if (!token) return;
  active = null;
  hideCard();
  const id = token.noteId;
  if (!id) return;
  await enqueue(async () => {
    token.noteId = null;
    const ok = await deleteWordNote(id);
    if (!ok) throw new Error("No se pudo eliminar la nota de palabra.");
    emit("wordnotes:changed");
  });
  if (getWordNote(id)) return;
  showToast("Nota eliminada");
}

async function openActiveInVault(): Promise<void> {
  if (saveTimer) {
    window.clearTimeout(saveTimer);
    saveTimer = 0;
  }
  const token = active;
  if (!token) return;
  active = null;
  hideCard();
  const body = token.body;
  await enqueue(async () => {
    if (!body.trim()) return;
    if (body === token.savedBody && token.noteId) return;
    const saved = await saveToken(token, body);
    if (!saved) return;
    token.noteId = saved.id;
    token.savedBody = saved.body;
    emit("wordnotes:changed");
  });
  const id = token.noteId;
  if (!id) return;
  if (hasAction("vault:openWordNote")) runAction("vault:openWordNote", id);
  else emit("wordnote:openInVault", { id });
}

function showCard(next: ActiveCard, focusInput: boolean): void {
  ensureElements();
  if (!card || !input) return;
  if (saveTimer) {
    window.clearTimeout(saveTimer);
    saveTimer = 0;
  }
  active = next;
  input.value = next.body;
  card.hidden = false;
  card.classList.add("open");
  card.setAttribute("aria-hidden", "false");
  card.setAttribute("data-wordnote-id", next.noteId || "");
  positionCard();
  requestAnimationFrame(() => positionCard());
  if (focusInput) {
    window.setTimeout(() => {
      if (active === next) input?.focus();
    }, 40);
  }
}

function openExisting(note: WordNote, segmentId?: string): void {
  const sid = segmentId || findSegmentIdForNote(note);
  const draft: WordNoteDraft = {
    versionId: note.versionId,
    bookFile: note.bookFile,
    chapter: note.chapter,
    verse: note.verse,
    ref: formatWordNoteRef(note),
    segmentId: sid,
    start: note.start,
    end: note.end,
    text: note.text,
  };
  showCard({ noteId: note.id, draft, body: note.body, savedBody: note.body }, false);
}

/* ---------- API pública ---------- */

/**
 * Abre la tarjeta para un rango [start, end) de un versículo: si ya existe una
 * nota en ese rango/palabra la abre; si no, abre una tarjeta vacía para escribir.
 */
export async function openWordNoteForRange(
  segmentId: string,
  start: number,
  end: number,
  text?: string
): Promise<void> {
  ensureElements();
  await ensureWordNotesLoaded();
  const versionId = state.currentVersionId;
  const s = Math.max(0, Math.floor(Number(start)));
  const e = Math.floor(Number(end));
  if (!segmentId || !Number.isFinite(s) || !Number.isFinite(e) || e <= s) return;
  const existing = findWordNoteForRange(versionId, segmentId, s, e);
  if (existing) {
    if (active?.noteId === existing.id) {
      positionCard();
      return;
    }
    if (active) await closeCard();
    openExisting(existing, segmentId);
    return;
  }
  if (active) await closeCard();
  const loc = parseSegmentLocation(segmentId, versionId);
  const draft: WordNoteDraft = {
    ...loc,
    segmentId,
    start: s,
    end: e,
    text: text ?? "",
  };
  showCard({ noteId: null, draft, body: "", savedBody: "" }, true);
}

/** Abre la tarjeta de una nota de palabra existente (p. ej. al tocar el subrayado). */
export async function openWordNote(noteId: string, segmentId?: string): Promise<void> {
  ensureElements();
  await ensureWordNotesLoaded();
  const note = getWordNote(noteId);
  if (!note) return;
  if (active?.noteId === note.id) {
    positionCard();
    return;
  }
  if (active) await closeCard();
  openExisting(note, segmentId);
}

export async function closeWordNoteCard(): Promise<void> {
  await closeCard();
}

/* ---------- Eventos ---------- */

function onCardClick(e: MouseEvent): void {
  const target = e.target as Element | null;
  const btn = target && typeof target.closest === "function" ? target.closest("[data-wn-action]") : null;
  if (!btn) return;
  const action = btn.getAttribute("data-wn-action") || "";
  if (action === "edit") {
    if (input) {
      input.focus();
      const len = input.value.length;
      try {
        input.setSelectionRange(len, len);
      } catch {
        /* sin selección */
      }
    }
  } else if (action === "close") {
    void closeCard();
  } else if (action === "delete") {
    void deleteActive();
  } else if (action === "open") {
    void openActiveInVault();
  }
}

function onCardInput(): void {
  if (!active || !input) return;
  active.body = input.value;
  scheduleAutosave();
}

function onDocumentPointerDown(e: Event): void {
  if (!active) return;
  const target = e.target as Element | null;
  if (!target || typeof target.closest !== "function") return;
  if (card && card.contains(target)) return;
  if (target.closest(".word-note-mark")) return;
  if (target.closest("#wordnote-toast")) return;
  void closeCard();
}

function onDocumentClickCapture(e: MouseEvent): void {
  const target = e.target as Element | null;
  if (!target || typeof target.closest !== "function") return;
  const mark = target.closest(".word-note-mark");
  if (!mark) return;
  e.preventDefault();
  e.stopPropagation();
  const noteId = mark.getAttribute("data-word-note-id") || "";
  if (!noteId) return;
  const segmentId = mark.closest(".verse")?.getAttribute("data-segment-id") || undefined;
  window.getSelection()?.removeAllRanges();
  if (active?.noteId === noteId) {
    positionCard();
    return;
  }
  void (async () => {
    await closeCard();
    await openWordNote(noteId, segmentId);
  })();
}

function onDocumentKeydownCapture(e: KeyboardEvent): void {
  if (e.key === "Escape" && active) {
    e.preventDefault();
    e.stopPropagation();
    void closeCard();
    return;
  }
  if (e.key !== "Enter" && e.key !== " ") return;
  const target = e.target as Element | null;
  if (!target || typeof target.closest !== "function") return;
  const mark = target.closest(".word-note-mark");
  if (!mark) return;
  e.preventDefault();
  e.stopPropagation();
  const noteId = mark.getAttribute("data-word-note-id") || "";
  if (!noteId) return;
  const segmentId = mark.closest(".verse")?.getAttribute("data-segment-id") || undefined;
  void (async () => {
    await closeCard();
    await openWordNote(noteId, segmentId);
  })();
}

function onWindowScroll(e: Event): void {
  if (!active) return;
  const target = e.target as Node | null;
  if (card && target && card.contains(target)) return;
  void closeCard();
}

export function initWordNoteCard(): void {
  if (initialized || typeof document === "undefined") return;
  initialized = true;
  ensureElements();
  document.addEventListener("pointerdown", onDocumentPointerDown);
  document.addEventListener("click", onDocumentClickCapture, true);
  document.addEventListener("keydown", onDocumentKeydownCapture, true);
  document.getElementById("reading-canvas")?.addEventListener(
    "scroll",
    () => {
      if (active) void closeCard();
    },
    { passive: true }
  );
  window.addEventListener("scroll", onWindowScroll, true);
  window.addEventListener("resize", () => positionCard());
  window.visualViewport?.addEventListener("resize", () => positionCard());
  window.visualViewport?.addEventListener("scroll", () => positionCard());
  window.addEventListener("pagehide", () => void flushActiveSave());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") void flushActiveSave();
  });
  on("chapter:loaded", () => void closeCard());
  on("version:changed", () => void closeCard());
  on("view:changed", (payload) => {
    const to = (payload as { to?: string } | undefined)?.to;
    if (to && to !== "lectura") void closeCard();
  });
  void ensureWordNotesLoaded()
    .then(() => emit("wordnotes:changed"))
    .catch(() => {});
}
