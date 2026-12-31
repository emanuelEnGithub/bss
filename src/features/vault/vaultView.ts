/**
 * UI de Notas: lista general y por versículo, editor Markdown (textarea) con vista previa,
 * popover de triggers (@, @@, π), backlinks, tags usados, búsqueda global con filtros,
 * export/import .md y navegación a Lectura / Strong V2.
 */
import { loadRV1909Chapter } from "../../core/rv1909Loader.ts";
import { loadVersionChapter } from "../../core/versionLoader.ts";
import { canonicalStrongCode, lookupStrong } from "../../core/interlinear.ts";
import {
  createVaultNote,
  deleteVaultNote,
  displayTitle,
  ensureVaultLoaded,
  exportNoteMarkdown,
  findNoteByTitle,
  flushVault,
  getBacklinks,
  getVaultNote,
  hasVaultSaveError,
  importMarkdown,
  isVaultNoteSavePending,
  listVaultNotes,
  listVaultTags,
  notesForVersion,
  onVaultSaveResult,
  retryVaultNoteSave,
  saveVaultNoteNow,
  scheduleVaultNoteSave,
  searchVaultNotes,
  sharedVerseNoteId,
  versionVerseNoteId,
  type VaultNote,
} from "../../core/vault/store.ts";
import {
  escapeMdHtml,
  linkDisplayText,
  parseLinks,
  renderMarkdown,
  slugify,
  type ParsedLink,
} from "../../core/vault/markdown.ts";
import { VERSIONS, bookByFile, normalizeName, parseRefTarget, resolveVersion } from "../../core/vault/refs.ts";
import {
  deleteWordNote,
  ensureWordNotesLoaded,
  getWordNote,
  listWordNotes,
  retryWordNoteSave,
  saveWordNote,
  searchWordNotes,
  wordNotesBacklinkingNote,
} from "../../core/wordNoteStore.ts";
import {
  formatWordNoteRef,
  truncateWordText,
  wordNoteExportMarkdown,
  wordNoteTitle,
  wordNoteVersionLabel,
  type WordNote,
} from "../../core/wordNotes.ts";
import { state } from "../../app/state.ts";
import { emit } from "../../app/bus.ts";
import { skeletonHtml } from "../../ui/skeleton.ts";
import { icon } from "../../ui/icons.ts";
import {
  applyTrigger,
  detectTrigger,
  suggestForTrigger,
  type TriggerMatch,
  type TriggerSuggestion,
} from "../../core/vault/triggers.ts";
import "./wordNotes.css";

export interface VaultViewHost {
  onBack: () => void;
  openVerse: (bookFile: string, chapter: number, verse?: number) => void;
  openStrong: (code: string) => void;
}

export interface VaultViewController {
  init(host: VaultViewHost): void;
  onShow(): void;
  onHide(): void;
  openNote(id: string): void;
  openNewNote(): void;
  openWordNote(id: string): void;
  refresh(): void;
}

function byId<T extends HTMLElement = HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

