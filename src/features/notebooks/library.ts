/**
 * Biblioteca de Notebooks: cuadernos (tarjetas de libreta), carpetas
 * (tarjetas apiladas) y notas individuales (tarjetas compactas), con búsqueda
 * por títulos y contenido, filtros, botón flotante «+» (Nota / Cuaderno /
 * Carpeta) y menú contextual para renombrar, duplicar, mover y eliminar.
 */
import { emit } from "../../app/bus.ts";
import {
  deleteNotebook,
  duplicateFolder,
  duplicateNotebook,
  ensureNotebooksLoaded,
  getFolder,
  listFolders,
  listNotebooks,
  moveNotebook,
  renameFolder,
  renameNotebook,
  searchFolders,
  searchNotebooks,
  updateNotebookMeta,
  createFolder,
  deleteFolder,
} from "../../core/notebooks/store.ts";
import {
  notebookDisplayTitle,
  notebookExcerpt,
} from "../../core/notebooks/blocks.ts";
import type { LibraryFilter, NotebookDoc, NotebookFolder } from "../../core/notebooks/types.ts";
import {
  deleteVaultNote,
  displayTitle,
  duplicateVaultNote,
  ensureVaultLoaded,
  listVaultNotes,
  saveVaultNoteNow,
  searchVaultNotes,
  setVaultNoteFolder,
  type VaultNote,
} from "../../core/vault/store.ts";
import {
  deleteWordNote,
  ensureWordNotesLoaded,
  listWordNotes,
  searchWordNotes,
} from "../../core/wordNoteStore.ts";
import {
  formatWordNoteRef,
  truncateWordText,
  wordNoteVersionLabel,
  type WordNote,
} from "../../core/wordNotes.ts";
import { openDialog, openMenu, showToast } from "./dialogs.ts";
import { debounce, esc, escAttr, formatShortDate, truncate } from "./dom.ts";
import { openMoveDialog } from "./folderPicker.ts";
import { nbIcon } from "./icons.ts";

export interface LibraryState {
  folderId: string | null;
  filter: LibraryFilter;
  query: string;
}

export interface LibraryHost {
  backToPreviousView: () => void;
  openNotebook: (id: string) => void;
  openNote: (id: string, focus?: boolean) => void;
  openWordNote: (id: string) => void;
  createNote: (folderId: string | null) => void;
  createNotebook: (folderId: string | null) => void;
}

const FILTERS: { id: LibraryFilter; label: string }[] = [
  { id: "all", label: "Todo" },
  { id: "notebooks", label: "Cuadernos" },
  { id: "folders", label: "Carpetas" },
  { id: "general", label: "Notas" },
  { id: "verse", label: "Por versículo" },
];

interface NoteItem {
  kind: "vault" | "word";
  id: string;
  title: string;
  excerpt: string;
  ref: string;
  updatedAt: string;
  folderId: string | null;
  verseKey?: string;
  versionId?: string | null;
  tags: string[];
  word?: WordNote;
  note?: VaultNote;
}

