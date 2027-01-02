/**
 * Integraciones bíblicas de Notebooks: reutiliza los datos y herramientas que
 * ya existen en BSS (lector, versiones locales, referencias cruzadas,
 * diccionario, Strong/interlineal y comentarios) sin duplicar funcionalidad.
 */
import { ensureBooks, loadChapter, refForSegment, verseNoteContext } from "../../app/data.ts";
import { hasAction, runAction } from "../../app/registry.ts";
import { closeSheet, makeSheetHost, openSheetView } from "../../app/sheet.ts";
import { state } from "../../app/state.ts";
import { loadCrossrefs, type Crossref } from "../../core/crossrefs.ts";
import {
  bibleRefLabelParts,
  createBlock,
  notebookDisplayTitle,
  notebookExcerpt,
} from "../../core/notebooks/blocks.ts";
import {
  createNotebook,
  ensureNotebooksLoaded,
  listNotebooks,
  saveNotebookNow,
} from "../../core/notebooks/store.ts";
import type { BibleRefBlock, NotebookDoc } from "../../core/notebooks/types.ts";
import {
  BOOKS,
  VERSIONS,
  bookByFile,
  parseRefTarget,
  resolveVersion,
} from "../../core/vault/refs.ts";
import {
  ensureVaultLoaded,
  verseKeyFromRefText,
  verseKeyFromSegmentId,
} from "../../core/vault/store.ts";
import { openCommentariesSheet } from "../../ui/commentariesSheet.ts";
import {
  openInterlinearSheet,
  openStrongByCode,
  openStrongSheet,
  type VerseContext,
} from "../../ui/interlinearSheet.ts";
import { openDialog, openSheet, showToast } from "./dialogs.ts";
import { esc, escAttr, truncate } from "./dom.ts";
import { nbIcon } from "./icons.ts";

export interface BibleRefFields {
  bookFile: string;
  bookName: string;
  chapter: number;
  verseStart: number | null;
  verseEnd: number | null;
  versionId: string;
  text: string;
  label: string;
}

export function readingVersionId(code: string): string {
  return resolveVersion(code)?.code.toLowerCase() || String(code || "rv1909").toLowerCase();
}

export function displayVersion(code: string): string {
  return resolveVersion(code)?.code || code || "RV1909";
}

export function currentVersionCode(): string {
  return resolveVersion(state.currentVersionId)?.code || "RV1909";
}

export function verseContextForBlock(block: BibleRefBlock): VerseContext {
  const label = block.label || bibleRefLabelParts(block.bookName, block.chapter, block.verseStart, block.verseEnd);
  return {
    bookFile: block.bookFile,
    chapter: block.chapter,
    verse: block.verseStart || 1,
    ref: label,
  };
}

function chapterNumbers(bookFile: string): number[] {
  const entry = state.books.find((b) => b.file === bookFile);
  if (entry && entry.chapters.length) return entry.chapters;
  return Array.from({ length: 50 }, (_v, i) => i + 1);
}

export async function loadVerseText(
  bookFile: string,
  chapter: number,
  verseStart: number | null,
  verseEnd: number | null,
  versionCode: string
): Promise<string> {
  const versionId = readingVersionId(versionCode);
  const segments = await loadChapter(bookFile, chapter, versionId);
  if (verseStart === null || verseStart === undefined) {
    return segments.map((s) => `${s.number}. ${s.text}`).join(" ");
  }
  const end = verseEnd && verseEnd > verseStart ? verseEnd : verseStart;
  const picked = segments.filter((s) => s.number >= verseStart && s.number <= end);
  if (!picked.length) throw new Error("No se encontró el versículo en esta traducción.");
  if (end > verseStart) return picked.map((s) => `${s.number}. ${s.text}`).join(" ");
  return picked[0].text;
}

export function fieldsFromBlock(block: BibleRefBlock): BibleRefFields {
  return {
    bookFile: block.bookFile,
    bookName: block.bookName,
    chapter: block.chapter,
    verseStart: block.verseStart,
    verseEnd: block.verseEnd,
    versionId: block.versionId,
    text: block.text,
    label: block.label,
  };
}

export function fieldsToBlockFields(fields: BibleRefFields): Record<string, unknown> {
  return { ...fields };
}

/* ---------- Selector de versículo (libro / capítulo / versículo / traducción) ---------- */