function escapeAttr(str: string): string {
  return escapeMdHtml(str).replace(/`/g, "&#96;");
}

function truncate(text: string, max = 120): string {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function formatUpdated(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/* ---------- Estado de la vista ---------- */

let host: VaultViewHost | null = null;
let mode: "list" | "editor" | "word-editor" = "list";
let activeId: string | null = null;
let activeWordId: string | null = null;
let listQuery = "";
let listLimit = 20;
let listTab: "general" | "verse" = "general";
let versionFilter: string | null = null;
let previewOn = true;
let previewSeq = 0;
let previewTimer = 0;
let toastTimer = 0;
let wordSaveTimer = 0;
let wordSaveSeq = 0;
const wordSaveFailed = new Set<string>();
let viewSeq = 0;

/* Estado del popover de triggers */
let triggerOpen = false;
let triggerMatch: TriggerMatch | null = null;
let triggerItems: TriggerSuggestion[] = [];
let triggerIndex = 0;
let triggerSeq = 0;
let triggerTimer = 0;
let triggerAbort: AbortController | null = null;

/* ---------- Toast ---------- */

function showVaultToast(message: string): void {
  const el = byId("vault-toast");
  if (!el) return;
  el.textContent = message;
  el.hidden = false;
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    el.hidden = true;
  }, 2200);
}

/* ---------- Lista de notas ---------- */

function noteCardHtml(note: VaultNote): string {
  const tags = note.tags.map((t) => `<span class="vault-tag-chip vault-tag-mini">#${escapeMdHtml(t)}</span>`).join("");
  const excerpt = truncate(note.plainText || "Nota vacía", 120);
  const scope = note.verseKey
    ? `<span class="chip note-scope${note.versionId ? " active" : ""}">${note.versionId ? `Solo ${escapeMdHtml(note.versionId)}` : "Compartida"}</span>`
    : "";
  return `<button type="button" class="vault-note-item" data-vault-note="${escapeAttr(note.id)}" aria-label="${escapeAttr(displayTitle(note))}">
    <div class="vault-note-head">
      <span class="vault-note-title">${escapeMdHtml(displayTitle(note))}</span>
      ${note.ref ? `<span class="vault-note-ref">${escapeMdHtml(note.ref)}</span>` : ""}
      ${scope}
    </div>
    <div class="vault-note-excerpt">${escapeMdHtml(excerpt)}</div>
    <div class="vault-note-meta">
      <span class="vault-note-date">${escapeMdHtml(formatUpdated(note.updatedAt))}</span>
      ${tags ? `<span class="vault-tags vault-tags-mini">${tags}</span>` : ""}
    </div>
  </button>`;
}

function wordNoteCardHtml(note: WordNote): string {
  const ref = formatWordNoteRef(note);
  const quote = truncate(note.text, 64) || "Palabra";
  const version = wordNoteVersionLabel(note.versionId);
  return `<button type="button" class="vault-note-item word-note-item" data-vault-word-note="${escapeAttr(
    note.id
  )}" aria-label="${escapeAttr(`Nota de palabra: ${quote}`)}">
    <div class="vault-note-head">
      <span class="vault-note-title">«${escapeMdHtml(quote)}»</span>
      ${ref ? `<span class="vault-note-ref">${escapeMdHtml(ref)}</span>` : ""}
      <span class="chip note-scope word-note-chip">Palabra</span>
    </div>
    <div class="vault-note-excerpt">${escapeMdHtml(truncate(note.body, 120))}</div>
    <div class="vault-note-meta">
      <span class="vault-note-date">${escapeMdHtml(formatUpdated(note.updatedAt))}</span>
      <span class="vault-note-date">${escapeMdHtml(version)}</span>
    </div>
  </button>`;
}

function byUpdatedDesc(a: { updatedAt: string }, b: { updatedAt: string }): number {
  return a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0;
}

function tabsHtml(): string {
  const tab = (id: "general" | "verse", label: string) =>
    `<button type="button" class="vault-tab${listTab === id ? " active" : ""}" data-vault-tab="${id}" aria-pressed="${
      listTab === id ? "true" : "false"
    }">${label}</button>`;
  return `<div class="segmented vault-tabs" role="group" aria-label="Tipo de notas">${tab("general", "Generales")}${tab("verse", "Por versículo")}</div>`;
}

function versionChipsHtml(): string {
  const chip = (value: string | null, label: string) =>
    `<button type="button" class="chip${versionFilter === value ? " active" : ""}" data-vault-version="${
      value ?? "all"
    }" aria-pressed="${versionFilter === value ? "true" : "false"}">${escapeMdHtml(label)}</button>`;
  return `<div class="vault-version-chips" role="group" aria-label="Filtrar por versión">${chip(null, "Todas")}${VERSIONS.map((v) =>
    chip(v.code, v.code)
  ).join("")}</div>`;
}

interface VerseGroup {
  vault: VaultNote[];
  word: WordNote[];
}

function verseGroupsHtml(notes: VaultNote[], wordNotes: WordNote[] = []): string {
  const groups = new Map<string, Map<number, Map<number, VerseGroup>>>();
  const ensureVerse = (bookFile: string, chapter: number, verse: number): VerseGroup => {
    const chapters = groups.get(bookFile) || new Map<number, Map<number, VerseGroup>>();
    const verses = chapters.get(chapter) || new Map<number, VerseGroup>();
    const group = verses.get(verse) || { vault: [], word: [] };
    verses.set(verse, group);
    chapters.set(chapter, verses);
    groups.set(bookFile, chapters);
    return group;
  };
  for (const note of notes) {
    const parts = String(note.verseKey || "").split(":");
    if (parts.length < 3) continue;
    const bookFile = parts[0];
    const chapter = parseInt(parts[1], 10);
    const verse = parseInt(parts[2], 10);
    if (!Number.isFinite(chapter) || !Number.isFinite(verse)) continue;
    ensureVerse(bookFile, chapter, verse).vault.push(note);
  }
  for (const note of wordNotes) {
    if (!note.bookFile || !note.chapter || !note.verse) continue;
    ensureVerse(note.bookFile, note.chapter, note.verse).word.push(note);
  }
  const html: string[] = [];
  for (const [bookFile, chapters] of groups) {
    const book = bookByFile(bookFile);
    html.push(`<section class="vault-group"><h3 class="vault-group-title">${escapeMdHtml(book?.name || bookFile)}</h3>`);
    for (const [chapter, verses] of [...chapters.entries()].sort((a, b) => a[0] - b[0])) {
      html.push(`<div class="vault-chapter"><h4 class="vault-chapter-title">Capítulo ${chapter}</h4>`);
      for (const [verse, group] of [...verses.entries()].sort((a, b) => a[0] - b[0])) {
        const cards = [
          ...group.vault.sort(byUpdatedDesc).map(noteCardHtml),
          ...group.word.sort(byUpdatedDesc).map(wordNoteCardHtml),
        ].join("");
        html.push(`<div class="vault-verse"><div class="vault-verse-title">Versículo ${verse}</div>${cards}</div>`);
      }
      html.push(`</div>`);
    }
    html.push(`</section>`);
  }
  return html.join("");
}

function wordNoteSectionHtml(words: WordNote[], total: number): string {
  if (!words.length) return "";
  return `<div class="word-note-section">
    <div class="sheet-section-label">Notas de palabra (${total})</div>
    <div class="vault-note-list">${words.map(wordNoteCardHtml).join("")}</div>
  </div>`;
}

function resultsHtml(): string {
  const { results } = searchVaultNotes(listQuery, 500);
  const hasNotes = listVaultNotes().length > 0 || listWordNotes().length > 0;
  const query = listQuery.trim();
  let notesHtml: string;
  let total: number;
  let visibleCount: number;
  if (listTab === "verse") {
    const vaultFiltered = notesForVersion(
      results.filter((n) => Boolean(n.verseKey)),
      versionFilter
    );
    const wordSearch = searchWordNotes(listQuery, { versionId: versionFilter, limit: 500 });
    const combined = [
      ...vaultFiltered.map((note) => ({ kind: "vault" as const, updatedAt: note.updatedAt, note })),
      ...wordSearch.results.map((word) => ({ kind: "word" as const, updatedAt: word.updatedAt, word })),
    ].sort(byUpdatedDesc);
    total = combined.length;
    const visible = combined.slice(0, listLimit);
    visibleCount = visible.length;
    const visibleNotes = visible.filter((item) => item.kind === "vault").map((item) => item.note);
    const visibleWords = visible.filter((item) => item.kind === "word").map((item) => item.word);
    notesHtml = visible.length
      ? `<div class="vault-note-list">${verseGroupsHtml(visibleNotes, visibleWords)}</div>`
      : `<p class="vault-empty">${hasNotes ? "Sin notas para esta búsqueda." : "Aún no hay notas."}</p>`;
  } else {
    const general = results.filter((n) => !n.verseKey).sort(byUpdatedDesc);
    const wordSearch = searchWordNotes(listQuery, { limit: 500 });
    const visibleGeneral = general.slice(0, listLimit);
    const visibleWords = wordSearch.results.slice(0, listLimit);
    total = general.length + wordSearch.total;
    visibleCount = visibleGeneral.length + visibleWords.length;
    notesHtml = `${visibleWords.length ? wordNoteSectionHtml(visibleWords, wordSearch.total) : ""}${
      visibleGeneral.length ? `<div class="vault-note-list">${visibleGeneral.map(noteCardHtml).join("")}</div>` : ""
    }${
      !visibleGeneral.length && !visibleWords.length
        ? `<p class="vault-empty">${hasNotes ? "Sin notas para esta búsqueda." : "Aún no hay notas."}</p>`
        : ""
    }`;
  }
  const more =
    total > visibleCount
      ? `<button type="button" class="m3-btn btn-tonal" data-vault-action="more">Ver más (${total - visibleCount})</button>`
      : "";
  const status = `${total} nota(s)${query ? ` para «${escapeMdHtml(query)}»` : ""}`;
  return `<div class="vault-status" id="vault-search-status">${status}</div>
    ${tabsHtml()}
    ${listTab === "verse" ? versionChipsHtml() : ""}
    ${notesHtml}
    ${more}`;
}

function tagsSectionHtml(): string {
  const tags = listVaultTags();
  const chips = tags
    .map(
      (t) =>
        `<button type="button" class="vault-tag-chip" data-vault-tag="${escapeAttr(t.tag)}">#${escapeMdHtml(t.tag)}<span class="vault-tag-count">${t.count}</span></button>`
    )
    .join("");
  return `<div class="sheet-section-label">Tags usados (${tags.length})</div>
    ${
      tags.length
        ? `<div class="vault-tags">${chips}</div>`
        : `<p class="vault-empty">Aún no hay etiquetas.</p>`
    }`;
}

function updateListResults(): void {
  const el = byId("vault-results");
  if (el) el.innerHTML = resultsHtml();
}

function renderList(): void {
  const scroll = byId("vault-scroll");
  if (!scroll) return;
  mode = "list";
  activeId = null;
  activeWordId = null;
  setHeader("Notas");
  scroll.scrollTop = 0;
  scroll.innerHTML = `<div class="vault-panel">
    <div class="vault-toolbar">
      <div class="vault-search-row">
        <input id="vault-search-input" class="vault-search-input" type="search" autocomplete="off" placeholder="Buscar en Notas… tag:#estudio ref:Gn 1:1" value="${escapeAttr(listQuery)}" aria-label="Buscar en Notas">
        <button type="button" class="m3-btn btn-tonal" data-vault-action="clear-search">Limpiar</button>
      </div>
      <div class="vault-search-hint">Filtros: <code>tag:#estudio</code> · <code>ref:Gn 1:1</code> · <code>strong:H0430</code> · <code>version:RV1909</code></div>
      <div class="vault-actions">
        <button type="button" class="m3-btn btn-filled" data-vault-action="new">+ Nueva nota</button>
        <button type="button" class="m3-btn btn-tonal" data-vault-action="import">Importar .md</button>
        <button type="button" class="m3-btn btn-tonal" data-vault-action="export-all">Exportar todo</button>
        <input type="file" id="vault-import-input" accept=".md,.markdown,text/markdown,text/plain" multiple hidden>
      </div>
    </div>
    <div class="vault-tags-section">${tagsSectionHtml()}</div>
    <div id="vault-results" class="vault-results">${resultsHtml()}</div>
  </div>`;
}

async function refreshList(): Promise<void> {
  const seq = ++viewSeq;
  await Promise.all([ensureVaultLoaded(), ensureWordNotesLoaded()]);
  if (seq !== viewSeq) return;
  hideTrigger();
  previewSeq++;
  renderList();
}

/* ---------- Editor ---------- */

function setHeader(text: string): void {
  const title = byId("vault-title");
  if (title) title.textContent = text;
  const newBtn = byId("vault-new-btn");
  if (newBtn) newBtn.style.display = mode === "list" ? "" : "none";
}

type SaveStatus = "saved" | "saving" | "error";

function setSaveStatus(status: SaveStatus): void {
  const el = byId("vault-save-status");
  if (el) {
    el.textContent = status === "saved" ? "Guardado" : status === "saving" ? "Guardando…" : "Error al guardar";
    el.classList.toggle("vault-save-error", status === "error");
  }
  const retry = byId("vault-save-retry");
  if (retry) retry.hidden = status !== "error";
}

function saveStatusHtml(): string {
  return `<span class="vault-save-status" id="vault-save-status">Guardado</span><button type="button" class="vault-save-retry" id="vault-save-retry" data-vault-action="retry-save" hidden>Reintentar</button>`;
}

function renderEditor(note: VaultNote, focus: boolean): void {
  const scroll = byId("vault-scroll");
  if (!scroll) return;
  scroll.scrollTop = 0;
  scroll.innerHTML = `<div class="vault-editor" data-editor-id="${escapeAttr(note.id)}">
    <div class="vault-editor-top">
      <button type="button" class="lex-back" data-vault-action="back-to-list">${icon("arrow_back")} Notas</button>
      ${saveStatusHtml()}
    </div>
    <div class="vault-editor-actions">
      <button type="button" class="m3-btn btn-tonal" data-vault-action="toggle-preview" aria-pressed="${previewOn ? "true" : "false"}">Vista previa</button>
      <button type="button" class="m3-btn btn-tonal" data-vault-action="export-note">Exportar .md</button>
      <button type="button" class="m3-btn btn-tonal vault-danger" data-vault-action="delete-note">Eliminar</button>
    </div>
    <input id="vault-editor-title" class="vault-input vault-title-input" type="text" placeholder="Título de la nota" value="${escapeAttr(note.title)}" aria-label="Título de la nota">
    <input id="vault-editor-ref" class="vault-input" type="text" placeholder="Referencia (opcional): Gn 1:1" value="${escapeAttr(note.ref || "")}" aria-label="Referencia bíblica">
    ${
      note.verseKey
        ? `<div class="vault-editor-scope">
      <button type="button" class="chip${note.versionId ? " active" : ""}" data-vault-action="toggle-version" aria-pressed="${
        note.versionId ? "true" : "false"
      }">${note.versionId ? `Solo ${escapeMdHtml(note.versionId)}` : "Compartida"}</button>
      <span class="vault-scope-hint">${
        note.versionId ? "Nota solo para esta versión" : "Nota compartida entre versiones"
      }</span>
    </div>`
        : ""
    }
    <textarea id="vault-editor-input" class="vault-textarea" spellcheck="false" placeholder="Escribe en Markdown…&#10;@ referencia · @@ versión · π Strong&#10;#etiqueta  [[Gn 1:1]]  ![[Gn 1:1|RV1909]]" aria-label="Editor Markdown">${escapeMdHtml(note.bodyMd)}</textarea>
    <div id="vault-preview" class="vault-preview vault-md"${previewOn ? "" : " hidden"}></div>
    <div id="vault-editor-tags" class="vault-tags vault-editor-tags"></div>
    <div id="vault-backlinks" class="vault-backlinks"></div>
  </div>`;

  const ta = byId<HTMLTextAreaElement>("vault-editor-input");
  const titleInput = byId<HTMLInputElement>("vault-editor-title");
  const refInput = byId<HTMLInputElement>("vault-editor-ref");

  const onFieldInput = () => scheduleCurrentSave();
  titleInput?.addEventListener("input", onFieldInput);
  refInput?.addEventListener("input", onFieldInput);
  ta?.addEventListener("input", () => {
    scheduleCurrentSave();
    evaluateTrigger();
  });
  ta?.addEventListener("keyup", (e) => {
    if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) evaluateTrigger();
  });
  ta?.addEventListener("click", () => evaluateTrigger());
  ta?.addEventListener("keydown", onEditorKeydown);
  setSaveStatus(hasVaultSaveError(note.id) ? "error" : "saved");
  if (focus) window.setTimeout(() => ta?.focus(), 40);
}

