/**
 * Editor de cuadernos por bloques: barra superior compacta (regresar, añadir
 * contenido, deshacer, rehacer, guardar), bloques independientes con menú y
 * arrastre para reordenar, barra inferior de herramientas con opciones
 * desplegables, autoguardado con estado visible y gestión de errores.
 */
import {
  BLOCK_DEFS,
  cloneBlocks,
  cloneNotebook,
  createBlock,
  duplicateBlock,
  notebookDisplayTitle,
  normalizeBlocks,
  sanitizeRichHtml,
  syncNotebookTitle,
} from "../../core/notebooks/blocks.ts";
import {
  getNotebook,
  getNotebookSaveState,
  saveNotebookNow,
  scheduleNotebookSave,
  subscribeNotebookSave,
} from "../../core/notebooks/store.ts";
import type {
  BibleRefBlock,
  ChecklistBlock,
  CommentaryBlock,
  ImageBlock,
  KnownBlockType,
  ListBlock,
  NotebookBlock,
  NotebookDoc,
  NotebookSaveState,
  QuoteBlock,
  RichTextBlock,
  StrongWordBlock,
  SubtitleBlock,
  TitleBlock,
} from "../../core/notebooks/types.ts";
import {
  fieldsFromBlock,
  fieldsToBlockFields,
  navigateToPassage,
  openCommentaryForBlock,
  openCommentaryForVerse,
  openDictionaryDialog,
  openInterlinearForBlock,
  openStrongCode,
  openStrongForBlock,
  openStrongForVerse,
  openVersePicker,
  openCrossrefsSheet,
  type BibleRefFields,
} from "./bible.ts";
import { copyBlockToClipboard, getBlockClipboard, hasBlockClipboard } from "./blockClipboard.ts";
import { OTHER_BLOCK_GROUPS, renderBlockHtml, renderReadOnlyBlockHtml } from "./blocksView.ts";
import { closeAllLayers, openMenu, showToast } from "./dialogs.ts";
import { autoGrow, escAttr } from "./dom.ts";
import { nbIcon } from "./icons.ts";
import {
  createLiveMarkdownEditor,
  markdownLinesToHtml,
  richHtmlToMarkdownLines,
  type LiveMarkdownEditor,
} from "./richMarkdown.ts";
import { openCommentaryPicker, openStrongPicker } from "./studyPickers.ts";

export interface NotebookEditorHost {
  onBack: () => void;
}

export interface NotebookEditorHandle {
  flush(): Promise<void>;
  leave(): Promise<void>;
  dispose(): Promise<void>;
}

interface Snapshot {
  title: string;
  description: string;
  folderId: string | null;
  blocks: NotebookBlock[];
}

function blockFields(block: NotebookBlock): Record<string, unknown> {
  return block as unknown as Record<string, unknown>;
}

function getBlockFieldString(block: NotebookBlock, field: string): string {
  const value = blockFields(block)[field];
  return typeof value === "string" ? value : "";
}