export interface VersePickerOptions {
  initial?: Partial<BibleRefFields>;
  title?: string;
  subtitle?: string;
  confirmLabel?: string;
  onConfirm: (fields: BibleRefFields) => void;
}

export async function openVersePicker(opts: VersePickerOptions): Promise<void> {
  try {
    await ensureBooks();
  } catch {
    /* usa la lista estática de libros y capítulos de respaldo */
  }
  const initial = opts.initial || {};
  let bookFile = initial.bookFile && bookByFile(initial.bookFile) ? initial.bookFile : state.selectedBookFile || "01";
  let chapter = Math.max(1, initial.chapter || state.selectedChapter || 1);
  let verseStart = initial.verseStart && initial.verseStart > 0 ? initial.verseStart : 1;
  let verseEnd: number | null = initial.verseEnd && initial.verseEnd > verseStart ? initial.verseEnd : null;
  let versionId = displayVersion(initial.versionId || currentVersionCode());
  let includeText = true;
  let segments: { id: string; ref: string; text: string; number: number }[] = [];
  let loadError = "";
  let loading = false;
  let loadSeq = 0;
  let refTimer: ReturnType<typeof setTimeout> | null = null;

  const bookOptions = BOOKS.map(
    (b) => `<option value="${escAttr(b.file)}"${b.file === bookFile ? " selected" : ""}>${esc(b.name)}</option>`
  ).join("");
  const versionOptions = VERSIONS.map(
    (v) => `<option value="${escAttr(v.code)}"${v.code === versionId ? " selected" : ""}>${esc(`${v.code} · ${v.name}`)}</option>`
  ).join("");

  const html = `<div class="nb-vp">
    <label class="nb-field nb-field-full">
      <span class="nb-field-label">Referencia rápida</span>
      <input id="nb-vp-ref" class="nb-input nb-field-input" type="text" placeholder="Ej.: Juan 3:16" autocomplete="off" spellcheck="false" aria-label="Referencia rápida">
    </label>
    <div class="nb-vp-grid">
      <label class="nb-field">
        <span class="nb-field-label">Libro</span>
        <select id="nb-vp-book" class="nb-select">${bookOptions}</select>
      </label>
      <label class="nb-field">
        <span class="nb-field-label">Capítulo</span>
        <select id="nb-vp-chapter" class="nb-select"></select>
      </label>
      <label class="nb-field">
        <span class="nb-field-label">Versículo</span>
        <select id="nb-vp-verse" class="nb-select"></select>
      </label>
      <label class="nb-field">
        <span class="nb-field-label">Hasta (opcional)</span>
        <select id="nb-vp-verse-end" class="nb-select"></select>
      </label>
      <label class="nb-field nb-field-full">
        <span class="nb-field-label">Traducción</span>
        <select id="nb-vp-version" class="nb-select">${versionOptions}</select>
      </label>
    </div>
    <label class="nb-check-toggle">
      <input id="nb-vp-include" type="checkbox" checked>
      <span>Incluir el texto del versículo</span>
    </label>
    <div id="nb-vp-preview" class="nb-vp-preview" aria-live="polite"></div>
    <div id="nb-vp-error" class="nb-form-error" hidden role="alert"></div>
    <div class="nb-dialog-actions nb-vp-actions">
      <button type="button" class="nb-pill-btn" data-nb-vp-cancel>Cancelar</button>
      <button type="button" class="nb-pill-btn nb-pill-primary" data-nb-vp-confirm>${esc(opts.confirmLabel || "Insertar versículo")}</button>
    </div>
  </div>`;

  const sheet = openSheet({
    title: opts.title || "Insertar versículo",
    subtitle: opts.subtitle || "Elige libro, capítulo, versículo y traducción.",
    html,
    size: "tall",
    onMount: (sheetEl) => {
      const bookSel = sheetEl.querySelector<HTMLSelectElement>("#nb-vp-book")!;
      const chapSel = sheetEl.querySelector<HTMLSelectElement>("#nb-vp-chapter")!;
      const verseSel = sheetEl.querySelector<HTMLSelectElement>("#nb-vp-verse")!;
      const endSel = sheetEl.querySelector<HTMLSelectElement>("#nb-vp-verse-end")!;
      const verSel = sheetEl.querySelector<HTMLSelectElement>("#nb-vp-version")!;
      const refInput = sheetEl.querySelector<HTMLInputElement>("#nb-vp-ref")!;
      const includeBox = sheetEl.querySelector<HTMLInputElement>("#nb-vp-include")!;
      const previewEl = sheetEl.querySelector<HTMLElement>("#nb-vp-preview")!;
      const errorEl = sheetEl.querySelector<HTMLElement>("#nb-vp-error")!;
      const confirmBtn = sheetEl.querySelector<HTMLButtonElement>("[data-nb-vp-confirm]")!;

      const selectedText = (): string => {
        if (!includeText) return "";
        if (verseStart === null) return "";
        const end = verseEnd && verseEnd > verseStart ? verseEnd : verseStart;
        const picked = segments.filter((s) => s.number >= (verseStart as number) && s.number <= end);
        if (!picked.length) return "";
        if (end > (verseStart as number)) return picked.map((s) => `${s.number}. ${s.text}`).join(" ");
        return picked[0].text;
      };

      const updateRefInput = () => {
        const name = bookByFile(bookFile)?.name || bookFile;
        refInput.value = verseStart === null ? `${name} ${chapter}` : bibleRefLabelParts(name, chapter, verseStart, verseEnd);
      };

      const renderPreview = () => {
        const name = bookByFile(bookFile)?.name || bookFile;
        const label = bibleRefLabelParts(name, chapter, verseStart, verseEnd);
        if (loading) {
          previewEl.innerHTML = `<div class="nb-vp-preview-head"><span>${esc(label)}</span><span class="nb-verse-version">${esc(
            versionId
          )}</span></div><p class="nb-vp-preview-loading">Cargando texto…</p>`;
          return;
        }
        if (loadError) {
          previewEl.innerHTML = `<div class="nb-vp-preview-head"><span>${esc(label)}</span><span class="nb-verse-version">${esc(
            versionId
          )}</span></div><p class="nb-vp-preview-error">${esc(loadError)}</p>`;
          return;
        }
        const text = selectedText();
        previewEl.innerHTML = `<div class="nb-vp-preview-head"><span>${esc(label)}</span><span class="nb-verse-version">${esc(
          versionId
        )}</span></div>${
          includeText
            ? text
              ? `<p class="nb-vp-preview-text">${esc(text)}</p>`
              : `<p class="nb-vp-preview-error">No se encontró el versículo seleccionado en esta traducción.</p>`
            : `<p class="nb-vp-preview-muted">Se insertará solo la referencia bíblica.</p>`
        }`;
      };

      const setError = (message: string) => {
        errorEl.textContent = message;
        errorEl.hidden = !message;
      };

      const fillChapters = () => {
        const chapters = chapterNumbers(bookFile);
        if (!chapters.includes(chapter)) chapter = chapters[0] || 1;
        chapSel.innerHTML = chapters
          .map((n) => `<option value="${n}"${n === chapter ? " selected" : ""}>${n}</option>`)
          .join("");
      };

      const fillVerses = () => {
        const numbers = segments.map((s) => s.number);
        if (!numbers.length) {
          verseSel.innerHTML = `<option value="${verseStart ?? 1}">${verseStart ?? 1}</option>`;
          endSel.innerHTML = `<option value="">—</option>`;
          return;
        }
        if (verseStart === null || !numbers.includes(verseStart)) verseStart = numbers[0];
        if (verseEnd !== null && !numbers.includes(verseEnd)) verseEnd = null;
        verseSel.innerHTML = numbers
          .map((n) => `<option value="${n}"${n === verseStart ? " selected" : ""}>${n}</option>`)
          .join("");
        endSel.innerHTML =
          `<option value=""${verseEnd === null ? " selected" : ""}>—</option>` +
          numbers
            .filter((n) => n > (verseStart as number))
            .map((n) => `<option value="${n}"${n === verseEnd ? " selected" : ""}>${n}</option>`)
            .join("");
      };

      const reload = async () => {
        const seq = ++loadSeq;
        loading = true;
        loadError = "";
        setError("");
        fillChapters();
        renderPreview();
        try {
          const loaded = await loadChapter(bookFile, chapter, readingVersionId(versionId));
          if (seq !== loadSeq) return;
          segments = loaded;
          fillVerses();
        } catch (err) {
          if (seq !== loadSeq) return;
          segments = [];
          loadError = err instanceof Error ? err.message : "No se pudo cargar el capítulo en esta traducción.";
          fillVerses();
        }
        loading = false;
        renderPreview();
        updateRefInput();
      };

      bookSel.addEventListener("change", () => {
        bookFile = bookSel.value;
        chapter = 1;
        verseStart = 1;
        verseEnd = null;
        void reload();
      });
      chapSel.addEventListener("change", () => {
        chapter = parseInt(chapSel.value, 10) || 1;
        verseStart = 1;
        verseEnd = null;
        void reload();
      });
      verseSel.addEventListener("change", () => {
        verseStart = parseInt(verseSel.value, 10) || 1;
        verseEnd = null;
        fillVerses();
        renderPreview();
        updateRefInput();
      });
      endSel.addEventListener("change", () => {
        const val = parseInt(endSel.value, 10);
        verseEnd = Number.isFinite(val) && val > (verseStart as number) ? val : null;
        renderPreview();
        updateRefInput();
      });
      verSel.addEventListener("change", () => {
        versionId = displayVersion(verSel.value);
        void reload();
      });
      includeBox.addEventListener("change", () => {
        includeText = includeBox.checked;
        renderPreview();
      });
      refInput.addEventListener("input", () => {
        if (refTimer) clearTimeout(refTimer);
        refTimer = setTimeout(() => {
          const parsed = parseRefTarget(refInput.value);
          if (!parsed) return;
          bookFile = parsed.book.file;
          chapter = parsed.chapter;
          verseStart = parsed.verse !== undefined ? parsed.verse : 1;
          verseEnd = null;
          bookSel.value = bookFile;
          void reload().then(() => {
            if (parsed.verse !== undefined) {
              verseStart = parsed.verse;
              fillVerses();
              renderPreview();
            }
          });
        }, 220);
      });
      sheetEl.querySelector("[data-nb-vp-cancel]")?.addEventListener("click", () => sheet.close());
      confirmBtn.addEventListener("click", () => {
        if (loading) {
          setError("Espera a que termine de cargar el capítulo.");
          return;
        }
        const name = bookByFile(bookFile)?.name || bookFile;
        const text = selectedText();
        if (includeText && !text) {
          setError("No se pudo cargar el texto. Elige otra traducción o desmarca «Incluir el texto del versículo».");
          return;
        }
        const fields: BibleRefFields = {
          bookFile,
          bookName: name,
          chapter,
          verseStart,
          verseEnd,
          versionId,
          text,
          label: bibleRefLabelParts(name, chapter, verseStart, verseEnd),
        };
        sheet.close();
        opts.onConfirm(fields);
      });
      void reload();
    },
  });
  void sheet;
}