function renderWordNoteEditor(note: WordNote, focus: boolean): void {
  const scroll = byId("vault-scroll");
  if (!scroll) return;
  scroll.scrollTop = 0;
  const ref = formatWordNoteRef(note);
  const version = wordNoteVersionLabel(note.versionId);
  scroll.innerHTML = `<div class="vault-editor word-note-editor" data-editor-word-id="${escapeAttr(note.id)}">
    <div class="vault-editor-top">
      <button type="button" class="lex-back" data-vault-action="back-to-list">${icon("arrow_back")} Notas</button>
      ${saveStatusHtml()}
    </div>
    <div class="vault-editor-actions">
      <button type="button" class="m3-btn btn-tonal" data-vault-action="export-word">Exportar .md</button>
      <button type="button" class="m3-btn btn-tonal vault-danger" data-vault-action="delete-word">Eliminar</button>
    </div>
    <div class="word-note-quote">
      <span class="word-note-quote-text">«${escapeMdHtml(note.text)}»</span>
      <span class="word-note-quote-ref">${escapeMdHtml([ref, version].filter(Boolean).join(" · "))}</span>
    </div>
    <textarea id="vault-word-input" class="vault-textarea" spellcheck="false" placeholder="Escribe una nota…" aria-label="Nota de palabra">${escapeMdHtml(
      note.body
    )}</textarea>
  </div>`;
  const ta = byId<HTMLTextAreaElement>("vault-word-input");
  setSaveStatus(wordSaveFailed.has(note.id) ? "error" : "saved");
  if (focus) window.setTimeout(() => ta?.focus(), 40);
}

