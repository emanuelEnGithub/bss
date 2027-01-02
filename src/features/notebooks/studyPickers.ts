/**
 * Selectores de fichas de estudio para Notebooks:
 *  - Comentario bíblico por versículo (datos locales de src/core/commentaries).
 *  - Ficha Strong por palabra (interlineal + léxico local de src/core/interlinear).
 * Ambos reutilizan los datos y la hoja modal de Notebooks sin recursos externos.
 */
import { ensureBooks, loadChapter } from "../../app/data.ts";
import { state } from "../../app/state.ts";
import { loadCommentaryForVerse } from "../../core/commentaries.ts";
import { displayEntryHtml, entryKey, resolveAuthor } from "../../core/commentariesView.ts";
import {
  canonicalStrongCode,
  loadInterlinearChapter,
  lookupStrong,
  type LexiconEntry,
  type WordToken,
} from "../../core/interlinear.ts";
import { bibleRefLabelParts, htmlToPlainText, sanitizeRichHtml } from "../../core/notebooks/blocks.ts";
import { BOOKS, bookByFile, parseRefTarget } from "../../core/vault/refs.ts";
import { openSheet } from "./dialogs.ts";
import { esc, escAttr, truncate } from "./dom.ts";
import { nbIcon } from "./icons.ts";

export interface CommentaryFields {
  bookFile: string;
  bookName: string;
  chapter: number;
  verse: number;
  label: string;
  era: string;
  eraName: string;
  author: string;
  work: string;
  ref: string;
  key: string;
  html: string;
}

export interface StrongWordFields {
  strongs: string;
  lemma: string;
  translit: string;
  gloss: string;
  definition: string;
  morph: string;
  pos: string;
  phonetic: string;
  origin: string;
  usage: string;
  lang: string;
  source: string;
  word: string;
  translitWord: string;
  bookFile: string;
  bookName: string;
  chapter: number;
  verse: number;
  versionId: string;
  refLabel: string;
}

interface PickerBaseOptions {
  bookFile?: string;
  bookName?: string;
  chapter?: number;
  verse?: number;
}

function chapterNumbers(bookFile: string): number[] {
  const entry = state.books.find((b) => b.file === bookFile);
  if (entry && entry.chapters.length) return entry.chapters;
  return Array.from({ length: 50 }, (_v, i) => i + 1);
}

function initialBook(opts: PickerBaseOptions): string {
  if (opts.bookFile && bookByFile(opts.bookFile)) return opts.bookFile;
  if (state.selectedBookFile && bookByFile(state.selectedBookFile)) return state.selectedBookFile;
  return "01";
}

async function verseNumbers(bookFile: string, chapter: number): Promise<number[]> {
  try {
    const segments = await loadChapter(bookFile, chapter, "rv1909");
    const numbers = segments.map((s) => s.number).filter((n) => Number.isFinite(n) && n > 0);
    if (numbers.length) return numbers;
  } catch {
    /* usa respaldo */
  }
  return Array.from({ length: 31 }, (_v, i) => i + 1);
}

function bookOptionsHtml(selected: string): string {
  return BOOKS.map(
    (b) => `<option value="${escAttr(b.file)}"${b.file === selected ? " selected" : ""}>${esc(b.name)}</option>`
  ).join("");
}

function optionsHtml(numbers: number[], selected: number): string {
  return numbers
    .map((n) => `<option value="${n}"${n === selected ? " selected" : ""}>${n}</option>`)
    .join("");
}

function pickerFieldsHtml(prefix: string, bookFile: string, bookName: string, chapter: number, verse: number): string {
  return `<label class="nb-field nb-field-full">
      <span class="nb-field-label">Referencia rápida</span>
      <input id="${prefix}-ref" class="nb-input nb-field-input" type="text" placeholder="Ej.: Romanos 3:23" autocomplete="off" spellcheck="false" value="${escAttr(
        bibleRefLabelParts(bookName, chapter, verse, null)
      )}" aria-label="Referencia rápida">
    </label>
    <div class="nb-vp-grid">
      <label class="nb-field">
        <span class="nb-field-label">Libro</span>
        <select id="${prefix}-book" class="nb-select">${bookOptionsHtml(bookFile)}</select>
      </label>
      <label class="nb-field">
        <span class="nb-field-label">Capítulo</span>
        <select id="${prefix}-chapter" class="nb-select"></select>
      </label>
      <label class="nb-field nb-field-full">
        <span class="nb-field-label">Versículo</span>
        <select id="${prefix}-verse" class="nb-select"></select>
      </label>
    </div>`;
}