/* ---------- Abrir pasaje en el lector ---------- */

export async function navigateToPassage(
  bookFile: string,
  chapter: number,
  verse: number | null,
  versionId?: string
): Promise<void> {
  const target = verse ?? null;
  const readingVersion = versionId ? readingVersionId(versionId) : state.currentVersionId;
  try {
    if (hasAction("reading:openVersion")) {
      await runAction("reading:openVersion", bookFile, chapter, target, readingVersion);
    } else if (hasAction("reading:open")) {
      await runAction("reading:open", bookFile, chapter, target);
    }
  } catch (err) {
    console.error(err);
    showToast("No se pudo abrir el pasaje.", true);
  }
}

/* ---------- Referencias cruzadas ---------- */

export interface CrossrefsSheetOptions {
  beforeOpenPassage?: () => Promise<void>;
  onInsert: (fields: BibleRefFields, afterBlockId: string) => void;
}

export async function openCrossrefsSheet(block: BibleRefBlock, opts: CrossrefsSheetOptions): Promise<void> {
  const label = block.label || bibleRefLabelParts(block.bookName, block.chapter, block.verseStart, block.verseEnd);
  let map: Record<string, Crossref[]>;
  try {
    map = await loadCrossrefs(block.bookFile, block.chapter);
  } catch (err) {
    console.error(err);
    showToast("No se pudieron cargar las referencias cruzadas.", true);
    return;
  }
  const start = block.verseStart || 1;
  const end = block.verseEnd && block.verseEnd > start ? block.verseEnd : start;
  const seen = new Set<string>();
  const items: Crossref[] = [];
  for (let v = start; v <= end; v += 1) {
    const list = map[String(v)] || [];
    for (const ref of list) {
      const key = `${ref.bookFile}:${ref.chapter}:${ref.verse}`;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push(ref);
    }
  }
  const rows = items.length
    ? items
        .map(
          (ref, i) => `<div class="nb-xref-row">
            <span class="nb-xref-label">${esc(ref.label)}</span>
            <span class="nb-xref-actions">
              <button type="button" class="nb-text-btn" data-nb-xref-insert="${i}">${nbIcon("plus", 14)}<span>Insertar</span></button>
              <button type="button" class="nb-text-btn" data-nb-xref-open="${i}">${nbIcon("external", 14)}<span>Abrir</span></button>
            </span>
          </div>`
        )
        .join("")
    : `<p class="nb-empty-line">Sin referencias cruzadas para ${esc(label)}.</p>`;

  const sheet = openSheet({
    title: "Referencias cruzadas",
    subtitle: `${label} · ${block.versionId}`,
    html: `<div class="nb-xref-list">${rows}</div>`,
    size: "tall",
    onMount: (sheetEl) => {
      sheetEl.addEventListener("click", (e) => {
        const target = e.target as Element;
        const openBtn = target.closest<HTMLElement>("[data-nb-xref-open]");
        if (openBtn) {
          const ref = items[parseInt(openBtn.getAttribute("data-nb-xref-open") || "-1", 10)];
          if (!ref) return;
          sheet.close();
          void (async () => {
            await opts.beforeOpenPassage?.();
            await navigateToPassage(ref.bookFile, ref.chapter, ref.verse, block.versionId);
          })();
          return;
        }
        const insertBtn = target.closest<HTMLElement>("[data-nb-xref-insert]");
        if (insertBtn) {
          const ref = items[parseInt(insertBtn.getAttribute("data-nb-xref-insert") || "-1", 10)];
          if (!ref || insertBtn.hasAttribute("disabled")) return;
          insertBtn.setAttribute("disabled", "disabled");
          const bookName = bookByFile(ref.bookFile)?.name || ref.bookFile;
          void loadVerseText(ref.bookFile, ref.chapter, ref.verse, null, block.versionId)
            .catch(() => "")
            .then((text) => {
              const fields: BibleRefFields = {
                bookFile: ref.bookFile,
                bookName,
                chapter: ref.chapter,
                verseStart: ref.verse,
                verseEnd: null,
                versionId: block.versionId,
                text,
                label: bibleRefLabelParts(bookName, ref.chapter, ref.verse, null),
              };
              sheet.close();
              opts.onInsert(fields, block.id);
              showToast(`Referencia ${fields.label} insertada.`);
            });
        }
      });
    },
  });
  void sheet;
}

