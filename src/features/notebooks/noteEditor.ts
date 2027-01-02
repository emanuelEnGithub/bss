/**
 * Editor de notas individuales (notas generales y por versículo) y de notas
 * de palabra. Conserva el formato Markdown, wikilinks, backlinks, etiquetas,
 * triggers (@, @@, π), exportación .md y el autoguardado del vault existente,
 * con la identidad visual de Notebooks.
 */
import { emit } from "../../app/bus.ts";
import { state } from "../../app/state.ts";
import { canonicalStrongCode, lookupStrong } from "../../core/interlinear.ts";
import { setVaultNoteFolder, duplicateVaultNote, deleteVaultNote, displayTitle, ensureVaultLoaded, exportNoteMarkdown, findNoteByTitle, flushVault, getBacklinks, getVaultNote, saveVaultNoteNow, scheduleVaultNoteSave, sharedVerseNoteId, versionVerseNoteId, type VaultNote } from "../../core/vault/store.ts";
import { escapeMdHtml, linkDisplayText, parseLinks, renderMarkdown, slugify, type ParsedLink } from "../../core/vault/markdown.ts";
import { normalizeName, parseRefTarget, resolveVersion } from "../../core/vault/refs.ts";
import { applyTrigger, detectTrigger, suggestForTrigger, type TriggerMatch, type TriggerSuggestion } from "../../core/vault/triggers.ts";
import { loadVersionChapter } from "../../core/versionLoader.ts";
import { deleteWordNote, ensureWordNotesLoaded, getWordNote, saveWordNote, wordNotesBacklinkingNote } from "../../core/wordNoteStore.ts";
import { formatWordNoteRef, truncateWordText, wordNoteExportMarkdown, wordNoteTitle, wordNoteVersionLabel, type WordNote } from "../../core/wordNotes.ts";
import { closeTopLayer, openDialog, openMenu, showToast } from "./dialogs.ts";
import { downloadTextFile, esc, escAttr, truncate } from "./dom.ts";
import { openMoveDialog } from "./folderPicker.ts";
import { nbIcon } from "./icons.ts";

export interface NoteEditorHost {
  onBack: () => void;
  openVerse: (file: string, chapter: number, verse?: number) => void;
  openStrong: (code: string) => void;
  openNote: (id: string) => void;
  openWordNote: (id: string) => void;
}

export interface EditorHandle {
  flush(): Promise<void>;
  leave(): Promise<void>;
}

/* ---------- Triggers (@, @@, π) — popover persistente ---------- */

let triggerOpen = false;
let triggerMatch: TriggerMatch | null = null;
let triggerItems: TriggerSuggestion[] = [];
let triggerIndex = 0;
let triggerSeq = 0;
let triggerTimer = 0;
let triggerAbort: AbortController | null = null;
let triggerTextarea: HTMLTextAreaElement | null = null;
let globalsBound = false;

function popoverEl(): HTMLElement | null {
  return document.getElementById("trigger-popover");
}

function positionTriggerPopover(): void {
  const pop = popoverEl();
  if (!pop || pop.hidden) return;
  const vv = window.visualViewport;
  const viewTop = vv ? vv.offsetTop : 0;
  const viewLeft = vv ? vv.offsetLeft : 0;
  const viewBottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
  const viewWidth = vv ? vv.width : window.innerWidth;
  const taRect = triggerTextarea?.getBoundingClientRect();
  const width = Math.max(200, Math.min(taRect?.width || viewWidth - 16, viewWidth - 16));
  const left = Math.max(viewLeft + 8, Math.min(taRect?.left ?? viewLeft + 8, viewLeft + viewWidth - width - 8));
  const height = pop.offsetHeight;
  let top = viewBottom - height - 10;
  if (taRect && taRect.bottom < viewBottom) top = Math.max(viewTop + 8, taRect.bottom - height - 6);
  top = Math.max(viewTop + 8, top);
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
  pop.style.width = `${Math.round(width)}px`;
}

