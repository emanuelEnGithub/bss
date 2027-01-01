import { scheduleVerseNoteSave, flushVault, getVerseNoteText } from "../core/vault/store.ts";
import type { SheetHost } from "../ui/interlinearSheet.ts";
import {
  byId,
  bookEntry,
  escapeHtml,
  passageUnavailableMessage,
  resolveSegmentIdByNumber,
  verseNoteContext,
} from "./data.ts";
import { closeLayerFromUi, isReplayingBack, layerStack, pushLayer, registerLayerCloser } from "./history.ts";
import { runAction } from "./registry.ts";
import { bumpSheetToken, state } from "./state.ts";
import { FocusReturnStack, nextFocusIndex } from "../core/focusTrap.ts";

/** Host único de los menús y diálogos flotantes: abrir, cerrar y chrome común. */

export type SheetSize = "compact" | "default" | "wide" | "bottom";

export interface SheetOptions {
  size?: SheetSize;
  reference?: string;
}

export interface SheetHandlers {
  click?: (e: MouseEvent) => void;
  input?: (e: Event) => void;
  keydown?: (e: KeyboardEvent) => void;
}

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "summary",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

const focusReturns = new FocusReturnStack<HTMLElement>();

function isFocusable(el: HTMLElement): boolean {
  if (el.getAttribute("aria-hidden") === "true") return false;
  if (el.tabIndex < 0) return false;
  return el.getClientRects().length > 0;
}