/* ---------- Diccionario bíblico ---------- */

export function openDictionaryDialog(block: BibleRefBlock, beforeNavigate?: () => Promise<void>): void {
  const label = block.label || bibleRefLabelParts(block.bookName, block.chapter, block.verseStart, block.verseEnd);
  const words = Array.from(
    new Set(
      (block.text || "")
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .map((w) => w.trim())
        .filter((w) => w.length >= 4)
    )
  ).slice(0, 6);
  const chips = words.length
    ? `<div class="nb-dict-chips">${words
        .map((w) => `<button type="button" class="nb-chip-btn" data-nb-dict-word="${escAttr(w)}">${esc(w)}</button>`)
        .join("")}</div>`
    : "";
  openDialog({
    title: "Diccionario bíblico",
    bodyHtml: `<p class="nb-dialog-text">Consulta un término en el Diccionario bíblico de BSS desde ${esc(label)}.</p>
      <label class="nb-field nb-field-full">
        <span class="nb-field-label">Palabra a buscar</span>
        <input id="nb-dict-term" class="nb-input nb-field-input" type="text" placeholder="Ej.: gracia, pacto, luz" autocomplete="off" spellcheck="false">
      </label>
      ${chips}
      <button type="button" class="nb-text-btn nb-dict-open-all" data-nb-dict-open>${nbIcon("dictionary", 15)}<span>Abrir diccionario completo</span></button>`,
    confirmLabel: "Buscar en diccionario",
    onOpen: (dialog) => {
      dialog.querySelectorAll<HTMLElement>("[data-nb-dict-word]").forEach((chip) => {
        chip.addEventListener("click", () => {
          const input = dialog.querySelector<HTMLInputElement>("#nb-dict-term");
          if (input) {
            input.value = chip.getAttribute("data-nb-dict-word") || "";
            input.focus();
          }
        });
      });
      dialog.querySelector("[data-nb-dict-open]")?.addEventListener("click", () => {
        closeDialogLayer();
        void (async () => {
          await beforeNavigate?.();
          if (hasAction("dictionary:open")) runAction("dictionary:open");
        })();
      });
    },
    onConfirm: async (dialog) => {
      const input = dialog.querySelector<HTMLInputElement>("#nb-dict-term");
      const term = (input?.value || "").trim().toLowerCase();
      if (!term) throw new Error("Escribe una palabra para buscar.");
      if (!/^[\p{L}\p{N}]+$/u.test(term)) throw new Error("Escribe una sola palabra (sin espacios ni signos).");
      await beforeNavigate?.();
      if (hasAction("dictionary:lookupWord")) runAction("dictionary:lookupWord", term);
      else if (hasAction("dictionary:open")) runAction("dictionary:open");
    },
  });
}