export function hideTrigger(): void {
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
    body = `<div class="trigger-empty">Buscando…</div>`;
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
  pop.innerHTML = `<div class="trigger-head"><span class="trigger-head-title">${hint}</span><button type="button" class="trigger-close" data-trigger-close aria-label="Cerrar sugerencias">${nbIcon(
    "close",
    16
  )}</button></div>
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
  const ta = triggerTextarea;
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
  });
  pop.querySelector<HTMLElement>(".trigger-item.active")?.scrollIntoView({ block: "nearest" });
}

function selectTriggerItem(index: number): void {
  if (!triggerMatch || triggerItems.length === 0) return;
  const item = triggerItems[index];
  const ta = triggerTextarea;
  if (!item || !ta) return;
  const res = applyTrigger(ta.value, triggerMatch, item.insertion);
  ta.value = res.value;
  try {
    ta.setSelectionRange(res.cursor, res.cursor);
  } catch {
    /* ignora */
  }
  hideTrigger();
  ta.focus();
  ta.dispatchEvent(new Event("input", { bubbles: true }));
}

function onTriggerKeydown(e: KeyboardEvent): boolean {
  if (!triggerOpen || !triggerMatch) return false;
  const count = triggerItems.length;
  if (e.key === "ArrowDown") {
    if (count > 0) {
      e.preventDefault();
      triggerIndex = (triggerIndex + 1) % count;
      highlightTriggerItem();
    }
    return true;
  }
  if (e.key === "ArrowUp") {
    if (count > 0) {
      e.preventDefault();
      triggerIndex = (triggerIndex - 1 + count) % count;
      highlightTriggerItem();
    }
    return true;
  }
  if (e.key === "Enter") {
    if (count > 0) {
      e.preventDefault();
      selectTriggerItem(triggerIndex);
    }
    return true;
  }
  if (e.key === "Tab") {
    if (count > 0) {
      e.preventDefault();
      selectTriggerItem(triggerIndex);
    }
    return true;
  }
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    hideTrigger();
    return true;
  }
  return false;
}

/** Enlaza una sola vez el popover persistente de triggers. */
export function initNoteEditorGlobals(): void {
  if (globalsBound) return;
  globalsBound = true;
  const pop = popoverEl();
  pop?.addEventListener("mousedown", (e) => e.preventDefault());
  pop?.addEventListener("click", (e) => {
    const target = e.target as Element;
    e.preventDefault();
    if (target.closest("[data-trigger-close]")) {
      hideTrigger();
      triggerTextarea?.focus();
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
}

/* ---------- Markdown: enlaces, embeds y vista previa ---------- */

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
      )}">Versión ${escapeMdHtml(version.code)}: sin texto instalado en este dispositivo.</div>`;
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

/* ---------- Editor de nota individual ---------- */

export async function mountNoteEditor(
  container: HTMLElement,
  noteId: string,
  host: NoteEditorHost,
  opts: { focus?: boolean } = {}
): Promise<EditorHandle | null> {
  await ensureVaultLoaded();
  const initial = getVaultNote(noteId);
  if (!initial) return null;

  let currentId = noteId;
  let previewOn = true;
  let previewSeq = 0;
  let previewTimer = 0;
  let saveStatusTimer = 0;
  let disposed = false;

  const note = initial;
  container.innerHTML = `<div class="nb-note-editor" data-editor-id="${escAttr(note.id)}">
    <header class="nb-topbar nb-editor-topbar">
      <button type="button" class="nb-iconbtn" data-nb-action="note-back" aria-label="Volver a la biblioteca" title="Volver">${nbIcon(
        "back",
        22
      )}</button>
      <div class="nb-editor-title-wrap">
        <span class="nb-editor-doc-title" id="vault-editor-heading">${esc(displayTitle(note))}</span>
        <span class="nb-save-state" id="vault-save-status">Guardado</span>
      </div>
      <div class="nb-editor-actions">
        <button type="button" class="nb-iconbtn" data-vault-action="save" aria-label="Guardar" title="Guardar">${nbIcon(
          "save",
          21
        )}</button>
        <button type="button" class="nb-iconbtn" data-vault-action="toggle-preview" aria-label="Vista previa" title="Vista previa" aria-pressed="true">${nbIcon(
          "eye",
          21
        )}</button>
        <button type="button" class="nb-iconbtn" data-vault-action="note-menu" aria-label="Más opciones" title="Más opciones">${nbIcon(
          "moreV",
          21
        )}</button>
      </div>
    </header>
    <div class="nb-editor-scroll" id="vault-scroll">
      <div class="nb-note-canvas">
        <input id="vault-editor-title" class="nb-input nb-note-title" type="text" placeholder="Título de la nota" value="${escAttr(
          note.title
        )}" aria-label="Título de la nota">
        <div class="nb-note-meta-row">
          <input id="vault-editor-ref" class="nb-input nb-note-ref" type="text" placeholder="Referencia (opcional): Gn 1:1" value="${escAttr(
            note.ref || ""
          )}" aria-label="Referencia bíblica">
          ${
            note.verseKey
              ? `<button type="button" class="nb-chip-btn${note.versionId ? " is-active" : ""}" data-vault-action="toggle-version" aria-pressed="${
                  note.versionId ? "true" : "false"
                }" title="${
                  note.versionId ? "Nota solo para esta versión" : "Nota compartida entre versiones"
                }">${note.versionId ? `Solo ${esc(note.versionId)}` : "Compartida"}</button>`
              : ""
          }
        </div>
        <textarea id="vault-editor-input" class="nb-note-textarea" spellcheck="false" placeholder="Escribe en Markdown…&#10;@ referencia · @@ versión · π Strong&#10;#etiqueta  [[Gn 1:1]]  ![[Gn 1:1|RV1909]]" aria-label="Editor Markdown">${esc(
          note.bodyMd
        )}</textarea>
        <div id="vault-preview" class="nb-note-preview vault-md"></div>
        <div id="vault-editor-tags" class="nb-tags"></div>
        <div id="vault-backlinks" class="nb-backlinks"></div>
      </div>
    </div>
  </div>`;

  const root = container.querySelector<HTMLElement>(".nb-note-editor")!;
  const titleInput = root.querySelector<HTMLInputElement>("#vault-editor-title")!;
  const refInput = root.querySelector<HTMLInputElement>("#vault-editor-ref")!;
  const ta = root.querySelector<HTMLTextAreaElement>("#vault-editor-input")!;
  const previewEl = root.querySelector<HTMLElement>("#vault-preview")!;
  const tagsEl = root.querySelector<HTMLElement>("#vault-editor-tags")!;
  const backlinksEl = root.querySelector<HTMLElement>("#vault-backlinks")!;
  const statusEl = root.querySelector<HTMLElement>("#vault-save-status")!;
  const headingEl = root.querySelector<HTMLElement>("#vault-editor-heading")!;

  const setStatus = (text: string) => {
    statusEl.textContent = text;
  };

  const renderEditorTags = (n: VaultNote) => {
    tagsEl.innerHTML = n.tags.length
      ? n.tags.map((t) => `<span class="nb-tag">#${esc(t)}</span>`).join("")
      : "";
  };

  const renderBacklinks = (n: VaultNote) => {
    const backs = getBacklinks(n);
    const wordBacks = wordNotesBacklinkingNote(n);
    const total = backs.length + wordBacks.length;
    backlinksEl.innerHTML = `<div class="nb-section-label">Backlinks (${total})</div>${
      total
        ? `<div class="nb-backlinks-list">${backs
            .map(
              (item) =>
                `<button type="button" class="nb-backlink" data-vault-note="${escAttr(
                  item.id
                )}"><span class="nb-backlink-title">${esc(displayTitle(item))}</span><span class="nb-backlink-excerpt">${esc(
                  truncate(item.plainText, 70)
                )}</span></button>`
            )
            .join("")}${wordBacks
            .map((wn) => {
              const ref = formatWordNoteRef(wn);
              return `<button type="button" class="nb-backlink" data-vault-word-note="${escAttr(
                wn.id
              )}"><span class="nb-backlink-title">Palabra: ${esc(truncateWordText(wn.text, 30))}${
                ref ? ` · ${esc(ref)}` : ""
              }</span><span class="nb-backlink-excerpt">${esc(truncate(wn.body, 70))}</span></button>`;
            })
            .join("")}</div>`
        : `<p class="nb-empty-line">Sin backlinks.</p>`
    }`;
  };

  const updatePreview = async (n: VaultNote) => {
    const seq = ++previewSeq;
    const embedMap = await resolveEmbeds(n);
    if (seq !== previewSeq || disposed) return;
    const html = renderMarkdown(n.bodyMd, {
      linkHtml: (link) => wikilinkHtml(link),
      embedHtml: (link) => embedMap.get(link.raw) ?? embedUnavailable(`No se pudo resolver ${link.raw}`),
    });
    previewEl.innerHTML = html || `<p class="nb-empty-line">Sin contenido.</p>`;
    renderBacklinks(n);
  };

  const schedulePreview = () => {
    if (previewTimer) window.clearTimeout(previewTimer);
    previewTimer = window.setTimeout(() => {
      previewTimer = 0;
      const current = getVaultNote(currentId);
      if (current && previewOn) void updatePreview(current);
    }, 220);
  };

  const scheduleCurrentSave = () => {
    const title = titleInput.value;
    const ref = refInput.value;
    const bodyMd = ta.value;
    const saved = scheduleVaultNoteSave({ id: currentId, title, bodyMd, ref });
    headingEl.textContent = displayTitle(saved);
    renderEditorTags(saved);
    setStatus("Guardando…");
    if (saveStatusTimer) window.clearTimeout(saveStatusTimer);
    saveStatusTimer = window.setTimeout(() => {
      if (!disposed) setStatus("Guardado");
    }, 480);
    schedulePreview();
  };

  const flush = async (): Promise<void> => {
    await flushVault();
    if (!disposed) setStatus("Guardado");
  };

  const exportCurrentNote = async () => {
    await flush();
    const current = getVaultNote(currentId);
    if (!current) return;
    downloadTextFile(`${slugify(displayTitle(current))}.md`, exportNoteMarkdown(current));
    showToast("Nota exportada como .md");
  };

  const manualSave = async () => {
    scheduleCurrentSave();
    await flush();
    showToast("Nota guardada");
  };

  const toggleNoteVersion = async () => {
    await flushVault();
    const current = getVaultNote(currentId);
    if (!current || !current.verseKey) return;
    const targetVersion = current.versionId ? null : resolveVersion(state.currentVersionId)?.code || "RV1909";
    const targetId = targetVersion ? versionVerseNoteId(current.verseKey, targetVersion) : sharedVerseNoteId(current.verseKey);
    if (getVaultNote(targetId)) {
      host.openNote(targetId);
      showToast(targetVersion ? `Nota solo para ${targetVersion}` : "Nota compartida");
      return;
    }
    const copy = await saveVaultNoteNow({
      id: targetId,
      verseKey: current.verseKey,
      versionId: targetVersion,
      title: current.title,
      ref: current.ref,
      bodyMd: current.bodyMd,
      folderId: current.folderId ?? null,
    });
    host.openNote(copy.id);
    showToast(
      targetVersion
        ? `Copia creada: solo ${targetVersion}. La nota compartida se conserva.`
        : "Copia compartida creada. La nota de versión se conserva."
    );
  };

  const leave = async (): Promise<void> => {
    if (disposed) return;
    hideTrigger();
    await flushVault();
    const current = getVaultNote(currentId);
    if (current && !current.title.trim() && !current.bodyMd.trim() && !(current.ref || "").trim()) {
      await deleteVaultNote(currentId);
    }
    disposed = true;
    if (triggerTextarea === ta) triggerTextarea = null;
    host.onBack();
  };

  const handleWikilink = (el: Element) => {
    const type = el.getAttribute("data-link-type") || "";
    const key = el.getAttribute("data-link-key") || "";
    if (type === "ref") {
      const ref = parseRefTarget(key);
      if (!ref) return;
      void flushVault().then(() => host.openVerse(ref.book.file, ref.chapter, ref.verse));
      return;
    }
    if (type === "strong") {
      host.openStrong(canonicalStrongCode(key));
      return;
    }
    if (type === "version") {
      const v = resolveVersion(key);
      if (!v) {
        showToast(`Versión desconocida: ${key}`);
        return;
      }
      showToast(v.available ? `${v.code} · ${v.name}: disponible en Lectura` : `${v.code}: sin texto instalado en este dispositivo`);
      return;
    }
    if (type === "note") {
      const target = findNoteByTitle(key, currentId);
      if (target) host.openNote(target.id);
      else showToast(`No se encontró la nota «${key}».`);
    }
  };

  const openNoteMenu = (trigger: HTMLElement) => {
    const current = getVaultNote(currentId);
    openMenu({
      trigger,
      align: "right",
      items: [
        { label: "Guardar ahora", icon: "save", action: () => void manualSave() },
        { label: "Exportar .md", icon: "download", action: () => void exportCurrentNote() },
        {
          label: "Mover a carpeta",
          icon: "move",
          action: () =>
            openMoveDialog({
              currentFolderId: current?.folderId ?? null,
              onPick: async (folderId) => {
                await flushVault();
                await setVaultNoteFolder(currentId, folderId);
                showToast(folderId ? "Nota movida a la carpeta" : "Nota movida a la biblioteca");
              },
            }),
        },
        {
          label: "Duplicar",
          icon: "copy",
          action: () => {
            void (async () => {
              await flushVault();
              const copy = await duplicateVaultNote(currentId);
              if (copy) {
                showToast("Nota duplicada");
                host.openNote(copy.id);
              }
            })();
          },
        },
        {
          label: "Eliminar",
          icon: "trash",
          danger: true,
          action: () =>
            openDialog({
              title: "Eliminar nota",
              bodyHtml: `<p class="nb-dialog-text">¿Eliminar «${esc(displayTitle(current || note))}»? Esta acción no se puede deshacer.</p>`,
              confirmLabel: "Eliminar",
              danger: true,
              onConfirm: async () => {
                await deleteVaultNote(currentId);
                disposed = true;
                if (triggerTextarea === ta) triggerTextarea = null;
                showToast("Nota eliminada");
                host.onBack();
              },
            }),
        },
      ],
    });
  };

  const onInput = () => scheduleCurrentSave();
  titleInput.addEventListener("input", onInput);
  refInput.addEventListener("input", onInput);
  ta.addEventListener("input", () => {
    scheduleCurrentSave();
    evaluateTrigger();
  });
  ta.addEventListener("keyup", (e) => {
    if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) evaluateTrigger();
  });
  ta.addEventListener("click", () => evaluateTrigger());
  ta.addEventListener("keydown", (e) => {
    if (onTriggerKeydown(e)) return;
  });
  ta.addEventListener("focus", () => {
    triggerTextarea = ta;
  });

  root.addEventListener("click", (e) => {
    const target = e.target as Element;
    const backBtn = target.closest('[data-nb-action="note-back"]');
    if (backBtn) {
      void leave();
      return;
    }
    const actionEl = target.closest<HTMLElement>("[data-vault-action]");
    if (actionEl) {
      const action = actionEl.getAttribute("data-vault-action") || "";
      if (action === "save") {
        void manualSave();
      } else if (action === "toggle-preview") {
        previewOn = !previewOn;
        actionEl.setAttribute("aria-pressed", previewOn ? "true" : "false");
        previewEl.hidden = !previewOn;
        if (previewOn) {
          const current = getVaultNote(currentId);
          if (current) void updatePreview(current);
        }
      } else if (action === "note-menu") {
        openNoteMenu(actionEl);
      } else if (action === "toggle-version") {
        void toggleNoteVersion();
      }
      return;
    }
    const linkEl = target.closest("[data-link-type]");
    if (linkEl) {
      handleWikilink(linkEl);
      return;
    }
    const backlinkNote = target.closest<HTMLElement>("[data-vault-note]");
    if (backlinkNote) {
      const id = backlinkNote.getAttribute("data-vault-note");
      if (id) host.openNote(id);
      return;
    }
    const backlinkWord = target.closest<HTMLElement>("[data-vault-word-note]");
    if (backlinkWord) {
      const id = backlinkWord.getAttribute("data-vault-word-note");
      if (id) host.openWordNote(id);
    }
  });

  renderEditorTags(note);
  renderBacklinks(note);
  void updatePreview(note);
  if (opts.focus) {
    window.setTimeout(() => {
      if (note.title.trim()) ta.focus();
      else titleInput.focus();
    }, 40);
  }

  return { flush, leave };
}