interface VerseControls {
  bookSel: HTMLSelectElement;
  chapSel: HTMLSelectElement;
  verseSel: HTMLSelectElement;
  refInput: HTMLInputElement;
  state: { bookFile: string; chapter: number; verse: number };
  reload: (kind: "book" | "chapter" | "verse") => Promise<void>;
}

function bindVerseControls(
  sheetEl: HTMLElement,
  prefix: string,
  start: { bookFile: string; chapter: number; verse: number },
  onReload: (kind: "book" | "chapter" | "verse") => Promise<void>
): VerseControls {
  const bookSel = sheetEl.querySelector<HTMLSelectElement>(`#${prefix}-book`)!;
  const chapSel = sheetEl.querySelector<HTMLSelectElement>(`#${prefix}-chapter`)!;
  const verseSel = sheetEl.querySelector<HTMLSelectElement>(`#${prefix}-verse`)!;
  const refInput = sheetEl.querySelector<HTMLInputElement>(`#${prefix}-ref`)!;
  const ctl = {
    bookSel,
    chapSel,
    verseSel,
    refInput,
    state: { ...start },
    reload: onReload,
  };
  const updateRef = () => {
    const name = bookByFile(ctl.state.bookFile)?.name || ctl.state.bookFile;
    refInput.value = bibleRefLabelParts(name, ctl.state.chapter, ctl.state.verse, null);
  };
  const fillChapters = () => {
    const chapters = chapterNumbers(ctl.state.bookFile);
    if (!chapters.includes(ctl.state.chapter)) ctl.state.chapter = chapters[0] || 1;
    chapSel.innerHTML = optionsHtml(chapters, ctl.state.chapter);
  };
  const fillVerses = (numbers: number[]) => {
    if (!numbers.length) numbers = [1];
    if (!numbers.includes(ctl.state.verse)) ctl.state.verse = numbers[0];
    verseSel.innerHTML = optionsHtml(numbers, ctl.state.verse);
  };
  fillChapters();
  verseSel.innerHTML = optionsHtml([ctl.state.verse], ctl.state.verse);
  let refTimer: ReturnType<typeof setTimeout> | null = null;
  bookSel.addEventListener("change", () => {
    ctl.state.bookFile = bookSel.value;
    ctl.state.chapter = 1;
    ctl.state.verse = 1;
    fillChapters();
    void onReload("book");
  });
  chapSel.addEventListener("change", () => {
    ctl.state.chapter = parseInt(chapSel.value, 10) || 1;
    ctl.state.verse = 1;
    void onReload("chapter");
  });
  verseSel.addEventListener("change", () => {
    ctl.state.verse = parseInt(verseSel.value, 10) || 1;
    updateRef();
    void onReload("verse");
  });
  refInput.addEventListener("input", () => {
    if (refTimer) clearTimeout(refTimer);
    refTimer = setTimeout(() => {
      const parsed = parseRefTarget(refInput.value);
      if (!parsed) return;
      ctl.state.bookFile = parsed.book.file;
      ctl.state.chapter = parsed.chapter;
      ctl.state.verse = parsed.verse !== undefined ? parsed.verse : 1;
      bookSel.value = ctl.state.bookFile;
      fillChapters();
      void onReload("book").then(() => {
        if (parsed.verse !== undefined) {
          ctl.state.verse = parsed.verse;
          verseSel.value = String(parsed.verse);
          updateRef();
          void onReload("verse");
        }
      });
    }, 240);
  });
  return Object.assign(ctl, { fillVerses, updateRef, fillChapters });
}

/* ==========================================================================
   Comentario bíblico por versículo
   ========================================================================== */

interface CommentaryChoice {
  era: string;
  eraName: string;
  author: string;
  work: string;
  ref: string;
  key: string;
  html: string;
  excerpt: string;
}