function closeDialogLayer(): void {
  const layer = document.getElementById("nb-layer");
  const wraps = layer?.querySelectorAll<HTMLElement>(".nb-dialog-wrap");
  if (!wraps || wraps.length === 0) return;
  // El diálogo superior es el último de la pila: Escape lo cierra igual; aquí
  // se pulsa su botón cancelar para respetar el cierre de capa.
  const last = wraps[wraps.length - 1];
  last.querySelector<HTMLButtonElement>("[data-nb-dialog-cancel]")?.click();
}

/* ---------- Strong, interlineal y comentarios (hojas existentes) ---------- */

export function openStrongForBlock(block: BibleRefBlock): void {
  const ctx = verseContextForBlock(block);
  void openStrongSheet(makeSheetHost(ctx.ref), ctx);
}

export function openInterlinearForBlock(block: BibleRefBlock): void {
  const ctx = verseContextForBlock(block);
  void openInterlinearSheet(makeSheetHost(ctx.ref), ctx);
}

export function openCommentaryForBlock(block: BibleRefBlock): void {
  const ctx = verseContextForBlock(block);
  void openCommentariesSheet(makeSheetHost(ctx.ref), ctx);
}

/** Abre la hoja de comentarios históricos existente para un versículo concreto. */
export function openCommentaryForVerse(bookFile: string, chapter: number, verse: number, label?: string): void {
  const bookName = bookByFile(bookFile)?.name || bookFile;
  const ref = label || bibleRefLabelParts(bookName, chapter, verse, null);
  const ctx: VerseContext = { bookFile, chapter, verse, ref };
  void openCommentariesSheet(makeSheetHost(ref), ctx);
}