/* ---------- Editor de nota de palabra ---------- */

export async function mountWordNoteEditor(
  container: HTMLElement,
  wordId: string,
  host: NoteEditorHost,
  opts: { focus?: boolean } = {}
): Promise<EditorHandle | null> {
  await ensureWordNotesLoaded();
  const note = getWordNote(wordId);
  if (!note) return null;
  let disposed = false;
  let wordSaveTimer = 0;

  const ref = formatWordNoteRef(note);
  const version = wordNoteVersionLabel(note.versionId);
  container.innerHTML = `<div class="nb-note-editor nb-word-editor" data-editor-word-id="${escAttr(note.id)}">
    <header class="nb-topbar nb-editor-topbar">
      <button type="button" class="nb-iconbtn" data-nb-action="word-back" aria-label="Volver a la biblioteca" title="Volver">${nbIcon(
        "back",
        22
      )}</button>
      <div class="nb-editor-title-wrap">
        <span class="nb-editor-doc-title">Nota de palabra</span>
        <span class="nb-save-state" id="vault-save-status">Guardado</span>
      </div>
      <div class="nb-editor-actions">
        <button type="button" class="nb-iconbtn" data-vault-action="save-word" aria-label="Guardar" title="Guardar">${nbIcon(
          "save",
          21
        )}</button>
        <button type="button" class="nb-iconbtn" data-vault-action="export-word" aria-label="Exportar .md" title="Exportar .md">${nbIcon(
          "download",
          21
        )}</button>
        <button type="button" class="nb-iconbtn nb-icon-danger" data-vault-action="delete-word" aria-label="Eliminar nota de palabra" title="Eliminar">${nbIcon(
          "trash",
          21
        )}</button>
      </div>
    </header>
    <div class="nb-editor-scroll" id="vault-scroll">
      <div class="nb-note-canvas">
        <div class="word-note-quote nb-word-quote">
          <span class="word-note-quote-text">«${esc(note.text)}»</span>
          <span class="word-note-quote-ref">${esc([ref, version].filter(Boolean).join(" · "))}</span>
        </div>
        <textarea id="vault-word-input" class="nb-note-textarea" spellcheck="false" placeholder="Escribe una nota…" aria-label="Nota de palabra">${esc(
          note.body
        )}</textarea>
      </div>
    </div>
  </div>`;

  const root = container.querySelector<HTMLElement>(".nb-note-editor")!;
  const ta = root.querySelector<HTMLTextAreaElement>("#vault-word-input")!;
  const statusEl = root.querySelector<HTMLElement>("#vault-save-status")!;

  const persistWordNoteEditor = async (id: string, body: string): Promise<void> => {
    const current = getWordNote(id);
    if (!current || !body.trim() || body === current.body) return;
    await saveWordNote({
      id: current.id,
      versionId: current.versionId,
      bookFile: current.bookFile,
      chapter: current.chapter,
      verse: current.verse,
      start: current.start,
      end: current.end,
      text: current.text,
      body,
    });
    emit("wordnotes:changed");
  };

  const flush = async (): Promise<void> => {
    if (disposed) return;
    if (wordSaveTimer) {
      window.clearTimeout(wordSaveTimer);
      wordSaveTimer = 0;
    }
    const current = getWordNote(wordId);
    if (!current) return;
    const value = ta.value;
    if (value.trim() && value !== current.body) await persistWordNoteEditor(wordId, value);
    statusEl.textContent = "Guardado";
  };

  const scheduleSave = () => {
    if (wordSaveTimer) window.clearTimeout(wordSaveTimer);
    statusEl.textContent = "Guardando…";
    wordSaveTimer = window.setTimeout(() => {
      wordSaveTimer = 0;
      if (disposed) return;
      const current = ta.value;
      if (!current.trim()) return;
      void persistWordNoteEditor(wordId, current).then(() => {
        if (!disposed) statusEl.textContent = "Guardado";
      });
    }, 350);
  };

  const leave = async (): Promise<void> => {
    if (disposed) return;
    if (wordSaveTimer) {
      window.clearTimeout(wordSaveTimer);
      wordSaveTimer = 0;
    }
    const current = getWordNote(wordId);
    if (current) {
      const value = ta.value;
      if (!value.trim()) {
        await deleteWordNote(wordId);
        emit("wordnotes:changed");
        showToast("Nota eliminada");
      } else if (value !== current.body) {
        await persistWordNoteEditor(wordId, value);
      }
    }
    disposed = true;
    host.onBack();
  };

  const exportCurrent = async () => {
    await flush();
    const current = getWordNote(wordId);
    if (!current) return;
    downloadTextFile(`${slugify(wordNoteTitle(current))}.md`, wordNoteExportMarkdown(current));
    showToast("Nota exportada como .md");
  };

  const manualSave = async () => {
    await flush();
    showToast("Nota guardada");
  };

  ta.addEventListener("input", scheduleSave);
  root.addEventListener("click", (e) => {
    const target = e.target as Element;
    if (target.closest('[data-nb-action="word-back"]')) {
      void leave();
      return;
    }
    const actionEl = target.closest<HTMLElement>("[data-vault-action]");
    if (!actionEl) return;
    const action = actionEl.getAttribute("data-vault-action") || "";
    if (action === "save-word") {
      void manualSave();
    } else if (action === "export-word") {
      void exportCurrent();
    } else if (action === "delete-word") {
      openDialog({
        title: "Eliminar nota de palabra",
        bodyHtml: `<p class="nb-dialog-text">¿Eliminar la nota de «${esc(truncateWordText(note.text, 40))}»? Esta acción no se puede deshacer.</p>`,
        confirmLabel: "Eliminar",
        danger: true,
        onConfirm: async () => {
          await deleteWordNote(wordId);
          emit("wordnotes:changed");
          disposed = true;
          showToast("Nota eliminada");
          host.onBack();
        },
      });
    }
  });

  if (opts.focus) {
    window.setTimeout(() => ta.focus(), 40);
  }
  void closeTopLayer;
  return { flush, leave };
}
