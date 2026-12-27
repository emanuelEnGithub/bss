import { scheduleVerseNoteSave, flushVault } from "../core/vault/store.ts";
import { byId } from "./data.ts";
import { bumpSheetToken, state } from "./state.ts";

/** Host único de la hoja inferior (bottom sheet): abrir, cerrar y chrome común. */

export interface SheetHandlers {
  click?: (e: MouseEvent) => void;
  input?: (e: Event) => void;
  keydown?: (e: KeyboardEvent) => void;
}

export function getSheetToken(): number {
  return state.sheetToken;
}

export function openSheetView(title: string, html: string, handlers?: SheetHandlers): void {
  const sheet = byId("bottom-sheet");
  const titleEl = byId("sheet-title");
  const body = byId("sheet-body");
  if (!sheet || !titleEl || !body) return;
  bumpSheetToken();
  titleEl.textContent = title;
  body.innerHTML = html;
  body.scrollTop = 0;
  body.onclick = handlers?.click ?? null;
  body.oninput = handlers?.input ?? null;
  body.onkeydown = handlers?.keydown ?? null;
  sheet.classList.remove("sheet-full");
  sheet.classList.add("open");
  sheet.setAttribute("aria-hidden", "false");
}

export function closeSheet(): void {
  bumpSheetToken();
  // Vuelca ya lo escrito en la nota del versículo (aunque no se haya cumplido el debounce).
  byId("sheet-body")
    ?.querySelectorAll<HTMLTextAreaElement>("textarea[data-segment-id]")
    .forEach((ta) => {
      const segId = ta.getAttribute("data-segment-id");
      if (segId) scheduleVerseNoteSave(segId, ta.value);
    });
  void flushVault();
  const sheet = byId("bottom-sheet");
  if (!sheet) return;
  sheet.classList.remove("sheet-full");
  sheet.classList.remove("open");
  sheet.setAttribute("aria-hidden", "true");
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
    if (e.key === "Escape") closeSheet();
  });
}