function scheduleWordNoteSaveFromEditor(): void {
  if (mode !== "word-editor" || !activeWordId) return;
  const id = activeWordId;
  const body = byId<HTMLTextAreaElement>("vault-word-input")?.value ?? "";
  if (!body.trim()) return;
  setSaveStatus("saving");
  const seq = ++wordSaveSeq;
  if (wordSaveTimer) window.clearTimeout(wordSaveTimer);
  wordSaveTimer = window.setTimeout(() => {
    wordSaveTimer = 0;
    if (mode !== "word-editor" || activeWordId !== id) return;
    const current = byId<HTMLTextAreaElement>("vault-word-input")?.value ?? "";
    if (!current.trim()) return;
    void persistWordNoteEditor(id, current).then((ok) => {
      if (seq !== wordSaveSeq || activeWordId !== id) return;
      setSaveStatus(ok ? "saved" : "error");
    });
  }, 350);
}

async function persistWordNoteEditor(id: string, body: string, force = false): Promise<boolean> {
  const note = getWordNote(id);
  if (!note || !body.trim()) return true;
  if (!force && body === note.body) return true;
  try {
    if (force && body === note.body) {
      const ok = await retryWordNoteSave(id);
      if (!ok) {
        wordSaveFailed.add(id);
        return false;
      }
    } else {
      await saveWordNote({
        id: note.id,
        versionId: note.versionId,
        bookFile: note.bookFile,
        chapter: note.chapter,
        verse: note.verse,
        start: note.start,
        end: note.end,
        text: note.text,
        body,
      });
    }
    wordSaveFailed.delete(id);
    emit("wordnotes:changed");
    return true;
  } catch (err) {
    console.error("No se pudo guardar la nota de palabra:", err);
    wordSaveFailed.add(id);
    return false;
  }
}

async function flushWordEditor(): Promise<void> {
  if (mode !== "word-editor" || !activeWordId) return;
  if (wordSaveTimer) {
    window.clearTimeout(wordSaveTimer);
    wordSaveTimer = 0;
  }
  const id = activeWordId;
  const note = getWordNote(id);
  if (!note) return;
  const ta = byId<HTMLTextAreaElement>("vault-word-input");
  const value = ta ? ta.value : note.body;
  if (!value.trim()) {
    const ok = await deleteWordNote(id);
    if (ok) {
      wordSaveFailed.delete(id);
      emit("wordnotes:changed");
    } else {
      showVaultToast("Error al guardar");
    }
    return;
  }
  if (value !== note.body) await persistWordNoteEditor(id, value);
  else if (wordSaveFailed.has(id)) await persistWordNoteEditor(id, value, true);
}

async function retryActiveSave(): Promise<void> {
  if (mode === "editor" && activeId) {
    const id = activeId;
    setSaveStatus("saving");
    const ok = await retryVaultNoteSave(id);
    if (mode !== "editor" || activeId !== id) return;
    if (isVaultNoteSavePending(id)) setSaveStatus("saving");
    else setSaveStatus(ok ? "saved" : "error");
    return;
  }
  if (mode === "word-editor" && activeWordId) {
    const id = activeWordId;
    if (wordSaveTimer) {
      window.clearTimeout(wordSaveTimer);
      wordSaveTimer = 0;
    }
    const value = byId<HTMLTextAreaElement>("vault-word-input")?.value ?? "";
    if (!value.trim()) return;
    const seq = ++wordSaveSeq;
    setSaveStatus("saving");
    const note = getWordNote(id);
    const ok = await persistWordNoteEditor(id, value, !!note && value === note.body);
    if (seq !== wordSaveSeq || activeWordId !== id) return;
    setSaveStatus(ok ? "saved" : "error");
  }
}

function scheduleCurrentSave(): void {
  if (mode !== "editor" || !activeId) return;
  const title = byId<HTMLInputElement>("vault-editor-title")?.value ?? "";
  const ref = byId<HTMLInputElement>("vault-editor-ref")?.value ?? "";
  const bodyMd = byId<HTMLTextAreaElement>("vault-editor-input")?.value ?? "";
  const note = scheduleVaultNoteSave({ id: activeId, title, bodyMd, ref });
  setHeader(displayTitle(note));
  renderEditorTags(note);
  setSaveStatus("saving");
  if (previewTimer) window.clearTimeout(previewTimer);
  previewTimer = window.setTimeout(() => {
    previewTimer = 0;
    const id = activeId;
    if (!id) return;
    const current = getVaultNote(id);
    if (current) void updatePreview(current);
  }, 220);
}

function renderEditorTags(note: VaultNote): void {
  const el = byId("vault-editor-tags");
  if (!el) return;
  el.innerHTML = note.tags.length
    ? note.tags.map((t) => `<span class="vault-tag-chip vault-tag-mini">#${escapeMdHtml(t)}</span>`).join("")
    : "";
}

function renderBacklinks(note: VaultNote): void {
  const el = byId("vault-backlinks");
  if (!el) return;
  const backs = getBacklinks(note);
  const wordBacks = wordNotesBacklinkingNote(note);
  const total = backs.length + wordBacks.length;
  el.innerHTML = `<div class="sheet-section-label">Backlinks (${total})</div>${
    total
      ? `${backs
          .map(
            (n) =>
              `<button type="button" class="vault-backlink" data-vault-note="${escapeAttr(n.id)}"><span class="vault-backlink-title">${escapeMdHtml(
                displayTitle(n)
              )}</span><span class="vault-backlink-excerpt">${escapeMdHtml(truncate(n.plainText, 70))}</span></button>`
          )
          .join("")}${wordBacks
          .map((wn) => {
            const ref = formatWordNoteRef(wn);
            return `<button type="button" class="vault-backlink" data-vault-word-note="${escapeAttr(
              wn.id
            )}"><span class="vault-backlink-title">Palabra: ${escapeMdHtml(truncateWordText(wn.text, 30))}${
              ref ? ` · ${escapeMdHtml(ref)}` : ""
            }</span><span class="vault-backlink-excerpt">${escapeMdHtml(truncate(wn.body, 70))}</span></button>`;
          })
          .join("")}`
      : `<p class="vault-empty">Sin backlinks.</p>`
  }`;
}

