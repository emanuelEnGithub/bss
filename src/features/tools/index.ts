import { toolById, saveNote } from "../../core/tools.ts";
import { openInterlinearSheet, openStrongSheet, openStrongByCode } from "../../ui/interlinearSheet.ts";
import type { SheetHost, VerseContext } from "../../ui/interlinearSheet.ts";
import { openCommentariesSheet } from "../../ui/commentariesSheet.ts";
import { openCompareSheet } from "../../ui/compareSheet.ts";
import { skeletonHtml } from "../../ui/skeleton.ts";
import { ensureVaultLoaded } from "../../core/vault/store.ts";
import { state } from "../../app/state.ts";
import { escapeHtml, isDebug, byId, bookEntry, chapterKey, refForSegment } from "../../app/data.ts";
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
  saveNote(segmentId, (ta as HTMLTextAreaElement).value);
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
  if (toolId === "notas") {
    // La nota vive en el vault (IndexedDB); espera la carga antes de pintar el textarea.
    const ref = refForSegment(segmentId);
    const tokenBefore = getSheetToken();
    void ensureVaultLoaded().then(() => {
      if (getSheetToken() !== tokenBefore) return;
      const tool = toolById("notas");
      if (!tool) return;
      openSheetView(`Notas${ref ? ` — ${ref}` : ""}`, tool.render(segmentId), {
        click: onToolSheetClick,
        input: onNoteInput,
      });
    });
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

function openReadingMenuSheet(): void {
  const items = [
    { key: "buscador", label: "Buscador", ico: "⌕" },
    { key: "notas", label: "Notas", ico: "✎" },
    { key: "vault", label: "Vault", ico: "◈" },
    { key: "ajustes", label: "Ajustes", ico: "⚙" },
    ...(isDebug() ? [{ key: "diagnostico", label: "Diagnóstico", ico: "◈" }] : []),
  ];
  const html = `<div class="sheet-tool-list">${items
    .map(
      (i) => `<button class="sheet-tool-btn" data-sheet-nav="${i.key}">
        <span class="tool-ico" aria-hidden="true">${i.ico}</span><span>${escapeHtml(i.label)}</span>
      </button>`
    )
    .join("")}</div>`;
  openSheetView("Opciones", html, {
    click: (e) => {
      const btn = (e.target as Element).closest("[data-sheet-nav]");
      if (!btn) return;
      const key = btn.getAttribute("data-sheet-nav");
      if (key === "buscador") runAction("search:open", state.currentView);
      else if (key === "notas") void runAction("vault:notesSheet");
      else if (key === "vault") runAction("vault:open");
      else if (key === "ajustes") runAction("settings:open");
      else if (key === "diagnostico") runAction("settings:diag");
    },
  });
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
      <span class="tool-ico" aria-hidden="true">${t.ico}</span>
      <span>${escapeHtml(t.label)}</span>
      <small>${escapeHtml(t.short)}</small>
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
  for (const id of ["comentarios", "interlineal"]) {
    registerVerseAction({ id, label: toolById(id)?.label || id });
  }
  for (const id of ["notas", "similares", "comparar", "strong"]) {
    registerVerseTool({ id, label: toolById(id)?.label || id });
  }
  registerGlobalTool({
    key: "comparar",
    label: "Comparar versiones",
    short: "Capítulo",
    ico: "⇄",
    open: () => openCompareFromSelection(),
  });
  registerGlobalTool({
    key: "comentarios",
    label: "Comentarios",
    short: "Versículo",
    ico: "❝",
    open: () => openVerseTool("comentarios"),
  });
  registerGlobalTool({
    key: "interlineal",
    label: "Interlineal",
    short: "Versículo",
    ico: "Aa",
    open: () => openVerseTool("interlineal"),
  });
  registerGlobalTool({
    key: "strong",
    label: "Strong",
    short: "Versículo",
    ico: "G",
    open: () => openVerseTool("strong"),
  });
  registerAction("tools:open", (toolId: string, segmentId: string) => openTool(toolId, segmentId));
  registerAction("tools:openTools", (source: "home" | "reading") => openToolsSheet(source));
  registerAction("tools:readingMenu", () => openReadingMenuSheet());
  registerAction("tools:strongByCode", (code: string) => openStrongByCode(makeSheetHost(), code));
}