/** Abre la ficha Strong existente de un código en la hoja inferior de la app. */
export function openStrongCode(code: string, ref?: string): void {
  const clean = String(code || "").trim();
  if (!clean) return;
  openStrongByCode(makeSheetHost(ref), clean);
}

export function openStrongForVerse(bookFile: string, chapter: number, verse: number, label?: string): void {
  const bookName = bookByFile(bookFile)?.name || bookFile;
  const ref = label || bibleRefLabelParts(bookName, chapter, verse, null);
  const ctx: VerseContext = { bookFile, chapter, verse, ref };
  void openStrongSheet(makeSheetHost(ref), ctx);
}

/* ---------- Insertar versículo desde el lector bíblico ---------- */

function resultSheetHtml(doc: NotebookDoc, label: string): string {
  return `<div class="nb-result">
    <p class="nb-result-text">${nbIcon("check", 18)}<span>${esc(label)} insertado en «${esc(notebookDisplayTitle(doc))}».</span></p>
    <div class="nb-dialog-actions">
      <button type="button" class="nb-pill-btn" data-nb-result-close>Cerrar</button>
      <button type="button" class="nb-pill-btn nb-pill-primary" data-nb-result-open="${escAttr(doc.id)}">Abrir cuaderno</button>
    </div>
  </div>`;
}