export interface CommentaryPickerOptions extends PickerBaseOptions {
  initial?: Partial<CommentaryFields>;
  title?: string;
  confirmLabel?: string;
  onConfirm: (fields: CommentaryFields) => void;
}

export async function openCommentaryPicker(opts: CommentaryPickerOptions): Promise<void> {
  try {
    await ensureBooks();
  } catch {
    /* sigue con la lista estática */
  }
  const init = opts.initial || {};
  const bookFile = initialBook({ bookFile: init.bookFile || opts.bookFile });
  const bookName = bookByFile(bookFile)?.name || bookFile;
  const chapter = Math.max(1, init.chapter || opts.chapter || state.selectedChapter || 1);
  const verse = Math.max(1, init.verse || opts.verse || 1);
  const initialKey = init.key || "";
  let choices: CommentaryChoice[] = [];
  let selectedIndex = -1;
  let loadSeq = 0;
  let verseSeq = 0;

  const html = `<div class="nb-picker nb-cm-picker">
    ${pickerFieldsHtml("nb-cm", bookFile, bookName, chapter, verse)}
    <div id="nb-cm-status" class="nb-vp-preview-muted" role="status" aria-live="polite">Cargando comentarios…</div>
    <div id="nb-cm-list" class="nb-choice-list"></div>
    <div id="nb-cm-preview" class="nb-cm-preview" hidden></div>
    <div class="nb-dialog-actions">
      <button type="button" class="nb-pill-btn" data-nb-picker-cancel>Cancelar</button>
      <button type="button" class="nb-pill-btn nb-pill-primary" data-nb-cm-confirm disabled>${esc(
        opts.confirmLabel || "Insertar comentario"
      )}</button>
    </div>
  </div>`;

  const sheet = openSheet({
    title: opts.title || "Insertar comentario bíblico",
    subtitle: "Elige libro, capítulo y versículo; después el comentario que quieras añadir.",
    html,
    size: "tall",
    onMount: (sheetEl) => {
      const statusEl = sheetEl.querySelector<HTMLElement>("#nb-cm-status")!;
      const listEl = sheetEl.querySelector<HTMLElement>("#nb-cm-list")!;
      const previewEl = sheetEl.querySelector<HTMLElement>("#nb-cm-preview")!;
      const confirmBtn = sheetEl.querySelector<HTMLButtonElement>("[data-nb-cm-confirm]")!;

      const renderPreview = () => {
        const choice = selectedIndex >= 0 ? choices[selectedIndex] : null;
        confirmBtn.disabled = !choice;
        if (!choice) {
          previewEl.hidden = true;
          previewEl.innerHTML = "";
          return;
        }
        const name = bookByFile(ctl.state.bookFile)?.name || ctl.state.bookFile;
        const label = bibleRefLabelParts(name, ctl.state.chapter, ctl.state.verse, null);
        previewEl.hidden = false;
        previewEl.innerHTML = `<div class="nb-cm-preview-head">
            <span class="nb-verse-ref">${esc(label)}</span>
            <span class="nb-verse-version">${esc(choice.eraName || choice.era)}</span>
          </div>
          <div class="nb-comm-meta"><strong>${esc(choice.author || "Autor desconocido")}</strong><span>${esc(
            choice.work
          )}${choice.ref ? ` · ${esc(choice.ref)}` : ""}</span></div>
          <div class="nb-comm-text nb-rich">${choice.html}</div>`;
      };

      const renderList = () => {
        if (!choices.length) {
          listEl.innerHTML = `<p class="nb-empty-line">No hay comentarios disponibles para este versículo.</p>`;
          renderPreview();
          return;
        }
        listEl.innerHTML = choices
          .map(
            (c, i) => `<button type="button" class="nb-choice-item${i === selectedIndex ? " is-selected" : ""}" data-nb-cm-choice="${i}">
              <span class="nb-choice-head"><strong>${esc(c.author || "Autor desconocido")}</strong><span class="nb-choice-era">${esc(
                c.eraName || c.era
              )}</span></span>
              <span class="nb-choice-work">${esc(c.work)}${c.ref ? ` · ${esc(c.ref)}` : ""}</span>
              <span class="nb-choice-excerpt">${esc(c.excerpt || "Sin texto")}</span>
            </button>`
          )
          .join("");
        renderPreview();
      };

      const loadCommentaries = async () => {
        const seq = ++loadSeq;
        const st = ctl.state;
        const name = bookByFile(st.bookFile)?.name || st.bookFile;
        const label = bibleRefLabelParts(name, st.chapter, st.verse, null);
        statusEl.textContent = `Cargando comentarios de ${label}…`;
        listEl.innerHTML = "";
        confirmBtn.disabled = true;
        try {
          const groups = await loadCommentaryForVerse(st.bookFile, st.chapter, st.verse);
          if (seq !== loadSeq) return;
          const next: CommentaryChoice[] = [];
          for (const group of groups) {
            if (group.pending) continue;
            for (const authorGroup of group.authors || []) {
              for (const entry of authorGroup.entries || []) {
                const cleanHtml = sanitizeRichHtml(displayEntryHtml(entry));
                next.push({
                  era: group.era,
                  eraName: group.name,
                  author: resolveAuthor(entry),
                  work: String(entry.work || "").trim(),
                  ref: String(entry.ref || "").trim(),
                  key: entryKey(entry),
                  html: cleanHtml,
                  excerpt: truncate(htmlToPlainText(cleanHtml), 190),
                });
              }
            }
          }
          choices = next;
          selectedIndex = initialKey ? choices.findIndex((c) => c.key === initialKey) : -1;
          statusEl.textContent = choices.length
            ? `${choices.length} comentario${choices.length === 1 ? "" : "s"} para ${label}`
            : `No hay comentarios disponibles para ${label}.`;
          renderList();
        } catch {
          if (seq !== loadSeq) return;
          choices = [];
          selectedIndex = -1;
          statusEl.textContent = "No se pudieron cargar los comentarios de este versículo.";
          renderList();
        }
      };

      const reloadVerses = async () => {
        const seq = ++verseSeq;
        const st = ctl.state;
        try {
          const numbers = await verseNumbers(st.bookFile, st.chapter);
          if (seq !== verseSeq) return numbers;
          if (!numbers.includes(st.verse)) st.verse = numbers[0];
          ctl.verseSel.innerHTML = optionsHtml(numbers, st.verse);
          return numbers;
        } catch {
          return [st.verse];
        }
      };

      const ctl = bindVerseControls(
        sheetEl,
        "nb-cm",
        { bookFile, chapter, verse },
        async (kind) => {
          ctl.updateRef();
          if (kind === "book" || kind === "chapter") await reloadVerses();
          ctl.updateRef();
          await loadCommentaries();
        }
      ) as VerseControls & { updateRef: () => void };

      sheetEl.addEventListener("click", (e) => {
        const target = e.target as Element;
        if (target.closest("[data-nb-picker-cancel]")) {
          sheet.close();
          return;
        }
        const choiceBtn = target.closest<HTMLElement>("[data-nb-cm-choice]");
        if (choiceBtn) {
          const idx = parseInt(choiceBtn.getAttribute("data-nb-cm-choice") || "-1", 10);
          if (idx >= 0 && idx < choices.length) {
            selectedIndex = idx;
            listEl.querySelectorAll<HTMLElement>("[data-nb-cm-choice]").forEach((el, i) => {
              el.classList.toggle("is-selected", i === idx);
            });
            renderPreview();
            previewEl.scrollIntoView({ block: "nearest" });
          }
          return;
        }
        if (target.closest("[data-nb-cm-confirm]")) {
          const choice = selectedIndex >= 0 ? choices[selectedIndex] : null;
          if (!choice) return;
          const st = ctl.state;
          const name = bookByFile(st.bookFile)?.name || st.bookFile;
          const fields: CommentaryFields = {
            bookFile: st.bookFile,
            bookName: name,
            chapter: st.chapter,
            verse: st.verse,
            label: bibleRefLabelParts(name, st.chapter, st.verse, null),
            era: choice.era,
            eraName: choice.eraName,
            author: choice.author,
            work: choice.work,
            ref: choice.ref,
            key: choice.key,
            html: choice.html,
          };
          sheet.close();
          opts.onConfirm(fields);
        }
      });

      void (async () => {
        await reloadVerses();
        ctl.updateRef();
        await loadCommentaries();
      })();
    },
  });
  void sheet;
}