export async function mountLibrary(
  container: HTMLElement,
  libState: LibraryState,
  host: LibraryHost,
  isStale?: () => boolean
): Promise<void> {
  await Promise.all([ensureVaultLoaded(), ensureWordNotesLoaded(), ensureNotebooksLoaded()]);
  if (isStale?.()) return;
  if (!libState.folderId || !getFolder(libState.folderId)) libState.folderId = null;

  container.innerHTML = `<div class="nb-library-host"></div>`;
  const hostEl = container.querySelector<HTMLElement>(".nb-library-host")!;

  const folderName = (id: string | null | undefined): string => {
    if (!id) return "";
    return getFolder(id)?.name || "";
  };

  const paint = () => {
    const inFolder = Boolean(libState.folderId);
    const folder = libState.folderId ? getFolder(libState.folderId) : null;
    hostEl.innerHTML = `<div class="nb-library">
      <header class="nb-topbar">
        <button type="button" id="vault-back-btn" class="nb-iconbtn" data-nb-action="${inFolder ? "folder-back" : "back"}" aria-label="${
          inFolder ? "Volver a la biblioteca" : "Volver"
        }" title="${inFolder ? "Biblioteca" : "Volver"}">${nbIcon("back", 22)}</button>
        <h1 class="nb-topbar-title">Notebooks</h1>
        <label class="nb-search">
          <span class="nb-search-ico" aria-hidden="true">${nbIcon("search", 18)}</span>
          <input id="nb-search-input" class="nb-search-input" type="search" placeholder="Buscar…" aria-label="Buscar en Notebooks" autocomplete="off" spellcheck="false" value="${escAttr(
            libState.query
          )}">
          <button type="button" class="nb-search-clear" data-nb-clear-search aria-label="Limpiar búsqueda" title="Limpiar" ${
            libState.query ? "" : "hidden"
          }>${nbIcon("close", 15)}</button>
        </label>
      </header>
      <div class="nb-library-scroll" id="nb-library-scroll">
        <div class="nb-library-inner">
          ${
            inFolder && folder
              ? `<div class="nb-folder-head">
                  <span class="nb-folder-head-ico">${nbIcon("folder", 20)}</span>
                  <div class="nb-folder-head-text"><h2 class="nb-folder-head-title">${esc(folder.name)}</h2><span class="nb-folder-head-sub">Contenido de la carpeta</span></div>
                </div>`
              : ""
          }
          <div id="nb-library-body" class="nb-library-body"></div>
        </div>
      </div>
      <div class="nb-fab-scrim" data-nb-fab-scrim hidden></div>
      <div class="nb-fab-menu" id="nb-fab-menu" hidden role="menu" aria-label="Crear en Notebooks">
        <button type="button" class="nb-fab-item" role="menuitem" data-nb-create="note">${nbIcon("note", 19)}<span>Nota</span></button>
        <button type="button" class="nb-fab-item" role="menuitem" data-nb-create="notebook">${nbIcon("notebook", 19)}<span>Cuaderno</span></button>
        <button type="button" class="nb-fab-item" role="menuitem" data-nb-create="folder">${nbIcon("folderPlus", 19)}<span>Carpeta</span></button>
      </div>
      <button type="button" class="nb-fab" data-nb-action="fab" aria-label="Crear nota, cuaderno o carpeta" aria-haspopup="menu" aria-expanded="false" aria-controls="nb-fab-menu">${nbIcon(
        "plus",
        26
      )}</button>
    </div>`;
    renderBody();
  };

  const renderBody = () => {
    const bodyEl = container.querySelector<HTMLElement>("#nb-library-body");
    if (!bodyEl) return;
    bodyEl.innerHTML = bodyHtml();
    const clearBtn = container.querySelector<HTMLElement>("[data-nb-clear-search]");
    if (clearBtn) clearBtn.hidden = !libState.query;
  };

  const dataForView = () => {
    const q = libState.query.trim();
    const inFolder = Boolean(libState.folderId);
    const folderScope = libState.folderId;

    let notebooks: NotebookDoc[] = q ? searchNotebooks(q) : listNotebooks();
    let vaultNotes: VaultNote[] = q ? searchVaultNotes(q, 500).results : listVaultNotes();
    let wordNotes: WordNote[] = q ? searchWordNotes(q, { limit: 500 }).results : listWordNotes();
    let folders: NotebookFolder[] = q ? searchFolders(q) : listFolders();

    if (inFolder) {
      notebooks = notebooks.filter((doc) => doc.folderId === folderScope);
      vaultNotes = vaultNotes.filter((note) => (note.folderId || null) === folderScope);
      wordNotes = [];
      folders = [];
    }

    const filter = libState.filter;
    const showNotebooks = filter === "all" || filter === "notebooks";
    const showFolders = (filter === "all" || filter === "folders") && !inFolder;
    const showNotes = filter === "all" || filter === "general" || filter === "verse";

    if (!showNotebooks) notebooks = [];
    if (!showFolders) folders = [];
    if (!showNotes) {
      vaultNotes = [];
      wordNotes = [];
    }
    if (filter === "general") {
      vaultNotes = vaultNotes.filter((n) => !n.verseKey);
      wordNotes = [];
    } else if (filter === "verse") {
      vaultNotes = vaultNotes.filter((n) => Boolean(n.verseKey));
    }

    const notes: NoteItem[] = [
      ...vaultNotes.map((note) => ({
        kind: "vault" as const,
        id: note.id,
        title: displayTitle(note),
        excerpt: truncate(note.plainText || "Nota vacía", 160),
        ref: note.ref || "",
        updatedAt: note.updatedAt,
        folderId: note.folderId || null,
        verseKey: note.verseKey,
        versionId: note.versionId,
        tags: note.tags || [],
        note,
      })),
      ...wordNotes.map((word) => ({
        kind: "word" as const,
        id: word.id,
        title: `«${truncateWordText(word.text, 34)}»`,
        excerpt: truncate(word.body || "Sin contenido", 160),
        ref: formatWordNoteRef(word),
        updatedAt: word.updatedAt,
        folderId: null,
        versionId: wordNoteVersionLabel(word.versionId),
        tags: [] as string[],
        word,
      })),
    ].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));

    return { notebooks, folders, notes, inFolder, q };
  };

  const folderChip = (folderId: string | null): string => {
    const name = folderName(folderId);
    if (!name || !folderId) return "";
    return `<span class="nb-chip nb-chip-folder">${nbIcon("folder", 12)}<span>${esc(name)}</span></span>`;
  };

  const bookCardHtml = (doc: NotebookDoc): string => {
    const title = notebookDisplayTitle(doc);
    const desc = doc.description.trim() || notebookExcerpt(doc, 92) || "Cuaderno vacío";
    return `<article class="nb-book nb-book-${escAttr(doc.cover || "tone-1")}" data-nb-notebook-card="${escAttr(
      doc.id
    )}" role="button" tabindex="0" aria-label="Abrir cuaderno ${escAttr(title)}">
      <div class="nb-book-cover">
        <span class="nb-book-spine" aria-hidden="true"></span>
        <span class="nb-book-pages" aria-hidden="true"></span>
        <button type="button" class="nb-card-more" data-nb-menu="notebook:${escAttr(doc.id)}" aria-label="Opciones de ${escAttr(
          title
        )}" title="Opciones">${nbIcon("more", 17)}</button>
        <div class="nb-book-text">
          ${folderChip(doc.folderId)}
          <h3 class="nb-book-title">${esc(title)}</h3>
          <p class="nb-book-desc">${esc(desc)}</p>
        </div>
      </div>
    </article>`;
  };

  const folderCardHtml = (folder: NotebookFolder): string => {
    const count =
      listNotebooks().filter((n) => n.folderId === folder.id).length +
      listVaultNotes().filter((n) => (n.folderId || null) === folder.id).length;
    return `<article class="nb-folder" data-nb-folder-card="${escAttr(folder.id)}" role="button" tabindex="0" aria-label="Abrir carpeta ${escAttr(
      folder.name
    )}">
      <div class="nb-folder-art" aria-hidden="true">
        <span class="nb-folder-layer nb-folder-layer-back"></span>
        <span class="nb-folder-layer nb-folder-layer-mid"></span>
        <span class="nb-folder-layer nb-folder-layer-front"></span>
        <span class="nb-folder-tab"></span>
      </div>
      <button type="button" class="nb-card-more nb-folder-more" data-nb-menu="folder:${escAttr(
        folder.id
      )}" aria-label="Opciones de ${escAttr(folder.name)}" title="Opciones">${nbIcon("more", 17)}</button>
      <div class="nb-folder-meta">
        <h3 class="nb-folder-name">${esc(folder.name)}</h3>
        <span class="nb-folder-count">${count} elemento${count === 1 ? "" : "s"}</span>
      </div>
    </article>`;
  };

  const noteCardHtml = (item: NoteItem): string => {
    const isWord = item.kind === "word";
    const meta: string[] = [];
    if (item.ref) meta.push(`<span class="nb-chip nb-chip-ref">${esc(item.ref)}</span>`);
    if (isWord) {
      meta.push(`<span class="nb-chip">Palabra</span>`);
      if (item.versionId) meta.push(`<span class="nb-chip">${esc(item.versionId)}</span>`);
    } else {
      if (item.verseKey) {
        meta.push(`<span class="nb-chip">${item.versionId ? `Solo ${esc(item.versionId)}` : "Compartida"}</span>`);
      }
      const fc = folderChip(item.folderId);
      if (fc) meta.push(fc);
      for (const tag of item.tags.slice(0, 2)) meta.push(`<span class="nb-chip nb-chip-tag">#${esc(tag)}</span>`);
    }
    return `<article class="nb-note-card vault-note-item" data-nb-${isWord ? "word" : "note"}-card="${escAttr(
      item.id
    )}" role="button" tabindex="0" aria-label="Abrir ${isWord ? "nota de palabra" : "nota"} ${escAttr(item.title)}">
      <div class="nb-note-card-head">
        <h3 class="nb-note-title">${esc(item.title)}</h3>
        <button type="button" class="nb-card-more nb-note-more" data-nb-menu="${isWord ? "word" : "note"}:${escAttr(
          item.id
        )}" aria-label="Opciones de ${escAttr(item.title)}" title="Opciones">${nbIcon("more", 17)}</button>
      </div>
      <p class="nb-note-excerpt vault-note-excerpt">${esc(item.excerpt)}</p>
      <div class="nb-note-meta">${meta.join("")}<span class="nb-note-date">${esc(formatShortDate(item.updatedAt))}</span></div>
    </article>`;
  };

  const bodyHtml = (): string => {
    const { notebooks, folders, notes, inFolder, q } = dataForView();
    const filterPills = FILTERS.filter((f) => !(inFolder && f.id === "folders"))
      .map(
        (f) =>
          `<button type="button" class="nb-filter${libState.filter === f.id ? " is-active" : ""}" data-vault-tab="${
            f.id
          }" aria-pressed="${libState.filter === f.id ? "true" : "false"}">${f.label}</button>`
      )
      .join("");

    const sections: string[] = [];
    if (notebooks.length) {
      sections.push(`<section class="nb-section" data-nb-section="notebooks">
        <div class="nb-section-head"><h2 class="nb-section-title">Cuadernos</h2><span class="nb-count">${notebooks.length}</span></div>
        <div class="nb-books-grid">${notebooks.map(bookCardHtml).join("")}</div>
      </section>`);
    }
    if (folders.length) {
      sections.push(`<section class="nb-section" data-nb-section="folders">
        <div class="nb-section-head"><h2 class="nb-section-title">Carpetas</h2><span class="nb-count">${folders.length}</span></div>
        <div class="nb-folders-grid">${folders.map(folderCardHtml).join("")}</div>
      </section>`);
    }
    if (notes.length) {
      sections.push(`<section class="nb-section" data-nb-section="notes">
        <div class="nb-section-head"><h2 class="nb-section-title">Notas</h2><span class="nb-count">${notes.length}</span></div>
        <div class="nb-notes-grid">${notes.map(noteCardHtml).join("")}</div>
      </section>`);
    }

    const status = q
      ? `<p class="nb-search-status" role="status">${notebooks.length + folders.length + notes.length} resultado(s) para «${esc(q)}»</p>`
      : "";

    let empty = "";
    if (!sections.length) {
      if (q) {
        empty = `<div class="nb-empty">
          <div class="nb-empty-ico">${nbIcon("search", 26)}</div>
          <p class="nb-empty-title">Sin resultados para «${esc(q)}»</p>
          <p class="nb-empty-text">Prueba con otro título, referencia o palabra del contenido.</p>
          <button type="button" class="nb-pill-btn" data-nb-clear-search>Limpiar búsqueda</button>
        </div>`;
      } else if (libState.filter !== "all") {
        empty = `<div class="nb-empty">
          <div class="nb-empty-ico">${nbIcon(libState.filter === "folders" ? "folder" : "note", 26)}</div>
          <p class="nb-empty-title">Nada en esta vista</p>
          <p class="nb-empty-text">${inFolder ? "Esta carpeta aún no tiene elementos de este tipo." : "Prueba con otro filtro o crea algo nuevo con el botón +."}</p>
        </div>`;
      } else {
        empty = `<div class="nb-empty">
          <div class="nb-empty-ico">${nbIcon("notebook", 28)}</div>
          <p class="nb-empty-title">${inFolder ? "Carpeta vacía" : "Tu biblioteca está lista"}</p>
          <p class="nb-empty-text">${
            inFolder
              ? "Pulsa + para crear una nota o un cuaderno dentro de esta carpeta."
              : "Crea un cuaderno para estudiar por bloques, una nota individual o una carpeta para organizarlo todo."
          }</p>
        </div>`;
      }
    }
    return `<div class="nb-filters" role="group" aria-label="Filtrar biblioteca">${filterPills}</div>
      ${status}
      ${sections.join("")}
      ${empty}`;
  };

  /* ---------- Acciones sobre elementos ---------- */

  const refresh = () => {
    if (!libState.folderId || !getFolder(libState.folderId)) libState.folderId = null;
    const scroll = container.querySelector<HTMLElement>("#nb-library-scroll");
    const top = scroll?.scrollTop ?? 0;
    const inFolderNow = Boolean(libState.folderId);
    const header = container.querySelector<HTMLElement>(".nb-topbar");
    const folderHead = container.querySelector<HTMLElement>(".nb-folder-head");
    // Si cambia el modo carpeta/raíz se repinta la estructura; si no, solo el cuerpo.
    const headerIsFolder = header?.querySelector('[data-nb-action="folder-back"]') !== null;
    if (inFolderNow !== headerIsFolder) {
      paint();
    } else {
      if (folderHead) {
        const folder = libState.folderId ? getFolder(libState.folderId) : null;
        if (folder) folderHead.querySelector(".nb-folder-head-title")!.textContent = folder.name;
      }
      renderBody();
    }
    const nextScroll = container.querySelector<HTMLElement>("#nb-library-scroll");
    if (nextScroll) nextScroll.scrollTop = top;
  };

  const promptRename = (kind: "notebook" | "folder" | "note", id: string) => {
    let current = "";
    let title = "Renombrar";
    if (kind === "notebook") {
      const doc = listNotebooks().find((n) => n.id === id);
      if (!doc) return;
      current = notebookDisplayTitle(doc);
      title = "Renombrar cuaderno";
    } else if (kind === "folder") {
      const folder = getFolder(id);
      if (!folder) return;
      current = folder.name;
      title = "Renombrar carpeta";
    } else {
      const note = listVaultNotes().find((n) => n.id === id);
      if (!note) return;
      current = displayTitle(note);
      title = "Renombrar nota";
    }
    openDialog({
      title,
      bodyHtml: `<label class="nb-field nb-field-full"><span class="nb-field-label">Nombre</span><input id="nb-rename-input" class="nb-input nb-field-input" type="text" value="${escAttr(
        current
      )}" autocomplete="off"></label>`,
      confirmLabel: "Guardar",
      onConfirm: async (dialog) => {
        const input = dialog.querySelector<HTMLInputElement>("#nb-rename-input");
        const name = (input?.value || "").trim();
        if (!name) throw new Error("Escribe un nombre.");
        if (kind === "notebook") {
          renameNotebook(id, name);
          showToast("Cuaderno renombrado");
        } else if (kind === "folder") {
          renameFolder(id, name);
          showToast("Carpeta renombrada");
        } else {
          await saveVaultNoteNow({ id, title: name });
          showToast("Nota renombrada");
        }
        refresh();
      },
    });
  };

  const promptDescription = (id: string) => {
    const doc = listNotebooks().find((n) => n.id === id);
    if (!doc) return;
    openDialog({
      title: "Descripción del cuaderno",
      bodyHtml: `<label class="nb-field nb-field-full"><span class="nb-field-label">Descripción breve (opcional)</span><textarea id="nb-desc-input" class="nb-input nb-field-input nb-textarea" rows="3" placeholder="De qué trata este cuaderno…">${esc(
        doc.description
      )}</textarea></label>`,
      confirmLabel: "Guardar",
      onConfirm: (dialog) => {
        const input = dialog.querySelector<HTMLTextAreaElement>("#nb-desc-input");
        updateNotebookMeta(id, { description: (input?.value || "").trim() });
        showToast("Descripción guardada");
        refresh();
      },
    });
  };

  const confirmDelete = (kind: "notebook" | "folder" | "note" | "word", id: string) => {
    let name = "";
    let text = "";
    let title = "Eliminar";
    if (kind === "notebook") {
      const doc = listNotebooks().find((n) => n.id === id);
      if (!doc) return;
      name = notebookDisplayTitle(doc);
      title = "Eliminar cuaderno";
      text = `¿Eliminar el cuaderno «${name}»? Se eliminará también todo su contenido.`;
    } else if (kind === "folder") {
      const folder = getFolder(id);
      if (!folder) return;
      name = folder.name;
      title = "Eliminar carpeta";
      text = `¿Eliminar la carpeta «${name}»? Su contenido se moverá a la biblioteca.`;
    } else if (kind === "note") {
      const note = listVaultNotes().find((n) => n.id === id);
      if (!note) return;
      name = displayTitle(note);
      title = "Eliminar nota";
      text = `¿Eliminar la nota «${name}»? Esta acción no se puede deshacer.`;
    } else {
      const word = listWordNotes().find((n) => n.id === id);
      if (!word) return;
      name = truncateWordText(word.text, 34);
      title = "Eliminar nota de palabra";
      text = `¿Eliminar la nota de palabra «${name}»? Esta acción no se puede deshacer.`;
    }
    openDialog({
      title,
      bodyHtml: `<p class="nb-dialog-text">${esc(text)}</p>`,
      confirmLabel: "Eliminar",
      danger: true,
      onConfirm: async () => {
        if (kind === "notebook") {
          await deleteNotebook(id);
          showToast("Cuaderno eliminado");
        } else if (kind === "folder") {
          await deleteFolder(id);
          const notesInFolder = listVaultNotes().filter((n) => n.folderId === id);
          for (const note of notesInFolder) await setVaultNoteFolder(note.id, null);
          if (libState.folderId === id) libState.folderId = null;
          showToast("Carpeta eliminada; su contenido pasa a la biblioteca");
        } else if (kind === "note") {
          await deleteVaultNote(id);
          showToast("Nota eliminada");
        } else {
          await deleteWordNote(id);
          emit("wordnotes:changed");
          showToast("Nota eliminada");
        }
        refresh();
      },
    });
  };

  const duplicateItem = async (kind: "notebook" | "folder" | "note", id: string) => {
    if (kind === "notebook") {
      duplicateNotebook(id);
      showToast("Cuaderno duplicado");
      refresh();
      return;
    }
    if (kind === "note") {
      const copy = await duplicateVaultNote(id);
      if (copy) {
        showToast("Nota duplicada");
        refresh();
      }
      return;
    }
    const res = duplicateFolder(id);
    if (!res) return;
    const notesInFolder = listVaultNotes().filter((n) => n.folderId === id);
    let copiedNotes = 0;
    for (const note of notesInFolder) {
      const copy = await duplicateVaultNote(note.id);
      if (copy) {
        await setVaultNoteFolder(copy.id, res.folder.id);
        copiedNotes += 1;
      }
    }
    showToast(`Carpeta duplicada con ${res.notebooks.length} cuaderno(s) y ${copiedNotes} nota(s)`);
    refresh();
  };

  const moveItem = (kind: "notebook" | "note", id: string) => {
    let currentFolderId: string | null = null;
    if (kind === "notebook") {
      currentFolderId = listNotebooks().find((n) => n.id === id)?.folderId || null;
    } else {
      currentFolderId = listVaultNotes().find((n) => n.id === id)?.folderId || null;
    }
    openMoveDialog({
      currentFolderId,
      title: kind === "notebook" ? "Mover cuaderno a carpeta" : "Mover nota a carpeta",
      onPick: async (folderId) => {
        if (kind === "notebook") moveNotebook(id, folderId);
        else await setVaultNoteFolder(id, folderId);
        showToast(folderId ? "Movido a la carpeta" : "Movido a la biblioteca");
        refresh();
      },
    });
  };

  const openCreateFolderDialog = () => {
    openDialog({
      title: "Nueva carpeta",
      bodyHtml: `<label class="nb-field nb-field-full"><span class="nb-field-label">Nombre de la carpeta</span><input id="nb-folder-name" class="nb-input nb-field-input" type="text" placeholder="Ej.: Sermones, Estudio de Romanos…" autocomplete="off"></label>`,
      confirmLabel: "Crear carpeta",
      onConfirm: (dialog) => {
        const input = dialog.querySelector<HTMLInputElement>("#nb-folder-name");
        const name = (input?.value || "").trim();
        if (!name) throw new Error("Escribe un nombre para la carpeta.");
        createFolder(name);
        showToast("Carpeta creada");
        refresh();
      },
    });
  };

  const openContextMenu = (kind: string, id: string, trigger: HTMLElement) => {
    const items = [];
    if (kind === "notebook") {
      items.push({ label: "Renombrar", icon: "edit", action: () => promptRename("notebook", id) });
      items.push({ label: "Descripción", icon: "note", action: () => promptDescription(id) });
      items.push({ label: "Duplicar", icon: "copy", action: () => void duplicateItem("notebook", id) });
      items.push({ label: "Mover a carpeta", icon: "move", action: () => moveItem("notebook", id) });
      items.push({ label: "Eliminar", icon: "trash", danger: true, action: () => confirmDelete("notebook", id) });
    } else if (kind === "folder") {
      items.push({ label: "Renombrar", icon: "edit", action: () => promptRename("folder", id) });
      items.push({ label: "Duplicar", icon: "copy", action: () => void duplicateItem("folder", id) });
      items.push({ label: "Eliminar", icon: "trash", danger: true, action: () => confirmDelete("folder", id) });
    } else if (kind === "note") {
      items.push({ label: "Renombrar", icon: "edit", action: () => promptRename("note", id) });
      items.push({ label: "Duplicar", icon: "copy", action: () => void duplicateItem("note", id) });
      items.push({ label: "Mover a carpeta", icon: "move", action: () => moveItem("note", id) });
      items.push({ label: "Eliminar", icon: "trash", danger: true, action: () => confirmDelete("note", id) });
    } else {
      items.push({ label: "Abrir", icon: "note", action: () => host.openWordNote(id) });
      items.push({ label: "Eliminar", icon: "trash", danger: true, action: () => confirmDelete("word", id) });
    }
    openMenu({ trigger, items, align: "right" });
  };

  const toggleFab = (open: boolean) => {
    const menu = container.querySelector<HTMLElement>("#nb-fab-menu");
    const scrim = container.querySelector<HTMLElement>("[data-nb-fab-scrim]");
    const fab = container.querySelector<HTMLElement>(".nb-fab");
    if (!menu || !scrim || !fab) return;
    menu.hidden = !open;
    scrim.hidden = !open;
    fab.setAttribute("aria-expanded", open ? "true" : "false");
    fab.classList.toggle("is-open", open);
  };

  const openCard = (target: Element): boolean => {
    const menuBtn = target.closest<HTMLElement>("[data-nb-menu]");
    if (menuBtn) {
      const raw = menuBtn.getAttribute("data-nb-menu") || "";
      const idx = raw.indexOf(":");
      if (idx > 0) openContextMenu(raw.slice(0, idx), raw.slice(idx + 1), menuBtn);
      return true;
    }
    const folderCard = target.closest<HTMLElement>("[data-nb-folder-card]");
    if (folderCard) {
      const id = folderCard.getAttribute("data-nb-folder-card");
      if (id && getFolder(id)) {
        libState.folderId = id;
        libState.filter = "all";
        libState.query = "";
        paint();
      }
      return true;
    }
    const bookCard = target.closest<HTMLElement>("[data-nb-notebook-card]");
    if (bookCard) {
      const id = bookCard.getAttribute("data-nb-notebook-card");
      if (id) host.openNotebook(id);
      return true;
    }
    const noteCard = target.closest<HTMLElement>("[data-nb-note-card]");
    if (noteCard) {
      const id = noteCard.getAttribute("data-nb-note-card");
      if (id) host.openNote(id);
      return true;
    }
    const wordCard = target.closest<HTMLElement>("[data-nb-word-card]");
    if (wordCard) {
      const id = wordCard.getAttribute("data-nb-word-card");
      if (id) host.openWordNote(id);
      return true;
    }
    return false;
  };

  const onScheduleSearch = debounce(() => {
    renderBody();
  }, 70);

  hostEl.addEventListener("click", (e) => {
    const target = e.target as Element;
    const actionEl = target.closest<HTMLElement>("[data-nb-action]");
    if (actionEl) {
      const action = actionEl.getAttribute("data-nb-action");
      if (action === "back") {
        host.backToPreviousView();
      } else if (action === "folder-back") {
        libState.folderId = null;
        libState.query = "";
        paint();
      } else if (action === "fab") {
        toggleFab(actionEl.getAttribute("aria-expanded") !== "true");
      }
      return;
    }
    if (target.closest("[data-nb-fab-scrim]")) {
      toggleFab(false);
      return;
    }
    const createBtn = target.closest<HTMLElement>("[data-nb-create]");
    if (createBtn) {
      const kind = createBtn.getAttribute("data-nb-create");
      toggleFab(false);
      if (kind === "note") host.createNote(libState.folderId);
      else if (kind === "notebook") host.createNotebook(libState.folderId);
      else if (kind === "folder") openCreateFolderDialog();
      return;
    }
    if (target.closest("[data-nb-clear-search]")) {
      libState.query = "";
      const input = container.querySelector<HTMLInputElement>("#nb-search-input");
      if (input) {
        input.value = "";
        input.focus();
      }
      renderBody();
      return;
    }
    const tabBtn = target.closest<HTMLElement>("[data-vault-tab]");
    if (tabBtn) {
      const tab = tabBtn.getAttribute("data-vault-tab") as LibraryFilter | null;
      if (tab && FILTERS.some((f) => f.id === tab)) {
        libState.filter = tab;
        renderBody();
      }
      return;
    }
    openCard(target);
  });

  hostEl.addEventListener("input", (e) => {
    const target = e.target as HTMLInputElement;
    if (target?.id === "nb-search-input") {
      libState.query = target.value;
      onScheduleSearch();
    }
  });

  hostEl.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      const menu = container.querySelector<HTMLElement>("#nb-fab-menu");
      if (menu && !menu.hidden) {
        toggleFab(false);
        return;
      }
    }
    if (e.key !== "Enter" && e.key !== " ") return;
    const target = e.target as HTMLElement;
    if (target.matches('[role="button"][data-nb-notebook-card], [role="button"][data-nb-folder-card], [role="button"][data-nb-note-card], [role="button"][data-nb-word-card]')) {
      e.preventDefault();
      openCard(target);
    }
  });

  paint();
}