/* ---------- Vista previa y embeds ---------- */

function escapeAttrQuote(str: string): string {
  return escapeMdHtml(str).replace(/"/g, "&quot;");
}

function wikilinkHtml(link: ParsedLink): string {
  const label = linkDisplayText(link);
  return `<button type="button" class="wikilink wikilink-${link.type}" data-link-type="${link.type}" data-link-key="${escapeAttrQuote(
    link.key
  )}" title="${escapeAttrQuote(link.raw)}">${escapeMdHtml(label)}</button>`;
}

function embedUnavailable(text: string): string {
  return `<div class="vault-embed vault-embed-unavailable">${escapeMdHtml(text)}</div>`;
}

async function embedHtmlFor(link: ParsedLink, source: VaultNote): Promise<string> {
  if (link.type === "ref") {
    const ref = parseRefTarget(link.key);
    if (!ref) return embedUnavailable(`Referencia no válida: ${link.key}`);
    const versionRaw = (link.alias || "RV1909").trim();
    const version = resolveVersion(versionRaw);
    if (!version) return embedUnavailable(`Versión desconocida: ${versionRaw}.`);
    if (!version.available) {
      return `<div class="vault-embed vault-embed-unavailable" data-embed-version="${escapeAttrQuote(
        version.code
      )}">Versión ${escapeMdHtml(version.code)}: sin texto instalado en este dispositivo. Solo RV1909 está disponible.</div>`;
    }
    const segments = await loadVersionChapter(version.code.toLowerCase(), ref.book.file, ref.chapter);
    if (ref.verse !== undefined) {
      const seg = segments.find((s) => s.number === ref.verse);
      if (!seg) return embedUnavailable(`${link.key} no está en el texto ${version.code}.`);
      return `<div class="vault-embed vault-embed-verse" data-embed-ref="${escapeAttrQuote(link.key)}" data-embed-version="${escapeAttrQuote(
        version.code
      )}"><div class="vault-embed-ref">${escapeMdHtml(ref.book.name)} ${ref.chapter}:${ref.verse} · ${escapeMdHtml(
        version.code
      )}</div><p class="vault-embed-text">${escapeMdHtml(seg.text)}</p></div>`;
    }
    const verses = segments
      .map((s) => `<span class="vault-embed-vnum">${s.number}.</span> ${escapeMdHtml(s.text)}`)
      .join(" ");
    return `<div class="vault-embed vault-embed-chapter" data-embed-ref="${escapeAttrQuote(link.key)}" data-embed-version="${escapeAttrQuote(
      version.code
    )}"><div class="vault-embed-ref">${escapeMdHtml(ref.book.name)} ${ref.chapter} · ${escapeMdHtml(
      version.code
    )}</div><p class="vault-embed-text">${verses}</p></div>`;
  }
  if (link.type === "strong") {
    const code = canonicalStrongCode(link.key);
    const entry = await lookupStrong(code);
    if (!entry) return embedUnavailable(`Strong ${code}: sin datos en el léxico.`);
    const def = truncate(entry.definition || "", 360);
    return `<div class="vault-embed vault-embed-strong" data-embed-strong="${escapeAttrQuote(code)}"><div class="vault-embed-ref">Strong ${escapeMdHtml(
      code
    )} · ${escapeMdHtml(entry.lemma || "—")}${entry.gloss ? ` · ${escapeMdHtml(entry.gloss)}` : ""}</div>${
      entry.translit ? `<div class="vault-embed-meta">${escapeMdHtml(entry.translit)}</div>` : ""
    }<p class="vault-embed-text">${escapeMdHtml(def)}</p></div>`;
  }
  if (link.type === "version") {
    const version = resolveVersion(link.key);
    if (!version) return embedUnavailable(`Versión desconocida: ${link.key}.`);
    if (!version.available) {
      return `<div class="vault-embed vault-embed-unavailable" data-embed-version="${escapeAttrQuote(
        version.code
      )}">Versión ${escapeMdHtml(version.code)}: sin texto instalado en este dispositivo.</div>`;
    }
    return `<div class="vault-embed vault-embed-version" data-embed-version="${escapeAttrQuote(
      version.code
    )}"><div class="vault-embed-ref">@${escapeMdHtml(version.code)} · ${escapeMdHtml(version.name)}</div><p class="vault-embed-text">Disponible en Lectura y en embeds con ${
      version.code
    }.</p></div>`;
  }
  // Nota incrustada
  if (normalizeName(link.key) === normalizeName(displayTitle(source))) {
    return embedUnavailable("No se puede incrustar la misma nota.");
  }
  const target = findNoteByTitle(link.key, source.id);
  if (!target) return embedUnavailable(`Nota «${link.key}» no encontrada.`);
  const inner = renderMarkdown(target.bodyMd, {
    linkHtml: (l) => wikilinkHtml(l),
    embedHtml: (l) => embedUnavailable(`Embed anidado no mostrado: ${l.key}`),
  });
  return `<div class="vault-embed vault-embed-note"><div class="vault-embed-ref">${escapeMdHtml(
    displayTitle(target)
  )}</div><div class="vault-md">${inner || `<p class="vault-empty">Nota vacía.</p>`}</div></div>`;
}

async function resolveEmbeds(source: VaultNote): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  for (const link of parseLinks(source.bodyMd)) {
    if (!link.embed || map.has(link.raw)) continue;
    try {
      map.set(link.raw, await embedHtmlFor(link, source));
    } catch (err) {
      map.set(link.raw, embedUnavailable(`No se pudo cargar ${link.raw}: ${String((err as Error)?.message || err)}`));
    }
  }
  return map;
}

async function updatePreview(note: VaultNote): Promise<void> {
  const seq = ++previewSeq;
  const embedMap = await resolveEmbeds(note);
  if (seq !== previewSeq) return;
  if (mode !== "editor" || activeId !== note.id) return;
  const el = byId("vault-preview");
  if (!el) return;
  const html = renderMarkdown(note.bodyMd, {
    linkHtml: (link) => wikilinkHtml(link),
    embedHtml: (link) => embedMap.get(link.raw) ?? embedUnavailable(`No se pudo resolver ${link.raw}`),
  });
  el.innerHTML = html || `<p class="vault-empty">Sin contenido.</p>`;
  renderBacklinks(note);
}