export async function mountNotebookEditor(
  container: HTMLElement,
  notebookId: string,
  host: NotebookEditorHost,
  opts: { focus?: boolean } = {}
): Promise<NotebookEditorHandle | null> {
  const source = getNotebook(notebookId);
  if (!source) return null;

  const doc: NotebookDoc = cloneNotebook(source);
  doc.blocks = normalizeBlocks(doc.blocks);

  let past: Snapshot[] = [];
  let future: Snapshot[] = [];
  let lastCoalesce: { key: string; at: number } | null = null;
  let activeBlockId: string | null = null;
  let disposed = false;
  let dirty = false;
  let pendingImageBlockId: string | null = null;
  let lastErrorShown = "";
  let saveState: NotebookSaveState = getNotebookSaveState();
  let readingMode = false;
  const richEditors = new Map<string, LiveMarkdownEditor>();

  const snapshot = (): Snapshot => ({
    title: doc.title,
    description: doc.description,
    folderId: doc.folderId,
    blocks: cloneBlocks(doc.blocks),
  });

  const restoreSnapshot = (snap: Snapshot) => {
    doc.title = snap.title;
    doc.description = snap.description;
    doc.folderId = snap.folderId;
    doc.blocks = cloneBlocks(snap.blocks);
  };

  container.innerHTML = `<div class="nb-editor" data-nb-editor="${escAttr(doc.id)}">
    <header class="nb-topbar nb-editor-topbar">
      <button type="button" class="nb-iconbtn" data-nb-action="editor-back" aria-label="Volver a la biblioteca" title="Volver">${nbIcon(
        "back",
        22
      )}</button>
      <div class="nb-editor-title-wrap">
        <span class="nb-editor-doc-title" id="nb-editor-doc-title"></span>
        <button type="button" class="nb-save-state" id="nb-save-state" data-state="saved" data-nb-action="save" title="Guardar ahora">Guardado</button>
      </div>
      <div class="nb-editor-actions">
        <button type="button" class="nb-iconbtn" data-nb-action="undo" aria-label="Deshacer" title="Deshacer" disabled>${nbIcon("undo", 21)}</button>
        <button type="button" class="nb-iconbtn" data-nb-action="redo" aria-label="Rehacer" title="Rehacer" disabled>${nbIcon("redo", 21)}</button>
        <button type="button" class="nb-iconbtn" data-nb-action="save" aria-label="Guardar" title="Guardar ahora">${nbIcon("save", 21)}</button>
        <button type="button" class="nb-read-toggle" data-nb-action="toggle-read" aria-label="Modo lectura" title="Modo lectura" aria-pressed="false">${nbIcon(
          "eye",
          17
        )}<span>Leer</span></button>
      </div>
    </header>
    <div class="nb-editor-scroll" id="nb-editor-scroll">
      <div class="nb-editor-canvas" id="nb-blocks"></div>
      <div class="nb-editor-endspace" aria-hidden="true"></div>
    </div>
    <div class="nb-toolbar-wrap">
      <nav class="nb-toolbar" aria-label="Insertar contenido">
        <button type="button" class="nb-tool-btn" data-nb-tool="text" aria-label="Texto" title="Texto">${nbIcon("text", 21)}</button>
        <button type="button" class="nb-tool-btn" data-nb-tool="heading" aria-label="Encabezados" title="Encabezados">${nbIcon("heading", 21)}</button>
        <button type="button" class="nb-tool-btn" data-nb-tool="verse" aria-label="Versículos bíblicos" title="Versículos bíblicos">${nbIcon(
          "bible",
          21
        )}</button>
        <button type="button" class="nb-tool-btn" data-nb-tool="quote" aria-label="Citas" title="Citas">${nbIcon("quote", 21)}</button>
        <button type="button" class="nb-tool-btn" data-nb-tool="image" aria-label="Imágenes" title="Imágenes">${nbIcon("image", 21)}</button>
        <button type="button" class="nb-tool-btn" data-nb-tool="list" aria-label="Listas" title="Listas">${nbIcon("list", 21)}</button>
        <button type="button" class="nb-tool-btn" data-nb-tool="separator" aria-label="Separadores" title="Separadores">${nbIcon(
          "separator",
          21
        )}</button>
        <button type="button" class="nb-tool-btn" data-nb-tool="paste" aria-label="Pegar bloque" title="Pegar bloque copiado" hidden>${nbIcon(
          "paste",
          21
        )}</button>
        <button type="button" class="nb-tool-btn" data-nb-tool="more" aria-label="Otros bloques" title="Otros bloques">${nbIcon("grid", 21)}</button>
      </nav>
    </div>
    <input type="file" id="nb-image-input" accept="image/*" hidden>
  </div>`;

  const root = container.querySelector<HTMLElement>(".nb-editor")!;
  const blocksEl = root.querySelector<HTMLElement>("#nb-blocks")!;
  const headingEl = root.querySelector<HTMLElement>("#nb-editor-doc-title")!;
  const saveEl = root.querySelector<HTMLElement>("#nb-save-state")!;
  const scrollEl = root.querySelector<HTMLElement>("#nb-editor-scroll")!;
  const fileInput = root.querySelector<HTMLInputElement>("#nb-image-input")!;
  const undoBtn = root.querySelector<HTMLButtonElement>('[data-nb-action="undo"]')!;
  const redoBtn = root.querySelector<HTMLButtonElement>('[data-nb-action="redo"]')!;

  /* ---------- Estado visual ---------- */

  const updateHeading = () => {
    syncNotebookTitle(doc);
    headingEl.textContent = notebookDisplayTitle(doc);
  };

  const updateHistoryUi = () => {
    undoBtn.disabled = past.length === 0;
    redoBtn.disabled = future.length === 0;
    undoBtn.classList.toggle("is-disabled", past.length === 0);
    redoBtn.classList.toggle("is-disabled", future.length === 0);
  };

  const updateSaveUi = () => {
    saveEl.dataset.state = saveState.state;
    if (saveState.state === "saving") {
      saveEl.textContent = "Guardando…";
      saveEl.title = "Guardando cambios";
    } else if (saveState.state === "error") {
      saveEl.textContent = "Error al guardar · Reintentar";
      saveEl.title = saveState.message || "No se pudo guardar";
    } else if (saveState.state === "saved") {
      saveEl.textContent = "Guardado";
      saveEl.title = "Guardado en este dispositivo";
    } else {
      saveEl.textContent = "Guardado";
    }
  };

  const unsubSave = subscribeNotebookSave((state) => {
    if (disposed) return;
    saveState = state;
    if (state.state === "saved") dirty = false;
    if (state.state === "error") {
      dirty = true;
      if (state.message && state.message !== lastErrorShown) {
        lastErrorShown = state.message;
        showToast(state.message, true);
      }
    }
    updateSaveUi();
  });

  /* ---------- Historial ---------- */

  const pushHistory = (coalesceKey?: string) => {
    const now = Date.now();
    future = [];
    if (coalesceKey && lastCoalesce && lastCoalesce.key === coalesceKey && now - lastCoalesce.at < 900) {
      lastCoalesce.at = now;
      updateHistoryUi();
      return;
    }
    past.push(snapshot());
    if (past.length > 120) past.shift();
    lastCoalesce = coalesceKey ? { key: coalesceKey, at: now } : null;
    updateHistoryUi();
  };

  const undo = () => {
    if (past.length === 0) return;
    future.push(snapshot());
    const prev = past.pop()!;
    restoreSnapshot(prev);
    lastCoalesce = null;
    activeBlockId = null;
    renderBlocks();
    updateHeading();
    scheduleSave();
    updateHistoryUi();
  };

  const redo = () => {
    if (future.length === 0) return;
    past.push(snapshot());
    const next = future.pop()!;
    restoreSnapshot(next);
    lastCoalesce = null;
    activeBlockId = null;
    renderBlocks();
    updateHeading();
    scheduleSave();
    updateHistoryUi();
  };

  /* ---------- Guardado ---------- */

  const scheduleSave = () => {
    dirty = true;
    saveState = { state: "saving" };
    updateSaveUi();
    scheduleNotebookSave(doc);
  };

  const flush = async (): Promise<void> => {
    if (!dirty) return;
    const res = await saveNotebookNow(doc);
    saveState = getNotebookSaveState();
    if (res.ok) dirty = false;
    updateSaveUi();
    if (!res.ok) {
      showToast(res.error || "No se pudo guardar el cuaderno. Se conserva una copia local.", true);
    }
  };

  const manualSave = async () => {
    dirty = true;
    saveState = { state: "saving" };
    updateSaveUi();
    const res = await saveNotebookNow(doc);
    saveState = getNotebookSaveState();
    if (res.ok) {
      dirty = false;
      showToast("Cuaderno guardado");
    } else {
      showToast(res.error || "No se pudo guardar el cuaderno.", true);
    }
    updateSaveUi();
  };

  /* ---------- Render de bloques ---------- */

  const findBlock = (id: string): NotebookBlock | undefined => doc.blocks.find((b) => b.id === id);
  const findBlockIndex = (id: string): number => doc.blocks.findIndex((b) => b.id === id);
  const blockEl = (id: string): HTMLElement | null => {
    const nodes = blocksEl.querySelectorAll<HTMLElement>(".nb-block");
    for (const node of nodes) if (node.dataset.blockId === id) return node;
    return null;
  };

  const setActiveBlockClass = () => {
    blocksEl.querySelectorAll<HTMLElement>(".nb-block").forEach((el) => {
      el.classList.toggle("is-active", el.dataset.blockId === activeBlockId);
    });
  };

  const destroyRichEditors = () => {
    for (const editor of richEditors.values()) {
      try {
        editor.sync();
      } catch {
        /* ignora */
      }
      editor.destroy();
    }
    richEditors.clear();
  };

  const syncRichEditors = () => {
    for (const editor of richEditors.values()) {
      try {
        editor.sync();
      } catch {
        /* ignora */
      }
    }
  };

  const initRichEditors = () => {
    blocksEl.querySelectorAll<HTMLElement>(".nb-richtext").forEach((el) => {
      const blockId = el.getAttribute("data-block-id") || "";
      const block = findBlock(blockId) as RichTextBlock | undefined;
      if (!block || block.type !== "richText") return;
      const value = richHtmlToMarkdownLines(block.html).join("\n");
      const editor = createLiveMarkdownEditor(el, {
        value,
        placeholder: "Escribe algo…",
        spellcheck: true,
        ariaLabel: "Texto",
        onBeforeChange: (structural) => pushHistory(structural ? undefined : `rich:${blockId}`),
        onChange: (md) => {
          const current = findBlock(blockId) as RichTextBlock | undefined;
          if (!current || current.type !== "richText") return;
          const html = sanitizeRichHtml(markdownLinesToHtml(md.split("\n")));
          if (current.html === html) return;
          current.html = html;
          scheduleSave();
        },
        onSelectionChange: () => {
          const wrapper = el.closest<HTMLElement>(".nb-block");
          if (wrapper) updateFormatState(wrapper);
        },
        onUndo: () => undo(),
        onRedo: () => redo(),
      });
      richEditors.set(blockId, editor);
    });
  };

  const updateReadToggleUi = () => {
    const btn = root.querySelector<HTMLButtonElement>('[data-nb-action="toggle-read"]');
    if (!btn) return;
    btn.setAttribute("aria-pressed", readingMode ? "true" : "false");
    const aria = readingMode ? "Volver a edición" : "Modo lectura";
    btn.setAttribute("aria-label", aria);
    btn.title = aria;
    btn.innerHTML = `${nbIcon(readingMode ? "edit" : "eye", 17)}<span>${readingMode ? "Editar" : "Leer"}</span>`;
  };

  const setReadingMode = (on: boolean) => {
    if (readingMode === on) return;
    const top = scrollEl.scrollTop;
    if (on) syncRichEditors();
    readingMode = on;
    root.classList.toggle("is-reading", readingMode);
    const toolbarWrap = root.querySelector<HTMLElement>(".nb-toolbar-wrap");
    if (toolbarWrap) toolbarWrap.hidden = readingMode;
    updateReadToggleUi();
    renderBlocks();
    scrollEl.scrollTop = top;
    requestAnimationFrame(() => {
      if (!disposed && readingMode === on) scrollEl.scrollTop = top;
    });
  };

  const renderBlocks = () => {
    destroyRichEditors();
    if (readingMode) {
      const html = doc.blocks
        .map((block) => renderReadOnlyBlockHtml(block))
        .filter(Boolean)
        .join("");
      blocksEl.innerHTML =
        html ||
        `<div class="nb-editor-empty nb-read-empty">
        <p class="nb-empty-title">Nada que leer todavía</p>
        <p class="nb-empty-text">Este cuaderno aún no tiene contenido. Vuelve a edición para añadir bloques.</p>
      </div>`;
      updateHistoryUi();
      return;
    }
    if (!doc.blocks.length) {
      blocksEl.innerHTML = `<div class="nb-editor-empty">
        <div class="nb-empty-ico">${nbIcon("addBlock", 26)}</div>
        <p class="nb-empty-title">Cuaderno vacío</p>
        <p class="nb-empty-text">Usa la barra inferior o el botón + de arriba para añadir tu primer bloque.</p>
      </div>`;
      updateHistoryUi();
      return;
    }
    blocksEl.innerHTML = doc.blocks.map((block) => renderBlockHtml(block)).join("");
    blocksEl.querySelectorAll<HTMLTextAreaElement>("textarea").forEach((ta) => autoGrow(ta));
    initRichEditors();
    setActiveBlockClass();
    updateHistoryUi();
  };

  const focusEditable = (el: HTMLElement | null) => {
    if (!el) return;
    if (el.classList.contains("nb-richtext")) {
      const blockId = el.getAttribute("data-block-id") || "";
      const editor = richEditors.get(blockId);
      if (editor) {
        editor.focus();
        return;
      }
    }
    try {
      el.focus({ preventScroll: false });
      if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
        const len = el.value.length;
        if (el instanceof HTMLTextAreaElement) el.setSelectionRange(len, len);
      } else if (el.isContentEditable) {
        const range = document.createRange();
        range.selectNodeContents(el);
        range.collapse(false);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
      }
    } catch {
      /* ignora */
    }
  };

  const focusBlock = (id: string, selector?: string) => {
    const el = blockEl(id);
    if (!el) return;
    el.scrollIntoView({ block: "nearest", behavior: "smooth" });
    const target = selector
      ? el.querySelector<HTMLElement>(selector)
      : el.querySelector<HTMLElement>("textarea, input:not([type='checkbox']), .nb-richtext, button");
    focusEditable(target);
  };

  /* ---------- Mutaciones de bloques ---------- */

  const insertBlock = (block: NotebookBlock, opts2: { afterId?: string | null; focus?: boolean } = {}) => {
    pushHistory();
    const anchor = opts2.afterId !== undefined ? opts2.afterId : activeBlockId;
    const idx = anchor ? findBlockIndex(anchor) : -1;
    if (idx >= 0) doc.blocks.splice(idx + 1, 0, block);
    else doc.blocks.push(block);
    activeBlockId = block.id;
    renderBlocks();
    scheduleSave();
    if (opts2.focus !== false) {
      window.setTimeout(() => focusBlock(block.id), 30);
    }
    return block;
  };

  const insertBlockType = (type: KnownBlockType, init?: Record<string, unknown>) => {
    if (type === "bibleRef") {
      void openVersePicker({
        initial: init as Partial<BibleRefFields> | undefined,
        title: "Insertar referencia bíblica",
        confirmLabel: "Insertar versículo",
        onConfirm: (fields) => {
          insertBlock(createBlock("bibleRef", fieldsToBlockFields(fields)));
        },
      });
      return;
    }
    if (type === "image") {
      const block = createBlock("image");
      insertBlock(block, { focus: false });
      pendingImageBlockId = block.id;
      window.setTimeout(() => fileInput.click(), 30);
      return;
    }
    if (type === "commentary") {
      void openCommentaryPicker({
        initial: init as Partial<CommentaryBlock>,
        onConfirm: (fields) => {
          insertBlock(createBlock("commentary", fields as unknown as Record<string, unknown>));
        },
      });
      return;
    }
    if (type === "strongWord") {
      void openStrongPicker({
        initial: init as Partial<StrongWordBlock>,
        onConfirm: (fields) => {
          insertBlock(createBlock("strongWord", fields as unknown as Record<string, unknown>));
        },
      });
      return;
    }
    insertBlock(createBlock(type, init));
  };

  const moveBlock = (from: number, to: number) => {
    if (from < 0 || to < 0 || from >= doc.blocks.length || to >= doc.blocks.length || from === to) return;
    pushHistory();
    const [moved] = doc.blocks.splice(from, 1);
    doc.blocks.splice(to, 0, moved);
    activeBlockId = moved.id;
    renderBlocks();
    scheduleSave();
    window.setTimeout(() => blockEl(moved.id)?.scrollIntoView({ block: "nearest" }), 20);
  };

  const reorderBlock = (dragId: string, targetId: string, pos: "before" | "after") => {
    const from = findBlockIndex(dragId);
    if (from < 0) return;
    pushHistory();
    const [moved] = doc.blocks.splice(from, 1);
    let targetIdx = doc.blocks.findIndex((b) => b.id === targetId);
    if (targetIdx < 0) {
      doc.blocks.splice(from, 0, moved);
      return;
    }
    if (pos === "after") targetIdx += 1;
    doc.blocks.splice(targetIdx, 0, moved);
    activeBlockId = moved.id;
    renderBlocks();
    scheduleSave();
  };

  const duplicateBlockAt = (id: string) => {
    const idx = findBlockIndex(id);
    if (idx < 0) return;
    const copy = duplicateBlock(doc.blocks[idx]);
    pushHistory();
    doc.blocks.splice(idx + 1, 0, copy);
    activeBlockId = copy.id;
    renderBlocks();
    scheduleSave();
    window.setTimeout(() => focusBlock(copy.id), 30);
  };

  const deleteBlockAt = (id: string) => {
    const idx = findBlockIndex(id);
    if (idx < 0) return;
    pushHistory();
    doc.blocks.splice(idx, 1);
    const neighbor = doc.blocks[idx] || doc.blocks[idx - 1] || null;
    activeBlockId = neighbor ? neighbor.id : null;
    renderBlocks();
    updateHeading();
    scheduleSave();
  };

  /* ---------- Portapapeles de bloques ---------- */

  const updatePasteUi = () => {
    const btn = root.querySelector<HTMLButtonElement>('[data-nb-tool="paste"]');
    if (btn) btn.hidden = !hasBlockClipboard();
  };

  const copyBlock = (block: NotebookBlock) => {
    copyBlockToClipboard(block);
    updatePasteUi();
    showToast("Bloque copiado");
  };

  const pasteBlockAfter = (afterId?: string | null) => {
    const clip = getBlockClipboard();
    if (!clip) {
      showToast("No hay ningún bloque copiado.", true);
      return;
    }
    const copy = duplicateBlock(clip);
    insertBlock(copy, { afterId: afterId !== undefined ? afterId : activeBlockId, focus: true });
    updatePasteUi();
    showToast("Bloque pegado");
  };

  const updateCommentaryBlock = (block: CommentaryBlock, fields: Partial<CommentaryBlock>) => {
    const target = findBlock(block.id) as CommentaryBlock | undefined;
    if (!target || target.type !== "commentary") return;
    pushHistory();
    Object.assign(target, fields);
    renderBlocks();
    scheduleSave();
    showToast("Comentario actualizado");
  };

  const updateStrongBlock = (block: StrongWordBlock, fields: Partial<StrongWordBlock>) => {
    const target = findBlock(block.id) as StrongWordBlock | undefined;
    if (!target || target.type !== "strongWord") return;
    pushHistory();
    Object.assign(target, fields);
    renderBlocks();
    scheduleSave();
    showToast("Ficha Strong actualizada");
  };

  const editCommentary = (block: CommentaryBlock) => {
    void openCommentaryPicker({
      initial: {
        bookFile: block.bookFile,
        bookName: block.bookName,
        chapter: block.chapter,
        verse: block.verse,
        label: block.label,
        era: block.era,
        eraName: block.eraName,
        author: block.author,
        work: block.work,
        ref: block.ref,
        key: block.key,
        html: block.html,
      },
      title: "Cambiar comentario bíblico",
      confirmLabel: "Aplicar cambios",
      onConfirm: (fields) => updateCommentaryBlock(block, fields),
    });
  };

  const editStrongWord = (block: StrongWordBlock) => {
    void openStrongPicker({
      initial: {
        strongs: block.strongs,
        lemma: block.lemma,
        translit: block.translit,
        gloss: block.gloss,
        definition: block.definition,
        morph: block.morph,
        pos: block.pos,
        phonetic: block.phonetic,
        origin: block.origin,
        usage: block.usage,
        lang: block.lang,
        source: block.source,
        word: block.word,
        translitWord: block.translitWord,
        bookFile: block.bookFile,
        bookName: block.bookName,
        chapter: block.chapter,
        verse: block.verse,
        versionId: block.versionId,
        refLabel: block.refLabel,
      },
      title: "Cambiar ficha Strong",
      confirmLabel: "Aplicar cambios",
      onConfirm: (fields) => updateStrongBlock(block, fields),
    });
  };

  /* ---------- Imágenes locales ---------- */

  const compressImage = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("No se pudo leer la imagen."));
      reader.onload = () => {
        const dataUrl = String(reader.result || "");
        if (!dataUrl) {
          reject(new Error("La imagen está vacía."));
          return;
        }
        if (file.type === "image/svg+xml" || file.type === "image/gif") {
          resolve(dataUrl);
          return;
        }
        const img = new Image();
        img.onerror = () => reject(new Error("El archivo no es una imagen válida."));
        img.onload = () => {
          try {
            const maxSide = 1400;
            const scale = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
            const w = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
            const h = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
            const canvas = document.createElement("canvas");
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext("2d");
            if (!ctx) {
              resolve(dataUrl);
              return;
            }
            ctx.drawImage(img, 0, 0, w, h);
            const out = canvas.toDataURL("image/jpeg", 0.82);
            resolve(out.length < dataUrl.length ? out : dataUrl);
          } catch {
            resolve(dataUrl);
          }
        };
        img.src = dataUrl;
      };
      reader.readAsDataURL(file);
    });

  const applyImageFile = async (file: File, blockId: string) => {
    const block = findBlock(blockId);
    if (!block || block.type !== "image") return;
    if (!file.type.startsWith("image/")) {
      showToast("El archivo seleccionado no es una imagen.", true);
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      showToast("La imagen es demasiado grande (máximo 12 MB).", true);
      return;
    }
    try {
      const dataUrl = await compressImage(file);
      const current = findBlock(blockId) as ImageBlock | undefined;
      if (!current || current.type !== "image") return;
      pushHistory();
      current.src = dataUrl;
      current.alt = current.alt || file.name.replace(/\.[^.]+$/, "");
      renderBlocks();
      scheduleSave();
      window.setTimeout(() => focusBlock(blockId), 30);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "No se pudo añadir la imagen.", true);
    }
  };

  /* ---------- Menús de inserción y de bloque ---------- */

  const openOtherBlocksMenu = (trigger: HTMLElement) => {
    const items = [] as {
      label: string;
      icon: string;
      hint: string;
      section?: string;
      action: () => void;
    }[];
    for (const group of OTHER_BLOCK_GROUPS) {
      group.types.forEach((type, index) => {
        const def = BLOCK_DEFS[type];
        items.push({
          label: def.label,
          icon: def.icon,
          hint: def.hint,
          section: index === 0 ? group.title : undefined,
          action: () => insertBlockType(type),
        });
      });
    }
    openMenu({ trigger, items, placement: "top", align: "center" });
  };

  const openBlockMenu = (block: NotebookBlock, trigger: HTMLElement) => {
    const idx = findBlockIndex(block.id);
    const items = [
      { label: "Subir", icon: "chevronUp", disabled: idx <= 0, action: () => moveBlock(idx, idx - 1) },
      {
        label: "Bajar",
        icon: "chevronDown",
        disabled: idx < 0 || idx >= doc.blocks.length - 1,
        action: () => moveBlock(idx, idx + 1),
      },
      { label: "Duplicar", icon: "copy", action: () => duplicateBlockAt(block.id) },
      { label: "Copiar bloque", icon: "copy", action: () => copyBlock(block) },
    ] as {
      label: string;
      icon: string;
      hint?: string;
      danger?: boolean;
      disabled?: boolean;
      section?: string;
      action: () => void;
    }[];
    if (hasBlockClipboard()) {
      items.push({ label: "Pegar bloque debajo", icon: "paste", action: () => pasteBlockAfter(block.id) });
    }
    if (block.type === "list") {
      const list = block as ListBlock;
      items.push({
        label: list.ordered ? "Cambiar a lista con viñetas" : "Cambiar a lista numerada",
        icon: "list",
        action: () => {
          pushHistory();
          list.ordered = !list.ordered;
          renderBlocks();
          scheduleSave();
        },
      });
    }
    if (block.type === "image") {
      const image = block as ImageBlock;
      items.push({
        label: image.src ? "Cambiar imagen" : "Elegir imagen",
        icon: "image",
        action: () => {
          pendingImageBlockId = block.id;
          fileInput.click();
        },
      });
      if (image.src) {
        items.push({
          label: "Quitar imagen",
          icon: "close",
          action: () => {
            pushHistory();
            image.src = "";
            renderBlocks();
            scheduleSave();
          },
        });
      }
    }
    if (block.type === "bibleRef") {
      const ref = block as BibleRefBlock;
      items.push({
        label: "Editar referencia",
        icon: "edit",
        action: () => openVerseEdit(ref),
      });
      items.push({
        label: "Interlineal",
        icon: "bible",
        action: () => openInterlinearForBlock(ref),
      });
      items.push({
        label: "Insertar comentario",
        icon: "commentary",
        action: () =>
          void openCommentaryPicker({
            initial: {
              bookFile: ref.bookFile,
              bookName: ref.bookName,
              chapter: ref.chapter,
              verse: ref.verseStart || 1,
            },
            onConfirm: (fields) =>
              insertBlock(createBlock("commentary", fields as unknown as Record<string, unknown>), { afterId: ref.id }),
          }),
      });
      items.push({
        label: "Insertar ficha Strong",
        icon: "strong",
        action: () =>
          void openStrongPicker({
            initial: {
              bookFile: ref.bookFile,
              bookName: ref.bookName,
              chapter: ref.chapter,
              verse: ref.verseStart || 1,
              versionId: ref.versionId,
            },
            onConfirm: (fields) =>
              insertBlock(createBlock("strongWord", fields as unknown as Record<string, unknown>), { afterId: ref.id }),
          }),
      });
    }
    if (block.type === "commentary") {
      const c = block as CommentaryBlock;
      items.push({
        label: "Editar comentario",
        icon: "edit",
        action: () => editCommentary(c),
      });
      items.push({
        label: "Ver todos los comentarios",
        icon: "commentary",
        action: () => openCommentaryForVerse(c.bookFile, c.chapter, c.verse, c.label),
      });
    }
    if (block.type === "strongWord") {
      const sw = block as StrongWordBlock;
      items.push({
        label: "Editar ficha Strong",
        icon: "edit",
        action: () => editStrongWord(sw),
      });
      items.push({
        label: "Ver en léxico",
        icon: "strong",
        action: () => openStrongCode(sw.strongs, sw.refLabel),
      });
    }
    items.push({ label: "Eliminar bloque", icon: "trash", danger: true, action: () => deleteBlockAt(block.id) });
    openMenu({ trigger, items, align: "right" });
  };

  const openVerseEdit = (block: BibleRefBlock) => {
    void openVersePicker({
      initial: fieldsFromBlock(block),
      title: "Editar referencia bíblica",
      confirmLabel: "Aplicar cambios",
      onConfirm: (fields) => {
        const current = findBlock(block.id) as BibleRefBlock | undefined;
        if (!current) return;
        pushHistory();
        current.bookFile = fields.bookFile;
        current.bookName = fields.bookName;
        current.chapter = fields.chapter;
        current.verseStart = fields.verseStart;
        current.verseEnd = fields.verseEnd;
        current.versionId = fields.versionId;
        current.text = fields.text;
        current.label = fields.label;
        renderBlocks();
        scheduleSave();
        showToast("Referencia actualizada");
      },
    });
  };

  /* ---------- Herramientas de la barra inferior ---------- */

  const handleTool = (tool: string, btn: HTMLElement) => {
    if (tool === "text") {
      insertBlockType("richText");
    } else if (tool === "paste") {
      pasteBlockAfter(activeBlockId);
    } else if (tool === "heading") {
      openMenu({
        trigger: btn,
        placement: "top",
        align: "center",
        className: "nb-menu-toolbar",
        items: [
          { label: "Título", icon: "title", hint: "Encabezado principal", action: () => insertBlockType("title") },
          { label: "Subtítulo", icon: "subtitle", hint: "Encabezado secundario", action: () => insertBlockType("subtitle") },
        ],
      });
    } else if (tool === "verse") {
      insertBlockType("bibleRef");
    } else if (tool === "quote") {
      insertBlockType("quote");
    } else if (tool === "image") {
      insertBlockType("image");
    } else if (tool === "list") {
      openMenu({
        trigger: btn,
        placement: "top",
        align: "center",
        className: "nb-menu-toolbar",
        items: [
          {
            label: "Lista con viñetas",
            icon: "list",
            hint: "Elementos sin orden",
            action: () => insertBlockType("list", { ordered: false }),
          },
          {
            label: "Lista numerada",
            icon: "list",
            hint: "Elementos ordenados",
            action: () => insertBlockType("list", { ordered: true }),
          },
          {
            label: "Checklist",
            icon: "checklist",
            hint: "Tareas que puedes marcar",
            action: () => insertBlockType("checklist"),
          },
        ],
      });
    } else if (tool === "separator") {
      insertBlockType("separator");
    } else if (tool === "more") {
      openOtherBlocksMenu(btn);
    }
  };

  /* ---------- Formato de texto enriquecido ---------- */

  const applyFormat = (cmd: string, blockEl2: HTMLElement) => {
    const blockId = blockEl2.dataset.blockId || "";
    const editor = richEditors.get(blockId);
    if (!editor) return;
    editor.applyCommand(cmd);
    updateFormatState(blockEl2);
  };

  const updateFormatState = (blockEl2: HTMLElement) => {
    const blockId = blockEl2.dataset.blockId || "";
    const editor = richEditors.get(blockId);
    const state = editor ? editor.getFormatState() : {};
    blockEl2.querySelectorAll<HTMLElement>("[data-nb-format]").forEach((btn) => {
      const cmd = btn.getAttribute("data-nb-format") || "";
      const active = cmd !== "removeFormat" && Boolean(state[cmd]);
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    });
  };

  /* ---------- Eventos ---------- */

  root.addEventListener("mousedown", (e) => {
    const target = e.target as Element;
    if (target.closest("[data-nb-format]")) e.preventDefault();
  });

  root.addEventListener("click", (e) => {
    const target = e.target as Element;
    const actionEl = target.closest<HTMLElement>("[data-nb-action]");
    if (actionEl) {
      const action = actionEl.getAttribute("data-nb-action");
      if (action === "editor-back") {
        void leave();
      } else if (action === "undo") {
        undo();
      } else if (action === "redo") {
        redo();
      } else if (action === "save") {
        void manualSave();
      } else if (action === "toggle-read") {
        setReadingMode(!readingMode);
      }
      return;
    }
    const toolBtn = target.closest<HTMLElement>("[data-nb-tool]");
    if (toolBtn) {
      handleTool(toolBtn.getAttribute("data-nb-tool") || "", toolBtn);
      return;
    }
    const formatBtn = target.closest<HTMLElement>("[data-nb-format]");
    if (formatBtn) {
      const wrapper = formatBtn.closest<HTMLElement>(".nb-block");
      if (wrapper) applyFormat(formatBtn.getAttribute("data-nb-format") || "", wrapper);
      return;
    }
    const blockMenuBtn = target.closest<HTMLElement>("[data-nb-block-menu]");
    if (blockMenuBtn) {
      const id = blockMenuBtn.getAttribute("data-nb-block-menu") || "";
      const block = findBlock(id);
      if (block) openBlockMenu(block, blockMenuBtn);
      return;
    }
    const verseEditBtn = target.closest<HTMLElement>("[data-nb-verse-edit]");
    if (verseEditBtn) {
      const block = findBlock(verseEditBtn.getAttribute("data-nb-verse-edit") || "");
      if (block && block.type === "bibleRef") openVerseEdit(block as BibleRefBlock);
      return;
    }
    const commentaryEdit = target.closest<HTMLElement>("[data-nb-commentary-edit]");
    if (commentaryEdit) {
      const block = findBlock(commentaryEdit.getAttribute("data-nb-commentary-edit") || "");
      if (block && block.type === "commentary") editCommentary(block as CommentaryBlock);
      return;
    }
    const strongEdit = target.closest<HTMLElement>("[data-nb-strong-edit]");
    if (strongEdit) {
      const block = findBlock(strongEdit.getAttribute("data-nb-strong-edit") || "");
      if (block && block.type === "strongWord") editStrongWord(block as StrongWordBlock);
      return;
    }
    const verseAction = target.closest<HTMLElement>("[data-nb-verse-action]");
    if (verseAction) {
      const block = findBlock(verseAction.getAttribute("data-block-id") || "");
      if (!block) return;
      const action = verseAction.getAttribute("data-nb-verse-action") || "";
      if (block.type === "bibleRef") {
        const verse = block as BibleRefBlock;
        if (action === "open") {
          void (async () => {
            await flush();
            await navigateToPassage(verse.bookFile, verse.chapter, verse.verseStart, verse.versionId);
          })();
        } else if (action === "xrefs") {
          void openCrossrefsSheet(verse, {
            beforeOpenPassage: flush,
            onInsert: (fields, afterBlockId) => {
              insertBlock(createBlock("bibleRef", fieldsToBlockFields(fields)), { afterId: afterBlockId, focus: true });
            },
          });
        } else if (action === "dictionary") {
          openDictionaryDialog(verse, flush);
        } else if (action === "strong") {
          openStrongForBlock(verse);
        } else if (action === "commentary") {
          openCommentaryForBlock(verse);
        }
      } else if (block.type === "commentary") {
        const c = block as CommentaryBlock;
        if (action === "open") {
          void (async () => {
            await flush();
            await navigateToPassage(c.bookFile, c.chapter, c.verse, "RV1909");
          })();
        } else if (action === "commentary") {
          openCommentaryForVerse(c.bookFile, c.chapter, c.verse, c.label);
        } else if (action === "strong") {
          openStrongForVerse(c.bookFile, c.chapter, c.verse, c.label);
        }
      } else if (block.type === "strongWord") {
        const sw = block as StrongWordBlock;
        if (action === "open") {
          void (async () => {
            await flush();
            await navigateToPassage(sw.bookFile, sw.chapter, sw.verse, sw.versionId || "RV1909");
          })();
        } else if (action === "strong") {
          openStrongCode(sw.strongs, sw.refLabel);
        } else if (action === "commentary") {
          openCommentaryForVerse(sw.bookFile, sw.chapter, sw.verse, sw.refLabel);
        }
      }
      return;
    }
    const listAdd = target.closest<HTMLElement>("[data-nb-list-add]");
    if (listAdd) {
      const block = findBlock(listAdd.getAttribute("data-nb-list-add") || "") as ListBlock | undefined;
      if (!block || block.type !== "list") return;
      pushHistory();
      block.items.push("");
      renderBlocks();
      scheduleSave();
      window.setTimeout(() => {
        const inputs = blockEl(block.id)?.querySelectorAll<HTMLInputElement>("[data-nb-list-item]");
        if (inputs?.length) focusEditable(inputs[inputs.length - 1]);
      }, 20);
      return;
    }
    const listDel = target.closest<HTMLElement>("[data-nb-list-del]");
    if (listDel) {
      const block = findBlock(listDel.getAttribute("data-block-id") || "") as ListBlock | undefined;
      if (!block || block.type !== "list") return;
      const index = parseInt(listDel.getAttribute("data-nb-list-del") || "-1", 10);
      if (index < 0 || index >= block.items.length) return;
      pushHistory();
      if (block.items.length > 1) block.items.splice(index, 1);
      else block.items[0] = "";
      renderBlocks();
      scheduleSave();
      window.setTimeout(() => {
        const inputs = blockEl(block.id)?.querySelectorAll<HTMLInputElement>("[data-nb-list-item]");
        if (inputs?.length) focusEditable(inputs[Math.min(index, inputs.length - 1)]);
      }, 20);
      return;
    }
    const checkAdd = target.closest<HTMLElement>("[data-nb-check-add]");
    if (checkAdd) {
      const block = findBlock(checkAdd.getAttribute("data-nb-check-add") || "") as ChecklistBlock | undefined;
      if (!block || block.type !== "checklist") return;
      pushHistory();
      block.items.push({ id: `chk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`, text: "", checked: false });
      renderBlocks();
      scheduleSave();
      window.setTimeout(() => {
        const inputs = blockEl(block.id)?.querySelectorAll<HTMLInputElement>("[data-nb-check-item]");
        if (inputs?.length) focusEditable(inputs[inputs.length - 1]);
      }, 20);
      return;
    }
    const checkDel = target.closest<HTMLElement>("[data-nb-check-del]");
    if (checkDel) {
      const block = findBlock(checkDel.getAttribute("data-block-id") || "") as ChecklistBlock | undefined;
      if (!block || block.type !== "checklist") return;
      const index = parseInt(checkDel.getAttribute("data-nb-check-del") || "-1", 10);
      if (index < 0 || index >= block.items.length) return;
      pushHistory();
      if (block.items.length > 1) block.items.splice(index, 1);
      else block.items[0] = { ...block.items[0], text: "", checked: false };
      renderBlocks();
      scheduleSave();
      window.setTimeout(() => {
        const inputs = blockEl(block.id)?.querySelectorAll<HTMLInputElement>("[data-nb-check-item]");
        if (inputs?.length) focusEditable(inputs[Math.min(index, inputs.length - 1)]);
      }, 20);
      return;
    }
    const imagePick = target.closest<HTMLElement>("[data-nb-image-pick]");
    if (imagePick) {
      pendingImageBlockId = imagePick.getAttribute("data-nb-image-pick") || null;
      if (pendingImageBlockId) fileInput.click();
      return;
    }
    const imageRemove = target.closest<HTMLElement>("[data-nb-image-remove]");
    if (imageRemove) {
      const block = findBlock(imageRemove.getAttribute("data-nb-image-remove") || "") as ImageBlock | undefined;
      if (!block || block.type !== "image") return;
      pushHistory();
      block.src = "";
      renderBlocks();
      scheduleSave();
    }
  });

  root.addEventListener("input", (e) => {
    const target = e.target as HTMLElement;
    if (target.closest?.(".nb-richtext")) return;
    if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
      const field = target.getAttribute("data-nb-field");
      const blockId = target.getAttribute("data-block-id");
      if (field && blockId) {
        const block = findBlock(blockId);
        if (!block) return;
        pushHistory(`field:${blockId}:${field}`);
        blockFields(block)[field] = target.value;
        if (block.type === "title") {
          doc.title = target.value.trim();
          headingEl.textContent = notebookDisplayTitle(doc);
        }
        if (target instanceof HTMLTextAreaElement) autoGrow(target);
        scheduleSave();
        return;
      }
      const listIndex = target.getAttribute("data-nb-list-item");
      if (listIndex !== null) {
        const block = findBlock(target.getAttribute("data-block-id") || "") as ListBlock | undefined;
        if (!block || block.type !== "list") return;
        const idx = parseInt(listIndex, 10);
        if (idx < 0 || idx >= block.items.length) return;
        pushHistory(`list:${block.id}:${idx}`);
        block.items[idx] = target.value;
        scheduleSave();
        return;
      }
      const checkIndex = target.getAttribute("data-nb-check-item");
      if (checkIndex !== null) {
        const block = findBlock(target.getAttribute("data-block-id") || "") as ChecklistBlock | undefined;
        if (!block || block.type !== "checklist") return;
        const idx = parseInt(checkIndex, 10);
        if (idx < 0 || idx >= block.items.length) return;
        pushHistory(`check:${block.id}:${idx}`);
        block.items[idx].text = target.value;
        scheduleSave();
        return;
      }
    }
  });

  root.addEventListener("change", (e) => {
    const target = e.target as HTMLElement;
    if (target.id === "nb-image-input") {
      const input = target as HTMLInputElement;
      const file = input.files?.[0];
      const blockId = pendingImageBlockId;
      input.value = "";
      pendingImageBlockId = null;
      if (file && blockId) void applyImageFile(file, blockId);
      return;
    }
    if (target instanceof HTMLInputElement && target.hasAttribute("data-nb-check")) {
      const block = findBlock(target.getAttribute("data-block-id") || "") as ChecklistBlock | undefined;
      if (!block || block.type !== "checklist") return;
      const idx = parseInt(target.getAttribute("data-nb-check") || "-1", 10);
      if (idx < 0 || idx >= block.items.length) return;
      pushHistory(`checktoggle:${block.id}:${idx}`);
      block.items[idx].checked = target.checked;
      const row = target.closest<HTMLElement>(".nb-check-row");
      row?.classList.toggle("is-checked", target.checked);
      scheduleSave();
    }
  });

  root.addEventListener("focusin", (e) => {
    const target = e.target as HTMLElement;
    const block = target.closest<HTMLElement>(".nb-block");
    if (!block) return;
    const id = block.dataset.blockId || "";
    if (id && id !== activeBlockId) {
      activeBlockId = id;
      setActiveBlockClass();
    }
    if (target.classList?.contains("nb-richtext")) {
      const bar = block.querySelector<HTMLElement>("[data-nb-format-bar]");
      if (bar) bar.hidden = false;
      updateFormatState(block);
    }
    if (target instanceof HTMLTextAreaElement) autoGrow(target);
  });

  root.addEventListener("focusout", (e) => {
    const target = e.target as HTMLElement;
    if (target.classList?.contains("nb-richtext")) {
      const block = target.closest<HTMLElement>(".nb-block");
      window.setTimeout(() => {
        if (block && !block.contains(document.activeElement)) {
          const bar = block.querySelector<HTMLElement>("[data-nb-format-bar]");
          if (bar) bar.hidden = true;
        }
      }, 0);
    }
  });

  root.addEventListener("keydown", (e) => {
    const target = e.target as HTMLElement;
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === "Escape" && readingMode) {
      e.preventDefault();
      setReadingMode(false);
      return;
    }
    if (mod && e.key.toLowerCase() === "s") {
      e.preventDefault();
      void manualSave();
      return;
    }
    const editable = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target.isContentEditable;
    if (mod && e.key.toLowerCase() === "z") {
      if (!editable) {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      }
      return;
    }
    if (mod && e.key.toLowerCase() === "y") {
      if (!editable) {
        e.preventDefault();
        redo();
      }
      return;
    }
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
      const field = target.getAttribute("data-nb-field");
      const blockId = target.getAttribute("data-block-id") || "";
      const block = findBlock(blockId);
      if (field === "text" && (block?.type === "title" || block?.type === "subtitle") && e.key === "Enter") {
        e.preventDefault();
        const idx = findBlockIndex(blockId);
        const next = doc.blocks[idx + 1];
        if (next) focusBlock(next.id);
        else insertBlockType("richText");
        return;
      }
      const listIndexRaw = target.getAttribute("data-nb-list-item");
      if (listIndexRaw !== null && block?.type === "list") {
        const list = block as ListBlock;
        const idx = parseInt(listIndexRaw, 10);
        if (e.key === "Enter") {
          e.preventDefault();
          pushHistory();
          list.items.splice(idx + 1, 0, "");
          renderBlocks();
          scheduleSave();
          window.setTimeout(() => {
            const inputs = blockEl(block.id)?.querySelectorAll<HTMLInputElement>("[data-nb-list-item]");
            if (inputs?.[idx + 1]) focusEditable(inputs[idx + 1]);
          }, 20);
          return;
        }
        if (e.key === "Backspace" && target.value === "" && list.items.length > 1) {
          e.preventDefault();
          pushHistory();
          list.items.splice(idx, 1);
          renderBlocks();
          scheduleSave();
          window.setTimeout(() => {
            const inputs = blockEl(block.id)?.querySelectorAll<HTMLInputElement>("[data-nb-list-item]");
            if (inputs?.length) focusEditable(inputs[Math.max(0, idx - 1)]);
          }, 20);
          return;
        }
      }
      const checkIndexRaw = target.getAttribute("data-nb-check-item");
      if (checkIndexRaw !== null && block?.type === "checklist") {
        const list = block as ChecklistBlock;
        const idx = parseInt(checkIndexRaw, 10);
        if (e.key === "Enter") {
          e.preventDefault();
          pushHistory();
          list.items.splice(idx + 1, 0, {
            id: `chk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
            text: "",
            checked: false,
          });
          renderBlocks();
          scheduleSave();
          window.setTimeout(() => {
            const inputs = blockEl(block.id)?.querySelectorAll<HTMLInputElement>("[data-nb-check-item]");
            if (inputs?.[idx + 1]) focusEditable(inputs[idx + 1]);
          }, 20);
          return;
        }
        if (e.key === "Backspace" && target.value === "" && list.items.length > 1) {
          e.preventDefault();
          pushHistory();
          list.items.splice(idx, 1);
          renderBlocks();
          scheduleSave();
          window.setTimeout(() => {
            const inputs = blockEl(block.id)?.querySelectorAll<HTMLInputElement>("[data-nb-check-item]");
            if (inputs?.length) focusEditable(inputs[Math.max(0, idx - 1)]);
          }, 20);
          return;
        }
      }
    }
  });

  /* ---------- Reordenar con puntero (ratón y táctil) ---------- */

  const clearDropMarks = () => {
    blocksEl.querySelectorAll(".nb-drop-before,.nb-drop-after").forEach((el) => el.classList.remove("nb-drop-before", "nb-drop-after"));
  };

  const beginDrag = (e: PointerEvent, dragId: string) => {
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    const startY = e.clientY;
    let moved = false;
    let target: { id: string; pos: "before" | "after" } | null = null;
    const sourceEl = blockEl(dragId);

    const findTarget = (y: number): { id: string; pos: "before" | "after" } | null => {
      const els = [...blocksEl.querySelectorAll<HTMLElement>(".nb-block")].filter((el) => el.dataset.blockId !== dragId);
      for (const el of els) {
        const rect = el.getBoundingClientRect();
        if (y >= rect.top && y <= rect.bottom) {
          return { id: el.dataset.blockId || "", pos: y < rect.top + rect.height / 2 ? "before" : "after" };
        }
      }
      let best: { id: string; pos: "before" | "after" } | null = null;
      let bestDist = Infinity;
      for (const el of els) {
        const rect = el.getBoundingClientRect();
        const dist = y < rect.top ? rect.top - y : y > rect.bottom ? y - rect.bottom : 0;
        if (dist < bestDist) {
          bestDist = dist;
          best = { id: el.dataset.blockId || "", pos: y < rect.top ? "before" : "after" };
        }
      }
      return best;
    };

    const onMove = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientY - startY) < 6) return;
      moved = true;
      sourceEl?.classList.add("is-dragging");
      clearDropMarks();
      target = findTarget(ev.clientY);
      if (target) {
        const el = blockEl(target.id);
        el?.classList.add(target.pos === "before" ? "nb-drop-before" : "nb-drop-after");
      }
      const rect = scrollEl.getBoundingClientRect();
      if (ev.clientY < rect.top + 56) scrollEl.scrollTop -= 12;
      else if (ev.clientY > rect.bottom - 84) scrollEl.scrollTop += 12;
    };

    const cleanup = () => {
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerup", onUp);
      document.removeEventListener("pointercancel", onCancel);
      sourceEl?.classList.remove("is-dragging");
      clearDropMarks();
    };
    const onUp = () => {
      const finalTarget = target;
      cleanup();
      if (moved && finalTarget && finalTarget.id && finalTarget.id !== dragId) {
        reorderBlock(dragId, finalTarget.id, finalTarget.pos);
      }
    };
    const onCancel = () => cleanup();

    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerup", onUp);
    document.addEventListener("pointercancel", onCancel);
  };

  root.addEventListener("pointerdown", (e) => {
    const target = e.target as Element;
    const handle = target.closest<HTMLElement>("[data-nb-block-drag]");
    if (!handle) return;
    const id = handle.getAttribute("data-nb-block-drag");
    if (id) beginDrag(e, id);
  });

  /* ---------- Cierre ---------- */

  const dispose = async (): Promise<void> => {
    if (disposed) return;
    syncRichEditors();
    await flush();
    disposed = true;
    destroyRichEditors();
    unsubSave();
  };

  const leave = async (): Promise<void> => {
    if (disposed) return;
    closeAllLayers();
    await dispose();
    host.onBack();
  };

  /* ---------- Arranque ---------- */

  updateHeading();
  renderBlocks();
  updateSaveUi();
  updateHistoryUi();
  updatePasteUi();

  if (opts.focus) {
    const first = doc.blocks.find((b) => b.type === "title") || doc.blocks[0];
    if (first) {
      activeBlockId = first.id;
      setActiveBlockClass();
      window.setTimeout(() => focusBlock(first.id), 40);
    }
  }

  return { flush, leave, dispose };
}