export async function insertVerseFromReader(segmentId: string): Promise<void> {
  await Promise.all([ensureVaultLoaded(), ensureNotebooksLoaded()]);
  const refText = refForSegment(segmentId);
  const ctx = verseNoteContext(segmentId);
  const verseKey = ctx.verseKey || verseKeyFromSegmentId(segmentId) || verseKeyFromRefText(refText);
  const parts = String(verseKey || "").split(":");
  const bookFile = parts[0] || "";
  const chapter = parseInt(parts[1] || "1", 10);
  const verse = parseInt(parts[2] || "1", 10);
  if (!bookFile || !Number.isFinite(chapter) || !Number.isFinite(verse)) {
    openSheetView("Insertar en Notebooks", `<p class="sheet-placeholder">No se pudo identificar el versículo seleccionado.</p>`, undefined, {
      size: "compact",
    });
    return;
  }
  const versionId = ctx.versionId || currentVersionCode();
  const bookName = bookByFile(bookFile)?.name || bookFile;
  let text = "";
  try {
    text = await loadVerseText(bookFile, chapter, verse, null, versionId);
  } catch {
    text = "";
  }
  const fields: BibleRefFields = {
    bookFile,
    bookName,
    chapter,
    verseStart: verse,
    verseEnd: null,
    versionId,
    text,
    label: bibleRefLabelParts(bookName, chapter, verse, null),
  };
  const notebooks = listNotebooks();
  const listHtml = notebooks.length
    ? `<div class="nb-pick-list">${notebooks
        .map(
          (doc) => `<button type="button" class="nb-pick-item" data-nb-insert-target="${escAttr(doc.id)}">
            <span class="nb-pick-ico">${nbIcon("notebook", 20)}</span>
            <span class="nb-pick-text"><strong>${esc(notebookDisplayTitle(doc))}</strong><small>${esc(
              truncate(notebookExcerpt(doc) || "Cuaderno vacío", 70)
            )}</small></span>
          </button>`
        )
        .join("")}</div>`
    : `<p class="nb-empty-line">Aún no tienes cuadernos. Crea uno para insertar este versículo.</p>`;

  const openPicker = () => {
    openSheetView(
      "Insertar en Notebooks",
      `<div class="nb-insert-reader">
        <p class="nb-insert-lead">${nbIcon("bible", 18)}<span>${esc(fields.label)} · ${esc(versionId)}</span></p>
        <p class="nb-insert-hint">Elige el cuaderno donde quieres insertar el versículo.</p>
        ${listHtml}
        <div class="nb-dialog-actions">
          <button type="button" class="nb-pill-btn nb-pill-primary" data-nb-insert-new>${nbIcon("plus", 15)}<span>Nuevo cuaderno</span></button>
        </div>
      </div>`,
      {
        click: (e) => {
          const target = e.target as Element;
          const closeBtn = target.closest("[data-nb-insert-cancel]");
          if (closeBtn) {
            closeSheet();
            return;
          }
          const newBtn = target.closest("[data-nb-insert-new]");
          const targetBtn = target.closest<HTMLElement>("[data-nb-insert-target]");
          if (!newBtn && !targetBtn) return;
          void (async () => {
            let doc: NotebookDoc | undefined;
            if (newBtn) {
              doc = createNotebook({ title: "Cuaderno sin título" });
            } else if (targetBtn) {
              doc = notebooks.find((n) => n.id === targetBtn.getAttribute("data-nb-insert-target"));
            }
            if (!doc) return;
            const block = createBlock("bibleRef", fieldsToBlockFields(fields));
            doc.blocks.push(block);
            const res = await saveNotebookNow(doc);
            if (!res.ok) {
              openSheetView(
                "No se pudo guardar",
                `<p class="sheet-placeholder">${esc(res.error || "No se pudo guardar el cuaderno.")}</p>`,
                undefined,
                { size: "compact" }
              );
              return;
            }
            openSheetView(
              "Versículo insertado",
              resultSheetHtml(doc, fields.label),
              {
                click: (ev) => {
                  const el = ev.target as Element;
                  if (el.closest("[data-nb-result-close]")) {
                    closeSheet();
                    return;
                  }
                  const open = el.closest<HTMLElement>("[data-nb-result-open]");
                  if (open) {
                    const id = open.getAttribute("data-nb-result-open");
                    closeSheet();
                    if (id && hasAction("vault:openNotebook")) runAction("vault:openNotebook", id);
                  }
                },
              },
              { size: "compact", reference: fields.label }
            );
          })();
        },
      },
      { size: "bottom", reference: fields.label }
    );
  };
  openPicker();
}
