import { toolById, saveNote } from "../../core/tools.ts";
import { openInterlinearSheet, openStrongSheet, openStrongByCode } from "../../ui/interlinearSheet.ts";
import type { SheetHost, VerseContext } from "../../ui/interlinearSheet.ts";
import { openCommentariesSheet } from "../../ui/commentariesSheet.ts";
import { openCompareSheet } from "../../ui/compareSheet.ts";
import { skeletonHtml } from "../../ui/skeleton.ts";
import { icon } from "../../ui/icons.ts";
import {
  ensureVaultLoaded,
  getVerseNotes,
  getVaultNote,
  saveVaultNoteNow,
  sharedVerseNoteId,
  versionVerseNoteId,
} from "../../core/vault/store.ts";
import { state } from "../../app/state.ts";
import { escapeHtml, byId, bookEntry, chapterKey, refForSegment, verseNoteContext } from "../../app/data.ts";
import { openSheetView, closeSheet, getSheetToken, makeSheetHost } from "../../app/sheet.ts";
import {
  getGlobalTools,
  registerAction,
  registerGlobalTool,
  registerVerseAction,
  renderVerseMenu,
  registerVerseTool,
  runAction,
} from "../../app/registry.ts";
function onToolSheetClick(e: MouseEvent): void {
  const modeBtn = (e.target as Element).closest("[data-note-mode]");
  if (modeBtn) {
    const mode = modeBtn.getAttribute("data-note-mode");
    if (mode === "shared" || mode === "specific") switchNoteMode(mode);
    return;
  }
  const vaultBtn = (e.target as Element).closest("[data-open-vault-note]");
  if (vaultBtn) {
    const segId = vaultBtn.getAttribute("data-open-vault-note");
    if (segId) void runAction("vault:openVerseNote", segId);
    return;
  }
  const btn = (e.target as Element).closest("[data-tool]");
  if (!btn) return;
  const toolId = btn.getAttribute("data-tool");
  const segmentId = btn.getAttribute("data-segment-id") || state.selectedSegmentId;
  if (!toolId || !segmentId) return;
  openTool(toolId, segmentId);
}

function onNoteInput(e: Event): void {
  const ta = (e.target as Element).closest("textarea[data-segment-id]");
  if (!ta) return;
  const segmentId = ta.getAttribute("data-segment-id");
  if (!segmentId) return;
  saveNote(segmentId, (ta as HTMLTextAreaElement).value, verseNoteContext(segmentId));
}

/** Hoja Nota del versículo con chip Compartida / Solo <versión>. */
function openVerseNoteSheet(segmentId: string, prefer: "shared" | "specific" | null = null): void {
  const ref = refForSegment(segmentId);
  const tokenBefore = getSheetToken();
  void ensureVaultLoaded().then(() => {
    if (getSheetToken() !== tokenBefore) return;
    const ctx = verseNoteContext(segmentId);
    const { shared, specific } = getVerseNotes(segmentId, ctx);
    const versionId = ctx.versionId || "RV1909";
    const active: "shared" | "specific" =
      prefer === "shared" ? "shared" : prefer === "specific" ? (specific ? "specific" : "shared") : specific ? "specific" : "shared";
    const note = active === "specific" ? specific : shared;
    const chip = (mode: "shared" | "specific", label: string) =>
      `<button type="button" class="chip note-scope${active === mode ? " active" : ""}" data-note-mode="${mode}" aria-pressed="${
        active === mode ? "true" : "false"
      }">${escapeHtml(label)}</button>`;
    const html = `<div class="verse-note">
      <div class="note-scope-row" role="group" aria-label="Alcance de la nota">${chip("shared", "Compartida")}${chip(
        "specific",
        `Solo ${versionId}`
      )}</div>
      <textarea class="note-input" data-segment-id="${escapeHtml(segmentId)}" placeholder="Escribe una nota...">${escapeHtml(
        note?.bodyMd || ""
      )}</textarea>
      <div class="note-tool-actions">
        <button type="button" class="m3-btn btn-tonal" data-open-vault-note="${escapeHtml(segmentId)}">Abrir en Notas</button>
      </div>
    </div>`;
    openSheetView(`Nota${ref ? ` — ${ref}` : ""}`, html, { click: onToolSheetClick, input: onNoteInput });
  });
}

/** Cambia entre nota compartida y específica: crea la contraparte, nunca borra la otra. */
function switchNoteMode(next: "shared" | "specific"): void {
  const ta = byId("sheet-body")?.querySelector<HTMLTextAreaElement>("textarea[data-segment-id]");
  if (!ta) return;
  const segmentId = ta.getAttribute("data-segment-id") || "";
  const ctx = verseNoteContext(segmentId);
  if (!ctx.verseKey) return;
  const versionId = ctx.versionId || "RV1909";
  const targetId = next === "specific" ? versionVerseNoteId(ctx.verseKey, versionId) : sharedVerseNoteId(ctx.verseKey);
  if (getVaultNote(targetId)) {
    openVerseNoteSheet(segmentId, next);
    return;
  }
  const ref = refForSegment(segmentId);
  void saveVaultNoteNow({
    id: targetId,
    verseKey: ctx.verseKey,
    versionId: next === "specific" ? versionId : null,
    title: ref || segmentId,
    ref: ref || undefined,
    bodyMd: ta.value,
  }).then(() => openVerseNoteSheet(segmentId, next));
}