/* ---------- Acciones del editor ---------- */

async function openEditor(id: string, focus = false): Promise<void> {
  const seq = ++viewSeq;
  await ensureVaultLoaded();
  if (seq !== viewSeq) return;
  const note = getVaultNote(id);
  if (!note) {
    await refreshList();
    return;
  }
  mode = "editor";
  activeId = id;
  activeWordId = null;
  previewOn = true;
  hideTrigger();
  setHeader(displayTitle(note));
  renderEditor(note, focus);
  renderEditorTags(note);
  renderBacklinks(note);
  void updatePreview(note);
}

async function openWordNoteEditor(id: string, focus = false): Promise<void> {
  const seq = ++viewSeq;
  await ensureWordNotesLoaded();
  if (seq !== viewSeq) return;
  const note = getWordNote(id);
  if (!note) {
    await refreshList();
    return;
  }
  mode = "word-editor";
  activeId = null;
  activeWordId = id;
  hideTrigger();
  setHeader("Nota de palabra");
  renderWordNoteEditor(note, focus);
}

async function openNewNote(): Promise<void> {
  await ensureVaultLoaded();
  const note = await createVaultNote();
  await openEditor(note.id, true);
}

async function toggleNoteVersion(): Promise<void> {
  if (mode !== "editor" || !activeId) return;
  await flushVault();
  const note = getVaultNote(activeId);
  if (!note || !note.verseKey) return;
  const targetVersion = note.versionId ? null : resolveVersion(state.currentVersionId)?.code || "RV1909";
  const targetId = targetVersion
    ? versionVerseNoteId(note.verseKey, targetVersion)
    : sharedVerseNoteId(note.verseKey);
  if (getVaultNote(targetId)) {
    await openEditor(targetId);
    showVaultToast(targetVersion ? `Nota solo para ${targetVersion}` : "Nota compartida");
    return;
  }
  // Crea la contraparte sin borrar la nota actual.
  const copy = await saveVaultNoteNow({
    id: targetId,
    verseKey: note.verseKey,
    versionId: targetVersion,
    title: note.title,
    ref: note.ref,
    bodyMd: note.bodyMd,
  });
  await openEditor(copy.id);
  showVaultToast(
    targetVersion
      ? `Copia creada: solo ${targetVersion}. La nota compartida se conserva.`
      : "Copia compartida creada. La nota de versión se conserva."
  );
}

async function leaveEditorToList(): Promise<void> {
  hideTrigger();
  previewSeq++;
  if (mode === "word-editor") {
    const id = activeWordId;
    await flushWordEditor();
    activeWordId = null;
    if (id && !getWordNote(id)) showVaultToast("Nota eliminada");
    await refreshList();
    return;
  }
  const id = activeId;
  if (id) {
    const note = getVaultNote(id);
    if (note && !note.title.trim() && !note.bodyMd.trim() && !(note.ref || "").trim()) {
      const ok = await deleteVaultNote(id);
      if (!ok) showVaultToast("Error al guardar");
    } else {
      await flushVault();
      if (hasVaultSaveError(id)) showVaultToast("Error al guardar; los cambios quedan en el diario local.");
    }
  }
  await refreshList();
}