/* ==========================================================================
   Ficha Strong por palabra
   ========================================================================== */

export interface StrongPickerOptions extends PickerBaseOptions {
  initial?: Partial<StrongWordFields>;
  title?: string;
  confirmLabel?: string;
  onConfirm: (fields: StrongWordFields) => void;
}

function emptyStrongFields(): StrongWordFields {
  return {
    strongs: "",
    lemma: "",
    translit: "",
    gloss: "",
    definition: "",
    morph: "",
    pos: "",
    phonetic: "",
    origin: "",
    usage: "",
    lang: "",
    source: "",
    word: "",
    translitWord: "",
    bookFile: "",
    bookName: "",
    chapter: 0,
    verse: 0,
    versionId: "RV1909",
    refLabel: "",
  };
}

function fieldsFromEntry(entry: LexiconEntry, word: WordToken | null, base: StrongWordFields): StrongWordFields {
  return {
    ...base,
    strongs: canonicalStrongCode(entry.strongs || word?.strongs || base.strongs),
    lemma: entry.lemma || "",
    translit: entry.translit || word?.translit || "",
    gloss: entry.gloss || word?.gloss || "",
    definition: entry.definition || "",
    morph: entry.morph || "",
    pos: entry.pos || "",
    phonetic: entry.phonetic || "",
    origin: entry.origin || "",
    usage: entry.usage || "",
    lang: entry.lang || "",
    source: entry.source || "",
    word: word?.original || base.word,
    translitWord: word?.translit || base.translitWord,
  };
}