function openTool(toolId: string, segmentId: string): void {
  if (toolId === "menu") {
    const ref = refForSegment(segmentId);
    openSheetView(`Herramientas${ref ? ` — ${ref}` : ""}`, renderVerseMenu(segmentId), { click: onToolSheetClick });
    return;
  }
  if (toolId === "buscador") {
    runAction("search:open", state.currentView);
    return;
  }
  if (toolId === "nota-verso") {
    // La nota vive en IndexedDB; espera la carga antes de pintar el textarea.
    openVerseNoteSheet(segmentId);
    return;
  }
  if (toolId === "comparar") {
    openCompareFromSelection();
    return;
  }

  // Interlineal, Strong y Comentarios: datos reales bajo demanda.
  const key =
    state.selectedBookFile && state.selectedChapter !== null ? chapterKey(state.selectedBookFile, state.selectedChapter) : "";
  const seg = segmentId && key ? state.chapterCache.get(key)?.find((s) => s.id === segmentId) : undefined;
  const verseCtx: VerseContext | null =
    seg && state.selectedBookFile && state.selectedChapter !== null
      ? { bookFile: state.selectedBookFile, chapter: state.selectedChapter, verse: seg.number, ref: seg.ref }
      : null;
  const host = makeSheetHost();

  if (verseCtx && toolId === "comentarios") {
    void openCommentariesSheet(host, verseCtx);
    return;
  }
  if (verseCtx && toolId === "interlineal") {
    void openInterlinearSheet(host, verseCtx);
    return;
  }
  if (toolId === "strong") {
    const ctx: VerseContext = verseCtx || { bookFile: "", chapter: 0, verse: 0, ref: "" };
    void openStrongSheet(host, ctx);
    return;
  }

  const tool = toolById(toolId);
  if (!tool) return;
  const ref = refForSegment(segmentId);
  openSheetView(`${tool.label}${ref ? ` — ${ref}` : ""}`, tool.render(segmentId), {
    click: onToolSheetClick,
    input: onNoteInput,
  });
}

/** Abre el comparador con el capítulo visible en Lectura. */
function openCompareFromSelection(): void {
  if (!state.selectedBookFile || state.selectedChapter === null) {
    openSheetView(
      "Comparar versiones",
      `<p class="sheet-placeholder">Abre un capítulo en Lectura para comparar versiones.</p>`
    );
    return;
  }
  const ref = `${bookEntry(state.selectedBookFile)?.bookName || "Capítulo"} ${state.selectedChapter}`;
  void openCompareSheet(
    makeSheetHost(),
    { bookFile: state.selectedBookFile, chapter: state.selectedChapter, ref },
    state.currentVersionId
  );
}

function openToolsSheet(source: "home" | "reading"): void {
  const seg = source === "reading" ? state.selectedSegmentId : null;
  const verseSection = seg
    ? `<div class="sheet-section-label">Versículo seleccionado</div>
       <div class="sheet-tool-list">${renderVerseMenu(seg)}</div>`
    : `<p class="sheet-placeholder">Toca un versículo en Lectura para ver sus herramientas.</p>`;

  const general = getGlobalTools()
    .map(
      (t) => `<button class="sheet-tool-btn" data-general="${t.key}">
      <span class="tool-ico" aria-hidden="true">${icon(t.ico)}</span>
      <span>${escapeHtml(t.label)}</span>
    </button>`
    )
    .join("");

  openSheetView(
    "Herramientas",
    `${verseSection}
     <div class="sheet-section-label">Herramientas generales</div>
     <div class="sheet-tool-list">${general}</div>`,
    {
      click: (e) => {
        const toolBtn = (e.target as Element).closest("[data-tool]");
        if (toolBtn) {
          const id = toolBtn.getAttribute("data-tool");
          const sid = toolBtn.getAttribute("data-segment-id") || state.selectedSegmentId;
          if (id && sid) openTool(id, sid);
          return;
        }
        const gen = (e.target as Element).closest("[data-general]");
        if (!gen) return;
        const key = gen.getAttribute("data-general");
        const tool = getGlobalTools().find((t) => t.key === key);
        tool?.open();
      },
    }
  );
}

function openVerseTool(key: string): void {
  if (state.selectedSegmentId || key === "strong") {
    openTool(key, state.selectedSegmentId || "");
    return;
  }
  const label = toolById(key)?.label || key;
  openSheetView(
    label,
    `<p class="sheet-placeholder">Selecciona un versículo en la vista Lectura para usar ${escapeHtml(label)}.</p>`
  );
}

export function register(): void {
  const icons: Record<string, string> = {
    comentarios: "chat_bubble",
    interlineal: "translate",
    "nota-verso": "edit",
    similares: "link",
    comparar: "swap_horiz",
    strong: "format_quote",
  };
  for (const id of ["comentarios", "interlineal"]) {
    registerVerseAction({ id, label: toolById(id)?.label || id, ico: icons[id] });
  }
  for (const id of ["nota-verso", "similares", "comparar", "strong"]) {
    registerVerseTool({ id, label: toolById(id)?.label || id, ico: icons[id] });
  }
  registerGlobalTool({
    key: "comparar",
    label: "Comparar versiones",
    short: "Capítulo",
    ico: "swap_horiz",
    open: () => openCompareFromSelection(),
  });
  registerGlobalTool({
    key: "comentarios",
    label: "Comentarios",
    short: "Versículo",
    ico: "chat_bubble",
    open: () => openVerseTool("comentarios"),
  });
  registerGlobalTool({
    key: "interlineal",
    label: "Interlineal",
    short: "Versículo",
    ico: "translate",
    open: () => openVerseTool("interlineal"),
  });
  registerGlobalTool({
    key: "strong",
    label: "Strong",
    short: "Versículo",
    ico: "format_quote",
    open: () => openVerseTool("strong"),
  });
  registerAction("tools:open", (toolId: string, segmentId: string) => openTool(toolId, segmentId));
  registerAction("tools:openTools", (source: "home" | "reading") => openToolsSheet(source));
  registerAction("tools:strongByCode", (code: string) => openStrongByCode(makeSheetHost(), code));
}