function downloadFile(name: string, content: string): void {
  const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function exportCurrentNote(): Promise<void> {
  if (!activeId) return;
  await flushVault();
  const note = getVaultNote(activeId);
  if (!note) return;
  downloadFile(`${slugify(displayTitle(note))}.md`, exportNoteMarkdown(note));
  showVaultToast("Nota exportada como .md");
}

async function exportCurrentWordNote(): Promise<void> {
  if (!activeWordId) return;
  const id = activeWordId;
  if (wordSaveTimer) {
    window.clearTimeout(wordSaveTimer);
    wordSaveTimer = 0;
  }
  const ta = byId<HTMLTextAreaElement>("vault-word-input");
  const note = getWordNote(id);
  if (!note) return;
  if (ta && ta.value.trim()) {
    if (ta.value !== note.body) await persistWordNoteEditor(id, ta.value);
    else if (wordSaveFailed.has(id)) await persistWordNoteEditor(id, ta.value, true);
  }
  const current = getWordNote(id);
  if (!current) return;
  downloadFile(`${slugify(wordNoteTitle(current))}.md`, wordNoteExportMarkdown(current));
  showVaultToast("Nota exportada como .md");
}

function exportAllNotes(): void {
  const notes = listVaultNotes();
  const words = listWordNotes();
  const total = notes.length + words.length;
  if (total === 0) {
    showVaultToast("No hay notas para exportar.");
    return;
  }
  let index = 0;
  notes.forEach((note) => {
    const i = index++;
    window.setTimeout(() => {
      downloadFile(`${slugify(displayTitle(note))}.md`, exportNoteMarkdown(note));
    }, i * 250);
  });
  words.forEach((word) => {
    const i = index++;
    window.setTimeout(() => {
      downloadFile(`${slugify(wordNoteTitle(word))}.md`, wordNoteExportMarkdown(word));
    }, i * 250);
  });
  showVaultToast(`${total} nota(s) exportada(s) como .md`);
}

async function handleImportFiles(input: HTMLInputElement): Promise<void> {
  const files = input.files ? Array.from(input.files) : [];
  if (files.length === 0) return;
  let count = 0;
  for (const file of files) {
    try {
      const text = await file.text();
      const fallback = file.name.replace(/\.(md|markdown|txt)$/i, "");
      await importMarkdown(text, fallback);
      count++;
    } catch (err) {
      console.error(err);
    }
  }
  input.value = "";
  await refreshList();
  showVaultToast(`${count} nota(s) importada(s).`);
}

function applyTagFilter(tag: string): void {
  listQuery = `tag:#${tag}`;
  listLimit = 20;
  const input = byId<HTMLInputElement>("vault-search-input");
  if (input) input.value = listQuery;
  updateListResults();
}

function handleWikilink(el: Element): void {
  const type = el.getAttribute("data-link-type") || "";
  const key = el.getAttribute("data-link-key") || "";
  if (type === "ref") {
    const ref = parseRefTarget(key);
    if (!ref) return;
    const target = host;
    void flushVault().then(() => target?.openVerse(ref.book.file, ref.chapter, ref.verse));
    return;
  }
  if (type === "strong") {
    host?.openStrong(canonicalStrongCode(key));
    return;
  }
  if (type === "version") {
    const v = resolveVersion(key);
    if (!v) {
      showVaultToast(`Versión desconocida: ${key}`);
      return;
    }
    showVaultToast(
      v.available ? `${v.code} · ${v.name}: disponible en Lectura` : `${v.code}: sin texto instalado en este dispositivo`
    );
    return;
  }
  if (type === "note") {
    const target = findNoteByTitle(key, activeId || undefined);
    if (target) void openEditor(target.id);
    else showVaultToast(`No se encontró la nota «${key}».`);
  }
}

/* ---------- Popover de triggers (@, @@, π) ---------- */

function popoverEl(): HTMLElement | null {
  return byId("trigger-popover");
}

function positionTriggerPopover(): void {
  const pop = popoverEl();
  if (!pop || pop.hidden) return;
  const vv = window.visualViewport;
  const viewTop = vv ? vv.offsetTop : 0;
  const viewLeft = vv ? vv.offsetLeft : 0;
  const viewBottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
  const viewWidth = vv ? vv.width : window.innerWidth;
  const ta = byId<HTMLTextAreaElement>("vault-editor-input");
  const taRect = ta?.getBoundingClientRect();
  const width = Math.max(200, Math.min(taRect?.width || viewWidth - 16, viewWidth - 16));
  const left = Math.max(viewLeft + 8, Math.min(taRect?.left ?? viewLeft + 8, viewLeft + viewWidth - width - 8));
  const height = pop.offsetHeight;
  // Franja inferior compacta sobre el teclado (visualViewport) o justo encima del área de edición.
  let top = viewBottom - height - 10;
  if (taRect && taRect.bottom < viewBottom) {
    top = Math.max(viewTop + 8, taRect.bottom - height - 6);
  }
  top = Math.max(viewTop + 8, top);
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
  pop.style.width = `${Math.round(width)}px`;
}

function hideTrigger(): void {
  triggerOpen = false;
  triggerMatch = null;
  triggerItems = [];
  triggerIndex = 0;
  triggerSeq++;
  if (triggerTimer) {
    window.clearTimeout(triggerTimer);
    triggerTimer = 0;
  }
  if (triggerAbort) {
    triggerAbort.abort();
    triggerAbort = null;
  }
  const pop = popoverEl();
  if (pop) {
    pop.hidden = true;
    pop.innerHTML = "";
  }
}

function showTriggerSheet(seq: number, match: TriggerMatch, items: TriggerSuggestion[] | null): void {
  if (seq !== triggerSeq) return;
  const pop = popoverEl();
  if (!pop) return;
  triggerOpen = true;
  triggerItems = items || [];
  triggerIndex = 0;
  const hint =
    match.kind === "ref"
      ? "Referencia bíblica · libro capítulo:versículo"
      : match.kind === "version"
        ? "Versión de la Biblia"
        : "Strong en español · código, lema o glosa";
  let body: string;
  if (items === null) {
    body = skeletonHtml("sheet", 2);
  } else if (items.length === 0) {
    body = `<div class="trigger-empty">Sin sugerencias para «${escapeMdHtml(match.query)}»</div>`;
  } else {
    body = items
      .map(
        (it, i) => `<button type="button" class="trigger-item${i === 0 ? " active" : ""}" role="option" aria-selected="${
          i === 0 ? "true" : "false"
        }" data-trigger-index="${i}">
        <span class="trigger-label">${escapeMdHtml(it.label)}</span>
        <span class="trigger-detail">${escapeMdHtml(it.detail)}</span>
      </button>`
      )
      .join("");
  }
  pop.innerHTML = `<div class="trigger-head"><span class="trigger-head-title">${hint}</span><button type="button" class="trigger-close" data-trigger-close aria-label="Cerrar sugerencias">${icon("close")}</button></div>
    <div class="trigger-list" role="listbox">${body}</div>`;
  pop.hidden = false;
  positionTriggerPopover();
}

async function loadTriggerSuggestions(match: TriggerMatch): Promise<void> {
  const seq = ++triggerSeq;
  if (triggerAbort) triggerAbort.abort();
  const ctrl = new AbortController();
  triggerAbort = ctrl;
  if (match.kind !== "version") showTriggerSheet(seq, match, null);
  let items: TriggerSuggestion[] = [];
  try {
    items = await suggestForTrigger(match, ctrl.signal);
  } catch {
    items = [];
  }
  if (seq !== triggerSeq || ctrl.signal.aborted) return;
  showTriggerSheet(seq, match, items);
}

function evaluateTrigger(): void {
  if (mode !== "editor") return;
  const ta = byId<HTMLTextAreaElement>("vault-editor-input");
  if (!ta) return;
  const match = detectTrigger(ta.value, ta.selectionStart ?? ta.value.length);
  if (!match) {
    if (triggerOpen) hideTrigger();
    return;
  }
  triggerMatch = match;
  if (triggerTimer) window.clearTimeout(triggerTimer);
  triggerTimer = window.setTimeout(() => {
    triggerTimer = 0;
    if (triggerMatch) void loadTriggerSuggestions(triggerMatch);
  }, 90);
}

function highlightTriggerItem(): void {
  const pop = popoverEl();
  if (!pop) return;
  pop.querySelectorAll<HTMLElement>(".trigger-item").forEach((el, i) => {
    const active = i === triggerIndex;
    el.classList.toggle("active", active);
    el.setAttribute("aria-selected", active ? "true" : "false");
    if (active && typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "nearest" });
  });
  const activeEl = pop.querySelector<HTMLElement>(".trigger-item.active");
  if (activeEl && typeof activeEl.scrollIntoView === "function") activeEl.scrollIntoView({ block: "nearest" });
}

function selectTriggerItem(index: number): void {
  if (!triggerMatch || triggerItems.length === 0) return;
  const item = triggerItems[index];
  if (!item) return;
  const ta = byId<HTMLTextAreaElement>("vault-editor-input");
  if (!ta) return;
  const res = applyTrigger(ta.value, triggerMatch, item.insertion);
  ta.value = res.value;
  try {
    ta.setSelectionRange(res.cursor, res.cursor);
  } catch {}
  hideTrigger();
  ta.focus();
  ta.dispatchEvent(new Event("input", { bubbles: true }));
}

function onEditorKeydown(e: KeyboardEvent): void {
  if (!triggerOpen || !triggerMatch) return;
  const count = triggerItems.length;
  if (e.key === "ArrowDown") {
    if (count > 0) {
      e.preventDefault();
      triggerIndex = (triggerIndex + 1) % count;
      highlightTriggerItem();
    }
    return;
  }
  if (e.key === "ArrowUp") {
    if (count > 0) {
      e.preventDefault();
      triggerIndex = (triggerIndex - 1 + count) % count;
      highlightTriggerItem();
    }
    return;
  }
  if (e.key === "Enter") {
    if (count > 0) {
      e.preventDefault();
      selectTriggerItem(triggerIndex);
    }
    return;
  }
  if (e.key === "Tab") {
    if (count > 0) {
      e.preventDefault();
      selectTriggerItem(triggerIndex);
    }
    return;
  }
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    hideTrigger();
  }
}