export async function openStrongPicker(opts: StrongPickerOptions): Promise<void> {
  try {
    await ensureBooks();
  } catch {
    /* sigue con la lista estática */
  }
  const init = opts.initial || {};
  const bookFile = initialBook({ bookFile: init.bookFile || opts.bookFile });
  const bookName = bookByFile(bookFile)?.name || bookFile;
  const chapter = Math.max(1, init.chapter || opts.chapter || state.selectedChapter || 1);
  const verse = Math.max(1, init.verse || opts.verse || 1);
  const versionId = init.versionId || "RV1909";
  let words: WordToken[] = [];
  let selectedWordIndex = -1;
  let currentEntry: LexiconEntry | null = null;
  let currentWord: WordToken | null = null;
  let currentFields: StrongWordFields | null = null;
  let loadSeq = 0;
  let strongSeq = 0;
  let verseSeq = 0;

  const html = `<div class="nb-picker nb-sp-picker">
    ${pickerFieldsHtml("nb-sp", bookFile, bookName, chapter, verse)}
    <div id="nb-sp-status" class="nb-vp-preview-muted" role="status" aria-live="polite">Cargando palabras del versículo…</div>
    <div id="nb-sp-words" class="nb-word-list"></div>
    <div id="nb-sp-preview" class="nb-sp-preview" hidden></div>
    <div class="nb-dialog-actions">
      <button type="button" class="nb-pill-btn" data-nb-picker-cancel>Cancelar</button>
      <button type="button" class="nb-pill-btn nb-pill-primary" data-nb-sp-confirm disabled>${esc(
        opts.confirmLabel || "Insertar ficha Strong"
      )}</button>
    </div>
  </div>`;

  const sheet = openSheet({
    title: opts.title || "Insertar ficha Strong",
    subtitle: "Elige un versículo y una palabra; se cargará su ficha del léxico Strong.",
    html,
    size: "tall",
    onMount: (sheetEl) => {
      const statusEl = sheetEl.querySelector<HTMLElement>("#nb-sp-status")!;
      const wordsEl = sheetEl.querySelector<HTMLElement>("#nb-sp-words")!;
      const previewEl = sheetEl.querySelector<HTMLElement>("#nb-sp-preview")!;
      const confirmBtn = sheetEl.querySelector<HTMLButtonElement>("[data-nb-sp-confirm]")!;

      const baseFields = (): StrongWordFields => {
        const st = ctl.state;
        const name = bookByFile(st.bookFile)?.name || st.bookFile;
        return {
          ...emptyStrongFields(),
          bookFile: st.bookFile,
          bookName: name,
          chapter: st.chapter,
          verse: st.verse,
          versionId,
          refLabel: bibleRefLabelParts(name, st.chapter, st.verse, null),
        };
      };

      const renderPreview = () => {
        const fields = currentFields;
        confirmBtn.disabled = !fields;
        if (!fields) {
          previewEl.hidden = true;
          previewEl.innerHTML = "";
          return;
        }
        previewEl.hidden = false;
        const metaBits: string[] = [];
        if (fields.word) metaBits.push(`«${fields.word}»${fields.translitWord ? ` (${fields.translitWord})` : ""}`);
        if (fields.refLabel) metaBits.push(fields.refLabel);
        if (fields.pos) metaBits.push(fields.pos);
        if (fields.lang === "en") metaBits.push("léxico en inglés");
        previewEl.innerHTML = `<div class="nb-strong-head">
            <span class="nb-strong-code">${esc(fields.strongs)}</span>
            <span class="nb-strong-lemma">${esc(fields.lemma)}</span>
            ${fields.translit ? `<span class="nb-strong-translit">${esc(fields.translit)}</span>` : ""}
          </div>
          ${fields.gloss ? `<p class="nb-strong-gloss">${esc(fields.gloss)}</p>` : ""}
          ${fields.definition ? `<div class="nb-strong-def">${esc(fields.definition)}</div>` : ""}
          ${metaBits.length ? `<p class="nb-strong-meta">${esc(metaBits.join(" · "))}</p>` : ""}`;
      };

      const renderWords = () => {
        if (!words.length) {
          wordsEl.innerHTML = `<p class="nb-empty-line">No hay interlineal disponible para este versículo.</p>`;
          return;
        }
        wordsEl.innerHTML = words
          .map((w, i) => {
            const code = canonicalStrongCode(w.strongs || "");
            return `<button type="button" class="nb-word-item${i === selectedWordIndex ? " is-selected" : ""}" data-nb-sp-word="${i}">
              <span class="nb-word-main"><strong class="nb-word-original">${esc(w.original)}</strong><span class="nb-word-translit">${esc(
                w.translit
              )}</span></span>
              <span class="nb-word-side">${code ? `<span class="nb-strong-code">${esc(code)}</span>` : ""}<span class="nb-word-gloss">${esc(
                w.gloss
              )}</span></span>
            </button>`;
          })
          .join("");
      };

      const selectWord = async (index: number, force = false) => {
        const word = words[index];
        if (!word) return;
        selectedWordIndex = index;
        wordsEl.querySelectorAll<HTMLElement>("[data-nb-sp-word]").forEach((el, i) => {
          el.classList.toggle("is-selected", i === index);
        });
        const code = canonicalStrongCode(word.strongs || "");
        if (!code) {
          currentEntry = null;
          currentWord = word;
          currentFields = null;
          statusEl.textContent = "La palabra seleccionada no tiene código Strong.";
          renderPreview();
          return;
        }
        const seq = ++strongSeq;
        statusEl.textContent = `Cargando ficha ${code}…`;
        confirmBtn.disabled = true;
        try {
          const entry = await lookupStrong(code);
          if (seq !== strongSeq) return;
          if (!entry) {
            currentEntry = null;
            currentWord = word;
            currentFields = null;
            statusEl.textContent = `No se encontró la ficha Strong para ${code}.`;
            renderPreview();
            return;
          }
          currentEntry = entry;
          currentWord = word;
          currentFields = fieldsFromEntry(entry, word, baseFields());
          statusEl.textContent = `Ficha ${currentFields.strongs} lista para insertar.`;
          renderPreview();
          if (force) previewEl.scrollIntoView({ block: "nearest" });
        } catch {
          if (seq !== strongSeq) return;
          currentEntry = null;
          currentFields = null;
          statusEl.textContent = `No se pudo cargar la ficha Strong de ${code}.`;
          renderPreview();
        }
      };

      const loadWords = async (autoSelect: boolean) => {
        const seq = ++loadSeq;
        const st = ctl.state;
        const name = bookByFile(st.bookFile)?.name || st.bookFile;
        const label = bibleRefLabelParts(name, st.chapter, st.verse, null);
        statusEl.textContent = `Cargando palabras de ${label}…`;
        wordsEl.innerHTML = "";
        selectedWordIndex = -1;
        currentEntry = null;
        currentWord = null;
        currentFields = null;
        renderPreview();
        try {
          const chapterData = await loadInterlinearChapter(st.bookFile, st.chapter);
          if (seq !== loadSeq) return;
          const verseData = chapterData.find((v) => v.verse === st.verse);
          words = verseData?.words || [];
          if (!words.length) {
            statusEl.textContent = `No hay interlineal disponible para ${label}.`;
            renderWords();
            return;
          }
          statusEl.textContent = `${words.length} palabra${words.length === 1 ? "" : "s"} en ${label}. Elige una para ver su ficha.`;
          renderWords();
          if (autoSelect && init.strongs) {
            const code = canonicalStrongCode(init.strongs);
            const idx = words.findIndex(
              (w) => canonicalStrongCode(w.strongs || "") === code && (!init.word || w.original === init.word)
            );
            const fallbackIdx = idx >= 0 ? idx : words.findIndex((w) => canonicalStrongCode(w.strongs || "") === code);
            if (fallbackIdx >= 0) await selectWord(fallbackIdx);
          }
        } catch {
          if (seq !== loadSeq) return;
          words = [];
          statusEl.textContent = `No se pudieron cargar las palabras de ${label}.`;
          renderWords();
        }
      };

      const reloadVerses = async () => {
        const seq = ++verseSeq;
        const st = ctl.state;
        try {
          const numbers = await verseNumbers(st.bookFile, st.chapter);
          if (seq !== verseSeq) return numbers;
          if (!numbers.includes(st.verse)) st.verse = numbers[0];
          ctl.verseSel.innerHTML = optionsHtml(numbers, st.verse);
          return numbers;
        } catch {
          return [st.verse];
        }
      };

      const ctl = bindVerseControls(
        sheetEl,
        "nb-sp",
        { bookFile, chapter, verse },
        async (kind) => {
          ctl.updateRef();
          if (kind === "book" || kind === "chapter") await reloadVerses();
          ctl.updateRef();
          await loadWords(false);
        }
      ) as VerseControls & { updateRef: () => void };

      sheetEl.addEventListener("click", (e) => {
        const target = e.target as Element;
        if (target.closest("[data-nb-picker-cancel]")) {
          sheet.close();
          return;
        }
        const wordBtn = target.closest<HTMLElement>("[data-nb-sp-word]");
        if (wordBtn) {
          const idx = parseInt(wordBtn.getAttribute("data-nb-sp-word") || "-1", 10);
          if (idx >= 0 && idx < words.length) void selectWord(idx, true);
          return;
        }
        if (target.closest("[data-nb-sp-confirm]")) {
          if (!currentFields) return;
          const fields: StrongWordFields = { ...baseFields(), ...currentFields };
          sheet.close();
          opts.onConfirm(fields);
        }
      });

      void (async () => {
        await reloadVerses();
        ctl.updateRef();
        // Al editar una ficha existente, muestra su contenido aunque el versículo no tenga interlineal.
        if (init.strongs && init.lemma) {
          currentEntry = null;
          currentFields = {
            ...emptyStrongFields(),
            ...init,
            bookFile: ctl.state.bookFile,
            bookName: byNameOrFallback(ctl.state.bookFile),
            chapter: ctl.state.chapter,
            verse: ctl.state.verse,
            versionId: init.versionId || "RV1909",
            refLabel: init.refLabel || bibleRefLabelParts(byNameOrFallback(ctl.state.bookFile), ctl.state.chapter, ctl.state.verse, null),
          };
          renderPreview();
        }
        await loadWords(Boolean(init.strongs));
        if (init.strongs && !currentFields && init.lemma) {
          currentFields = {
            ...emptyStrongFields(),
            ...init,
            bookFile: ctl.state.bookFile,
            bookName: byNameOrFallback(ctl.state.bookFile),
            chapter: ctl.state.chapter,
            verse: ctl.state.verse,
            versionId: init.versionId || "RV1909",
            refLabel: init.refLabel || bibleRefLabelParts(byNameOrFallback(ctl.state.bookFile), ctl.state.chapter, ctl.state.verse, null),
          };
          renderPreview();
        }
        void currentEntry;
        void currentWord;
      })();
    },
  });
  void sheet;
}

function byNameOrFallback(bookFile: string): string {
  return bookByFile(bookFile)?.name || bookFile;
}
