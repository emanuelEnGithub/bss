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
  // Reabrir el mismo host (cambio de contenido) no apila otra capa de historial.
  if (layerStack.peek()?.layer !== "sheet") pushLayer("sheet", title);
}

export function closeSheet(): void {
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
  const sheet = byId("bottom-sheet");
  if (!sheet) return;
  sheet.classList.remove("sheet-full");
  sheet.classList.remove("open");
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
    }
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
export function makeSheetHost(): SheetHost {
  return {
    setSheet: (title, html, handler) => {
      openSheetView(title, html, { click: (e) => handler(e) });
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
    if (e.key === "Escape") closeSheet();
  });
}