/* ---------- Eventos ---------- */

function onScrollClick(e: MouseEvent): void {
  const target = e.target as Element;
  const actionEl = target.closest("[data-vault-action]");
  if (actionEl) {
    const action = actionEl.getAttribute("data-vault-action") || "";
    if (action === "back-to-list") {
      void leaveEditorToList();
    } else if (action === "retry-save") {
      void retryActiveSave();
    } else if (action === "new") {
      void openNewNote();
    } else if (action === "import") {
      byId<HTMLInputElement>("vault-import-input")?.click();
    } else if (action === "export-all") {
      exportAllNotes();
    } else if (action === "export-note") {
      void exportCurrentNote();
    } else if (action === "export-word") {
      void exportCurrentWordNote();
    } else if (action === "delete-word") {
      if (actionEl.getAttribute("data-armed") !== "1") {
        actionEl.setAttribute("data-armed", "1");
        actionEl.textContent = "¿Eliminar?";
        return;
      }
      const id = activeWordId;
      if (!id) return;
      void (async () => {
        if (wordSaveTimer) {
          window.clearTimeout(wordSaveTimer);
          wordSaveTimer = 0;
        }
        const ok = await deleteWordNote(id);
        if (!ok) {
          showVaultToast("Error al guardar");
          return;
        }
        wordSaveFailed.delete(id);
        emit("wordnotes:changed");
        activeWordId = null;
        await refreshList();
        showVaultToast("Nota eliminada");
      })();
    } else if (action === "toggle-preview") {
      previewOn = !previewOn;
      actionEl.setAttribute("aria-pressed", previewOn ? "true" : "false");
      const preview = byId("vault-preview");
      if (preview) preview.hidden = !previewOn;
      if (previewOn && activeId) {
        const note = getVaultNote(activeId);
        if (note) void updatePreview(note);
      }
    } else if (action === "toggle-version") {
      void toggleNoteVersion();
    } else if (action === "delete-note") {
      if (actionEl.getAttribute("data-armed") !== "1") {
        actionEl.setAttribute("data-armed", "1");
        actionEl.textContent = "¿Eliminar?";
        return;
      }
      const id = activeId;
      if (!id) return;
      void (async () => {
        const ok = await deleteVaultNote(id);
        if (!ok) {
          showVaultToast("Error al guardar");
          return;
        }
        activeId = null;
        await refreshList();
      })();
    } else if (action === "more") {
      listLimit += 20;
      updateListResults();
    } else if (action === "clear-search") {
      listQuery = "";
      listLimit = 20;
      const input = byId<HTMLInputElement>("vault-search-input");
      if (input) input.value = "";
      updateListResults();
    }
    return;
  }
  const tabEl = target.closest("[data-vault-tab]");
  if (tabEl) {
    const tab = tabEl.getAttribute("data-vault-tab");
    if (tab === "general" || tab === "verse") {
      listTab = tab;
      listLimit = 20;
      updateListResults();
    }
    return;
  }
  const versionEl = target.closest("[data-vault-version]");
  if (versionEl) {
    const value = versionEl.getAttribute("data-vault-version") || "all";
    versionFilter = value === "all" ? null : value;
    listLimit = 20;
    updateListResults();
    return;
  }
  const tagEl = target.closest("[data-vault-tag]");
  if (tagEl) {
    applyTagFilter(tagEl.getAttribute("data-vault-tag") || "");
    return;
  }
  const wordNoteEl = target.closest("[data-vault-word-note]");
  if (wordNoteEl) {
    const id = wordNoteEl.getAttribute("data-vault-word-note");
    if (id) void openWordNoteEditor(id);
    return;
  }
  const noteEl = target.closest("[data-vault-note]");
  if (noteEl) {
    const id = noteEl.getAttribute("data-vault-note");
    if (id) void openEditor(id);
    return;
  }
  const linkEl = target.closest("[data-link-type]");
  if (linkEl) handleWikilink(linkEl);
}

function onScrollInput(e: Event): void {
  const target = e.target as HTMLElement;
  if (target?.id === "vault-word-input") {
    scheduleWordNoteSaveFromEditor();
    return;
  }
  if (target?.id === "vault-search-input") {
    listQuery = (target as HTMLInputElement).value;
    listLimit = 20;
    updateListResults();
  }
}

function onScrollChange(e: Event): void {
  const target = e.target as HTMLElement;
  if (target?.id === "vault-import-input") {
    void handleImportFiles(target as HTMLInputElement);
  }
}

function handleBack(): void {
  if (mode === "editor" || mode === "word-editor") {
    void leaveEditorToList();
    return;
  }
  host?.onBack();
}

/* ---------- API pública ---------- */

function createVaultView(): VaultViewController {
  return {
    init(viewHost: VaultViewHost): void {
      host = viewHost;
      byId("vault-back-btn")?.addEventListener("click", handleBack);
      byId("vault-new-btn")?.addEventListener("click", () => void openNewNote());
      const scroll = byId("vault-scroll");
      scroll?.addEventListener("click", onScrollClick);
      scroll?.addEventListener("input", onScrollInput);
      scroll?.addEventListener("change", onScrollChange);

      onVaultSaveResult(({ id, ok }) => {
        if (mode !== "editor" || activeId !== id) return;
        if (isVaultNoteSavePending(id)) {
          setSaveStatus("saving");
          return;
        }
        setSaveStatus(ok ? "saved" : "error");
      });

      const pop = popoverEl();
      pop?.addEventListener("mousedown", (e) => e.preventDefault());
      pop?.addEventListener("click", (e) => {
        const target = e.target as Element;
        e.preventDefault();
        if (target.closest("[data-trigger-close]")) {
          hideTrigger();
          byId<HTMLTextAreaElement>("vault-editor-input")?.focus();
          return;
        }
        const item = target.closest("[data-trigger-index]");
        if (item) {
          const idx = parseInt(item.getAttribute("data-trigger-index") || "-1", 10);
          if (idx >= 0) selectTriggerItem(idx);
        }
      });

      const reposition = () => {
        if (triggerOpen) positionTriggerPopover();
      };
      window.addEventListener("resize", reposition);
      window.visualViewport?.addEventListener("resize", reposition);
      window.visualViewport?.addEventListener("scroll", reposition);
    },
    onShow(): void {
      void refreshList();
    },
    onHide(): void {
      hideTrigger();
      previewSeq++;
      void flushWordEditor();
      void flushVault();
    },
    openNote(id: string): void {
      void openEditor(id, false);
    },
    openNewNote(): void {
      void openNewNote();
    },
    openWordNote(id: string): void {
      void openWordNoteEditor(id, false);
    },
    refresh(): void {
      void refreshList();
    },
  };
}

export const vaultView: VaultViewController = createVaultView();