function sheetFocusables(sheet: HTMLElement): HTMLElement[] {
  return Array.from(sheet.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(isFocusable);
}

function focusSheetContent(sheet: HTMLElement, titleEl: HTMLElement, body: HTMLElement): void {
  const bodyTarget = Array.from(body.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).find(isFocusable);
  if (bodyTarget) {
    bodyTarget.focus({ preventScroll: true });
    return;
  }
  if (!titleEl.hasAttribute("tabindex")) titleEl.setAttribute("tabindex", "-1");
  titleEl.focus({ preventScroll: true });
}

function rememberTrigger(sheet: HTMLElement): void {
  const active = document.activeElement;
  const trigger = active instanceof HTMLElement ? active : active?.parentElement ?? null;
  if (!trigger || trigger === document.body || sheet.contains(trigger)) return;
  focusReturns.push(trigger);
}

function restoreTrigger(sheet: HTMLElement): void {
  const trigger = focusReturns.pop();
  if (trigger && trigger.isConnected && trigger.getClientRects().length > 0) {
    trigger.focus({ preventScroll: true });
    return;
  }
  if (sheet.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
}

export function getSheetToken(): number {
  return state.sheetToken;
}

function setSheetReference(reference?: string): void {
  const refEl = byId("sheet-ref");
  if (!refEl) return;
  const text = String(reference || "").trim();
  refEl.textContent = text;
  refEl.hidden = !text;
}

export function openSheetView(
  title: string,
  html: string,
  handlers?: SheetHandlers,
  options: SheetOptions = {}
): void {
  const sheet = byId("bottom-sheet");
  const titleEl = byId("sheet-title");
  const body = byId("sheet-body");
  if (!sheet || !titleEl || !body) return;
  const wasOpen = sheet.classList.contains("open");
  if (!wasOpen) rememberTrigger(sheet);
  bumpSheetToken();
  titleEl.textContent = title;
  body.innerHTML = html;
  body.scrollTop = 0;
  body.onclick = handlers?.click ?? null;
  body.oninput = handlers?.input ?? null;
  body.onkeydown = handlers?.keydown ?? null;
  sheet.classList.remove("sheet-full", "sheet-compact", "sheet-wide", "sheet-bottom");
  if (options.size === "compact") sheet.classList.add("sheet-compact");
  else if (options.size === "wide") sheet.classList.add("sheet-wide");
  else if (options.size === "bottom") sheet.classList.add("sheet-bottom");
  setSheetReference(options.reference);
  sheet.classList.add("open");
  sheet.setAttribute("aria-hidden", "false");
  sheet.querySelector<HTMLElement>('[role="dialog"]')?.setAttribute("aria-modal", "true");
  if (!wasOpen || !sheet.contains(document.activeElement)) focusSheetContent(sheet, titleEl, body);
  // Reabrir el mismo host (cambio de contenido) no apila otra capa de historial.
  if (layerStack.peek()?.layer !== "sheet") pushLayer("sheet", title);
}

export function closeSheet(): void {
  const sheet = byId("bottom-sheet");
  const wasOpen = !!sheet?.classList.contains("open");
  bumpSheetToken();
  // Vuelca ya lo escrito en la nota del versículo (aunque no se haya cumplido el debounce).
  // Un textarea sin cambios no guarda nada: un versículo sin nota no crea una nota vacía.
  byId("sheet-body")
    ?.querySelectorAll<HTMLTextAreaElement>("textarea[data-segment-id]")
    .forEach((ta) => {
      const segId = ta.getAttribute("data-segment-id");
      if (!segId) return;
      const ctx = verseNoteContext(segId);
      if (ta.value === getVerseNoteText(segId, ctx)) return;
      scheduleVerseNoteSave(segId, ta.value, ctx);
    });
  void flushVault();
  if (!sheet) return;
  sheet.classList.remove("sheet-full", "sheet-compact", "sheet-wide", "sheet-bottom");
  sheet.classList.remove("open");
  setSheetReference();
  if (wasOpen) restoreTrigger(sheet);
  sheet.setAttribute("aria-hidden", "true");
  if (!isReplayingBack()) closeLayerFromUi("sheet");
}

// El atrás del sistema/navegador cierra la hoja abierta.
registerLayerCloser("sheet", () => closeSheet());

function showPassageUnavailable(): void {
  openSheetView(
    "Pasaje no disponible",
    `<p class="sheet-placeholder">${escapeHtml(passageUnavailableMessage())}</p>`,
    {
      click: (e) => {
        if ((e.target as Element).closest("[data-action='close']")) closeSheet();
      },
    },
    { size: "compact" }
  );
}

async function openVerseFromConcordance(file: string, chapter: number, verse: number): Promise<void> {
  try {
    // Se salta por número: el id de segmento cambia entre versiones.
    const segId = await resolveSegmentIdByNumber(file, chapter, verse);
    closeSheet();
    if (!segId) {
      showPassageUnavailable();
      return;
    }
    await runAction("reading:open", file, chapter, verse);
  } catch (err) {
    console.error(err);
  }
}

/** Host que reciben las hojas de herramientas para pintar su contenido y navegar. */
export function makeSheetHost(reference?: string): SheetHost {
  const ref = String(reference || "").trim();
  const options: SheetOptions = ref ? { size: "bottom", reference: ref } : { size: "wide" };
  return {
    setSheet: (title, html, handler) => {
      openSheetView(title, html, { click: (e) => handler(e) }, options);
      return getSheetToken();
    },
    token: () => getSheetToken(),
    body: () => byId("sheet-body"),
    openVerse: (file, chapter, verse) => void openVerseFromConcordance(file, chapter, verse),
    verseLabel: (file, chapter, verse) => `${bookEntry(file)?.bookName || file} ${chapter}:${verse}`,
    close: () => closeSheet(),
  };
}

export function initSheetChrome(): void {
  const sheet = byId("bottom-sheet");
  if (!sheet) return;
  sheet.querySelectorAll('[data-action="close"]').forEach((el) => {
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      closeSheet();
    });
  });
  document.addEventListener("keydown", (e) => {
    if (!sheet.classList.contains("open")) return;
    if (e.key === "Escape") {
      closeSheet();
      return;
    }
    if (e.key !== "Tab") return;
    const focusables = sheetFocusables(sheet);
    e.preventDefault();
    if (focusables.length === 0) return;
    const current = document.activeElement instanceof HTMLElement ? focusables.indexOf(document.activeElement) : -1;
    focusables[nextFocusIndex(current, focusables.length, e.shiftKey)]?.focus({ preventScroll: true });
  });
}
