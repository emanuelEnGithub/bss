import { parseIndexReference } from "../core/rv1909Loader.ts";
import { toolById, renderMenu, saveNote } from "../core/tools.ts";
import { searchLexical, normalizeQuery, clearSearchCache } from "../core/search/lexical.ts";
import { openInterlinearSheet, openStrongSheet, openStrongByCode } from "../ui/interlinearSheet.ts";
import type { SheetHost, VerseContext } from "../ui/interlinearSheet.ts";
import { openCommentariesSheet } from "../ui/commentariesSheet.ts";
import { openCompareSheet } from "../ui/compareSheet.ts";
import { idbClearKv } from "../core/cache/idb.ts";
import { vaultView } from "../ui/vaultView.ts";
import { skeletonHtml } from "../ui/skeleton.ts";
import {
  createVaultNote,
  ensureVaultLoaded,
  flushVault,
  getVaultNote,
  listVaultNotes,
  scheduleVerseNoteSave,
  verseNoteId,
} from "../core/vault/store.ts";
import { refFromSegmentId } from "../core/vault/refs.ts";
import { state, type ViewName, CORPUS_TITLE } from "./state.ts";
import {
  escapeHtml,
  isDebug,
  byId,
  bookEntry,
  ensureBooks,
  chapterKey,
  loadChapter,
  ensureVersions,
  refForSegment,
} from "./data.ts";
import {
  getLastRead,
  lastReadLabel,
  dayKey,
  loadActivity,
  currentTheme,
  setTheme,
  changeFontSize,
} from "./prefs.ts";
import { openSheetView, closeSheet, getSheetToken, makeSheetHost } from "./sheet.ts";
import { showView } from "./router.ts";
import { registerView, registerAction, registerVerseAction, runAction } from "./registry.ts";
import { emit } from "./bus.ts";

const DAILY_VERSES = [
  { ref: "Juan 3:16", file: "43", chapter: 3, id: "10043003016", text: "Porque de tal manera amó Dios al mundo, que ha dado á su Hijo unigénito, para que todo aquel que en él cree, no se pierda, mas tenga vida eterna." },
  { ref: "Salmos 23:1", file: "19", chapter: 23, id: "10019023001", text: "JEHOVÁ es mi pastor; nada me faltará." },
  { ref: "Filipenses 4:13", file: "50", chapter: 4, id: "10050004013", text: "Todo lo puedo en Cristo que me fortalece." },
  { ref: "Romanos 8:28", file: "45", chapter: 8, id: "10045008028", text: "Y sabemos que á los que á Dios aman, todas las cosas les ayudan á bien, es á saber, á los que conforme al propósito son llamados." },
  { ref: "Proverbios 3:5", file: "20", chapter: 3, id: "10020003005", text: "Fíate de Jehová de todo tu corazón, y no estribes en tu prudencia." },
  { ref: "Isaías 41:10", file: "23", chapter: 41, id: "10023041010", text: "No temas, que yo soy contigo; no desmayes, que yo soy tu Dios que te esfuerzo: siempre te ayudaré, siempre te sustentaré con la diestra de mi justicia." },
  { ref: "Mateo 11:28", file: "40", chapter: 11, id: "10040011028", text: "Venid á mí todos los que estáis trabajados y cargados, que yo os haré descansar." },
  { ref: "Jeremías 29:11", file: "24", chapter: 29, id: "10024029011", text: "Porque yo sé los pensamientos que tengo acerca de vosotros, dice Jehová, pensamientos de paz, y no de mal, para daros el fin que esperáis." },
  { ref: "Salmos 119:105", file: "19", chapter: 119, id: "10019119105", text: "Lámpara es á mis pies tu palabra, y lumbrera á mi camino." },
];

/* ---------- HOME ---------- */

function heroVerse(): (typeof DAILY_VERSES)[number] {
  const day = Math.floor(Date.now() / 86400000);
  return DAILY_VERSES[day % DAILY_VERSES.length];
}

function last7Days(): { key: string; label: string; count: number; today: boolean }[] {
  const activity = loadActivity();
  const days: { key: string; label: string; count: number; today: boolean }[] = [];
  const labels = ["D", "L", "M", "X", "J", "V", "S"];
  const today = new Date();
  for (let i = 6; i >= 0; i--) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
    const key = dayKey(d);
    days.push({ key, label: labels[d.getDay()], count: Number(activity[key]) || 0, today: i === 0 });
  }
  return days;
}

function statsBarsHtml(): string {
  const days = last7Days();
  const max = Math.max(1, ...days.map((d) => d.count));
  return days
    .map((d) => {
      const h = d.count > 0 ? Math.max(10, Math.round((d.count / max) * 82)) : 4;
      const cls = d.count > 0 ? `stats-bar${d.today ? " today" : ""}` : "stats-bar empty";
      return `<div class="stats-bar-wrap" title="${d.key}: ${d.count}">
        <div class="${cls}" style="height:${h}%"></div>
        <div class="stats-day">${d.label}</div>
      </div>`;
    })
    .join("");
}

function statsTotal(): number {
  return last7Days().reduce((sum, d) => sum + d.count, 0);
}

function statsHtml(): string {
  const total = statsTotal();
  const note =
    total === 0
      ? `<div class="stats-empty-note">Aún no hay actividad. Abre un capítulo para empezar.</div>`
      : `<div class="stats-empty-note">${total} capítulo(s) abierto(s) en los últimos 7 días.</div>`;
  return `<div class="stats-chart">${statsBarsHtml()}</div>${note}`;
}

function renderHome(): void {
  const verse = heroVerse();
  const verseText = byId("hero-verse-text");
  const verseRef = byId("hero-verse-ref");
  if (verseText) verseText.textContent = verse.text;
  if (verseRef) verseRef.textContent = `${verse.ref} · ${CORPUS_TITLE}`;

  const lastSub = byId("home-last-sub");
  if (lastSub) lastSub.textContent = lastReadLabel();

  const chart = byId("home-stats-chart");
  if (chart) chart.innerHTML = statsBarsHtml();
  const note = byId("home-stats-note");
  if (note) {
    const total = statsTotal();
    note.textContent = total === 0 ? "Aún no hay actividad" : `${total} capítulo(s) en 7 días`;
  }
}

async function openLastRead(): Promise<void> {
  const last = getLastRead();
  if (!last) {
    openSheetView(
      "Última lectura",
      `<p class="sheet-placeholder">Todavía no hay lecturas guardadas en este dispositivo.</p>
       <button class="m3-btn btn-filled" data-nav="genesis">Abrir Génesis 1</button>`,
      {
        click: (e) => {
          if ((e.target as Element).closest('[data-nav="genesis"]')) {
            closeSheet();
            void runAction("reading:open", "01", 1);
          }
        },
      }
    );
    return;
  }
  await runAction("reading:open", last.file, last.chapter);
}

async function openRandomVerse(): Promise<void> {
  try {
    await ensureBooks();
    if (state.books.length === 0) return;
    const book = state.books[Math.floor(Math.random() * state.books.length)];
    const chapter = book.chapters[Math.floor(Math.random() * book.chapters.length)];
    const segments = await loadChapter(book.file, chapter);
    const seg = segments[Math.floor(Math.random() * segments.length)];
    showView("lectura");
    await runAction("reading:goToChapter", book.file, chapter, seg ? seg.id : null);
  } catch (err) {
    console.error(err);
    showToastSheet("Texto aleatorio", `<p class="sheet-placeholder">No se pudo abrir un texto aleatorio: ${escapeHtml(String((err as Error).message || err))}</p>`);
  }
}

function showToastSheet(title: string, html: string): void {
  openSheetView(title, html);
}

function initHome(): void {
  byId("home-account-btn")?.addEventListener("click", openAccountSheet);
  byId("home-settings-btn")?.addEventListener("click", openSettingsSheet);
  byId("home-last-btn")?.addEventListener("click", () => void openLastRead());
  byId("home-tools-btn")?.addEventListener("click", () => openToolsSheet("home"));
  byId("home-news-btn")?.addEventListener("click", openNewsSheet);
  byId("home-random-btn")?.addEventListener("click", () => void openRandomVerse());
  byId("home-notes-btn")?.addEventListener("click", () => void openNotesSheet());
  byId("home-chat-btn")?.addEventListener("click", openChatSheet);
  byId("hero-chat-btn")?.addEventListener("click", openChatSheet);
  byId("hero-read-btn")?.addEventListener("click", () => {
    const v = heroVerse();
    const parsed = parseIndexReference(v.id);
    void runAction("reading:open", v.file, v.chapter, parsed?.verse ?? v.id);
  });
}

function onToolSheetClick(e: MouseEvent): void {
  const vaultBtn = (e.target as Element).closest("[data-open-vault-note]");
  if (vaultBtn) {
    const segId = vaultBtn.getAttribute("data-open-vault-note");
    if (segId) void openVerseNoteInVault(segId);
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
    openSheetView(`Herramientas${ref ? ` — ${ref}` : ""}`, renderMenu(segmentId), { click: onToolSheetClick });
    return;
  }
  if (toolId === "buscador") {
    openSearchFrom(state.currentView);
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

const GENERAL_TOOLS: { key: string; label: string; short: string; ico: string }[] = [
  { key: "buscador", label: "Buscador", short: "RV1909", ico: "⌕" },
  { key: "comparar", label: "Comparar versiones", short: "Capítulo", ico: "⇄" },
  { key: "comentarios", label: "Comentarios", short: "Versículo", ico: "❝" },
  { key: "interlineal", label: "Interlineal", short: "Versículo", ico: "Aa" },
  { key: "strong", label: "Strong", short: "Versículo", ico: "G" },
  { key: "notas", label: "Notas", short: "Guardadas", ico: "✎" },
  { key: "vault", label: "Vault Obsidian", short: "Notas MD", ico: "◈" },
  { key: "estadisticas", label: "Estadísticas", short: "Actividad", ico: "▥" },
];

function openToolsSheet(source: "home" | "reading"): void {
  const seg = source === "reading" ? state.selectedSegmentId : null;
  const verseSection = seg
    ? `<div class="sheet-section-label">Versículo seleccionado</div>
       <div class="sheet-tool-list">${renderMenu(seg)}</div>`
    : `<p class="sheet-placeholder">Toca un versículo en Lectura para ver sus herramientas.</p>`;

  const general = GENERAL_TOOLS.map(
    (t) => `<button class="sheet-tool-btn" data-general="${t.key}">
      <span class="tool-ico" aria-hidden="true">${t.ico}</span>
      <span>${escapeHtml(t.label)}</span>
      <small>${escapeHtml(t.short)}</small>
    </button>`
  ).join("");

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
        if (key === "buscador") {
          openSearchFrom(state.currentView);
        } else if (key === "notas") {
          void openNotesSheet();
        } else if (key === "vault") {
          openVaultView();
        } else if (key === "estadisticas") {
          openStatsSheet();
        } else if (key === "comparar") {
          openCompareFromSelection();
        } else if (key === "comentarios" || key === "interlineal" || key === "strong") {
          if (state.selectedSegmentId || key === "strong") {
            openTool(key, state.selectedSegmentId || "");
          } else {
            const label = GENERAL_TOOLS.find((t) => t.key === key)?.label || key;
            openSheetView(
              label,
              `<p class="sheet-placeholder">Selecciona un versículo en la vista Lectura para usar ${escapeHtml(label)}.</p>`
            );
          }
        }
      },
    }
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
      if (key === "buscador") openSearchFrom(state.currentView);
      else if (key === "notas") void openNotesSheet();
      else if (key === "vault") openVaultView();
      else if (key === "ajustes") openSettingsSheet();
      else if (key === "diagnostico") openDiagSheet();
    },
  });
}


async function openNotesSheet(): Promise<void> {
  await ensureVaultLoaded();
  const notes = listVaultNotes();
  const html = `<div class="note-sheet-actions">
      <button type="button" class="m3-btn btn-filled" data-action="open-vault">Abrir Vault</button>
    </div>${
      notes.length
        ? `<div class="note-list">${notes
            .map(
              (n) => `<button type="button" class="note-item" data-open-vault-id="${escapeHtml(n.id)}">
            <div class="note-item-ref">${escapeHtml(n.ref || "Nota")}</div>
            <div class="note-item-text">${escapeHtml(n.plainText || n.bodyMd || "Nota vacía")}</div>
          </button>`
            )
            .join("")}</div>`
        : `<p class="sheet-placeholder">Aún no hay notas guardadas.</p>`
    }`;
  openSheetView("Notas", html, {
    click: (e) => {
      const target = e.target as Element;
      if (target.closest("[data-action='open-vault']")) {
        openVaultView();
        return;
      }
      const item = target.closest("[data-open-vault-id]");
      if (item) {
        const id = item.getAttribute("data-open-vault-id");
        if (id) {
          closeSheet();
          openVaultView(id);
        }
      }
    },
  });
}

function openVaultView(noteId?: string): void {
  showView("vault");
  if (noteId) vaultView.openNote(noteId);
}

function openStrongFromVault(code: string): void {
  openStrongByCode(makeSheetHost(), code);
}

async function openVerseNoteInVault(segmentId: string): Promise<void> {
  await ensureVaultLoaded();
  const ta = byId("sheet-body")?.querySelector<HTMLTextAreaElement>("textarea[data-segment-id]");
  if (ta) scheduleVerseNoteSave(segmentId, ta.value);
  await flushVault();
  let note = getVaultNote(verseNoteId(segmentId));
  if (!note) {
    const ref = refFromSegmentId(segmentId);
    note = await createVaultNote({ title: ref || segmentId, ref: ref || undefined, bodyMd: ta?.value || "" });
  }
  closeSheet();
  openVaultView(note.id);
}

function openStatsSheet(): void {
  const notes = listVaultNotes().length;
  const html = `${statsHtml()}
    <div class="sheet-section-label">Resumen</div>
    <div class="diag-list">
      <div class="diag-row"><span>Última lectura</span><span>${escapeHtml(lastReadLabel())}</span></div>
      <div class="diag-row"><span>Capítulos abiertos (7 días)</span><span>${statsTotal()}</span></div>
      <div class="diag-row"><span>Notas guardadas</span><span>${notes}</span></div>
      <div class="diag-row"><span>Capítulos en memoria</span><span>${state.chapterCache.size}</span></div>
    </div>`;
  openSheetView("Estadísticas", html);
}

function openNewsSheet(): void {
  const news = [
    { title: "Nuevo inicio tipo dashboard", body: "La pantalla principal reúne última lectura, herramientas, estadísticas y accesos rápidos." },
    { title: "Diseño Material You", body: "Nueva interfaz con superficies tonales, formas redondeadas y sin efectos de cristal." },
    { title: "Lectura con dock inferior", body: "Chat IA, capítulo anterior, herramientas, capítulo siguiente y ajustes siempre a mano." },
    { title: "Todo funciona offline", body: "Los textos RV1909 se cargan por capítulos y se guardan en caché local." },
  ];
  const html = news
    .map((n) => `<div class="news-item"><h4>${escapeHtml(n.title)}</h4><p>${escapeHtml(n.body)}</p></div>`)
    .join("");
  openSheetView("Noticias", html);
}

function openAccountSheet(): void {
  openSheetView(
    "Cuenta",
    `<p class="sheet-placeholder">Sesión local · sin inicio de sesión.</p>
     <div class="diag-list">
       <div class="diag-row"><span>Estado</span><span>Sin sesión</span></div>
       <div class="diag-row"><span>Última lectura</span><span>${escapeHtml(lastReadLabel())}</span></div>
       <div class="diag-row"><span>Datos</span><span>Solo en este dispositivo</span></div>
     </div>
     <p class="sheet-placeholder" style="margin-top:12px">Tus notas, estadísticas y ajustes se guardan en el almacenamiento local del navegador.</p>`
  );
}

function diagHtml(): string {
  const rows: [string, string][] = [
    ["Vista actual", state.currentView],
    ["Libros en índice", String(state.books.length)],
    ["Capítulos en memoria", String(state.chapterCache.size)],
    ["Buscador", state.searchResults.length ? `${state.searchResults.length} resultados` : state.searchQuery ? "sin resultados" : "inactivo"],
    ["Última lectura", lastReadLabel()],
    ["Tema", currentTheme()],
    ["Tamaño de letra", `${state.fontSize}px`],
    ["Notas guardadas", String(listVaultNotes().length)],
    ["Modo debug", isDebug() ? "?debug=1 activo" : "no"],
    ["Service Worker", "serviceWorker" in navigator ? (navigator.serviceWorker.controller ? "activo" : "disponible") : "no soportado"],
    ["IndexedDB", "indexedDB" in window ? "disponible" : "no soportado"],
  ];
  return `<div class="diag-list">${rows
    .map(([k, v]) => `<div class="diag-row"><span>${escapeHtml(k)}</span><span>${escapeHtml(v)}</span></div>`)
    .join("")}</div>`;
}

function openDiagSheet(): void {
  openSheetView("Diagnóstico", diagHtml());
}

async function clearCaches(): Promise<string> {
  const memCount = state.chapterCache.size;
  state.chapterCache.clear();
  clearSearchCache();
  // Solo se vacía la caché `kv`: las notas del vault (IndexedDB) no se borran.
  const kvCleared = await idbClearKv();
  return `Cachés limpiadas: ${kvCleared ? 1 : 0} almacén(es) de caché y ${memCount} capítulo(s) en memoria. Las notas del vault se conservan.`;
}

function openSettingsSheet(): void {
  const theme = currentTheme();
  const html = `
    <div class="setting-row">
      <div>
        <div class="setting-label">Tema</div>
        <div class="setting-desc">Oscuro por defecto</div>
      </div>
      <div class="segmented" role="group" aria-label="Tema">
        <button data-setting="theme" data-value="dark" class="${theme === "dark" ? "active" : ""}">Oscuro</button>
        <button data-setting="theme" data-value="light" class="${theme === "light" ? "active" : ""}">Claro</button>
      </div>
    </div>
    <div class="setting-row">
      <div>
        <div class="setting-label">Tamaño de letra</div>
        <div class="setting-desc">Texto de lectura</div>
      </div>
      <div class="stepper">
        <button data-font="dec" aria-label="Reducir letra">−</button>
        <span id="font-size-val">${state.fontSize} px</span>
        <button data-font="inc" aria-label="Aumentar letra">+</button>
      </div>
    </div>
    <div class="setting-row">
      <div>
        <div class="setting-label">Cachés</div>
        <div class="setting-desc">Datos temporales del buscador y de los capítulos</div>
      </div>
      <button class="m3-btn btn-tonal" data-action="clear-cache">Limpiar</button>
    </div>
    <div class="cache-status" id="cache-status"></div>
    <div class="sheet-section-label">Diagnóstico</div>
    ${diagHtml()}`;

  openSheetView("Configuración", html, {
    click: (e) => {
      const target = e.target as Element;
      const themeBtn = target.closest("[data-setting='theme']");
      if (themeBtn) {
        const value = themeBtn.getAttribute("data-value");
        if (value === "light" || value === "dark") {
          setTheme(value);
          openSettingsSheet();
        }
        return;
      }
      const fontBtn = target.closest("[data-font]");
      if (fontBtn) {
        changeFontSize(fontBtn.getAttribute("data-font") === "inc" ? 1 : -1);
        const val = byId("font-size-val");
        if (val) val.textContent = `${state.fontSize} px`;
        return;
      }
      const clearBtn = target.closest("[data-action='clear-cache']");
      if (clearBtn) {
        const status = byId("cache-status");
        if (status) status.textContent = "Limpiando…";
        void clearCaches().then((msg) => {
          const st = byId("cache-status");
          if (st) st.textContent = msg;
        });
      }
    },
  });
}

/* ---------- Chat IA (placeholder offline) ---------- */

function chatThreadHtml(): string {
  return state.chatMessages
    .map((m) => `<div class="chat-msg ${m.role}">${escapeHtml(m.text)}</div>`)
    .join("");
}

function sendChat(): void {
  const input = byId<HTMLInputElement>("chat-input");
  if (!input) return;
  const text = input.value.trim();
  if (!text) return;
  state.chatMessages.push({ role: "user", text });
  state.chatMessages.push({
    role: "assistant",
    text: "El Chat IA aún no está conectado.",
  });
  input.value = "";
  const thread = byId("chat-thread");
  if (thread) thread.innerHTML = chatThreadHtml();
  const body = byId("sheet-body");
  if (body) body.scrollTop = body.scrollHeight;
}

function openChatSheet(): void {
  const html = `
    <div class="chat-thread" id="chat-thread">${chatThreadHtml()}</div>
    <div class="chat-form">
      <input id="chat-input" type="text" placeholder="Escribe tu pregunta…" autocomplete="off" />
      <button class="m3-btn btn-filled" data-chat-send>Enviar</button>
    </div>`;
  openSheetView("Chat IA", html, {
    click: (e) => {
      if ((e.target as Element).closest("[data-chat-send]")) sendChat();
    },
    keydown: (e) => {
      if (e.key === "Enter" && (e.target as Element).id === "chat-input") {
        e.preventDefault();
        sendChat();
      }
    },
  });
}

/* ---------- Selector de libros y capítulos ---------- */

/* ---------- BUSCADOR ---------- */

function highlightMatch(text: string, query: string): string {
  const q = normalizeQuery(query);
  if (!q) return escapeHtml(text);
  const normText = normalizeQuery(text);
  const idx = normText.indexOf(q);
  if (idx < 0) return escapeHtml(text);

  const map: number[] = [];
  let norm = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const n = ch.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    if (/\s/.test(n)) {
      if (norm.length > 0 && norm[norm.length - 1] !== " ") {
        norm += " ";
        map.push(i);
      }
      continue;
    }
    for (let k = 0; k < n.length; k++) {
      norm += n[k];
      map.push(i);
    }
  }
  const startOrig = map[idx];
  const endOrig = map[idx + q.length - 1];
  if (startOrig === undefined || endOrig === undefined) return escapeHtml(text);
  const before = text.slice(0, startOrig);
  const match = text.slice(startOrig, endOrig + 1);
  const after = text.slice(endOrig + 1);
  return escapeHtml(before) + "<mark>" + escapeHtml(match) + "</mark>" + escapeHtml(after);
}

function renderSearchResults(): void {
  const resultsEl = byId("search-results");
  if (!resultsEl) return;

  const qn = normalizeQuery(state.searchQuery);
  if (qn.length < 2 || state.searchResults.length === 0) {
    resultsEl.innerHTML = "";
    return;
  }

  const shown = state.searchResults.slice(0, state.searchVisibleCount);
  let html = shown
    .map(
      (r) => `<button type="button" class="m3-card search-result" data-file="${r.bookFile}" data-chapter="${r.chapter}" data-segment="${r.id}">
      <span class="search-ref">${escapeHtml(r.ref)}</span>
      <span class="search-text">${highlightMatch(r.text, state.searchQuery)}</span>
    </button>`
    )
    .join("");

  if (state.searchVisibleCount < state.searchResults.length) {
    html += `<button id="search-more" class="m3-btn btn-tonal">Ver más</button>`;
  }

  resultsEl.innerHTML = html;
}

function onSearchResultsClick(e: MouseEvent): void {
  const target = e.target as Element;
  if (target.closest("#search-more")) {
    state.searchVisibleCount += 50;
    renderSearchResults();
    return;
  }
  const card = target.closest(".search-result");
  if (!card) return;
  const file = card.getAttribute("data-file");
  const chapter = parseInt(card.getAttribute("data-chapter") || "", 10);
  const segId = card.getAttribute("data-segment");
  if (file && Number.isFinite(chapter)) {
    void runAction("reading:navigate", file, chapter, segId || null);
  }
}

async function runSearch(): Promise<void> {
  const input = byId<HTMLInputElement>("search-input");
  const statusEl = byId("search-status");
  if (!input) return;
  state.searchQuery = input.value;
  const qn = normalizeQuery(state.searchQuery);

  if (state.searchAbortController) {
    state.searchAbortController.abort();
    state.searchAbortController = null;
  }
  state.searchResults = [];
  state.searchVisibleCount = 50;
  renderSearchResults();

  if (qn.length < 2) {
    if (statusEl) statusEl.textContent = qn.length === 0 ? "" : "Escribe al menos 2 caracteres.";
    return;
  }

  state.searchAbortController = new AbortController();
  const signal = state.searchAbortController.signal;
  if (statusEl) statusEl.textContent = "";
  const resultsEl = byId("search-results");
  if (resultsEl) resultsEl.innerHTML = skeletonHtml("search", 4);

  try {
    await searchLexical(state.searchQuery, {
      signal,
      onBatch: (results) => {
        if (signal.aborted) return;
        state.searchResults = results;
        renderSearchResults();
      },
    });
    if (statusEl && !signal.aborted) {
      if (state.searchResults.length === 0) statusEl.textContent = `Sin resultados para «${state.searchQuery}».`;
      else statusEl.textContent = `${state.searchResults.length} resultado(s)`;
    }
  } catch {
    if (!signal.aborted) {
      if (resultsEl) resultsEl.innerHTML = "";
      if (statusEl) statusEl.textContent = "No se pudo completar la búsqueda.";
    }
  }
}

function openSearchFrom(from: ViewName): void {
  state.searchReturnView = from === "buscador" ? "home" : from;
  closeSheet();
  showView("buscador");
}

function initSearch(): void {
  const input = byId<HTMLInputElement>("search-input");
  const btn = byId("search-btn");
  renderSearchResults();
  btn?.addEventListener("click", () => void runSearch());
  input?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void runSearch();
    }
  });
  byId("search-results")?.addEventListener("click", onSearchResultsClick);
  byId("search-back-btn")?.addEventListener("click", () => showView(state.searchReturnView));
}
/* ---------- Arranque legado (se vacía al migrar las features) ---------- */

function initLegacy(): void {
  registerView({ id: "home", onShow: renderHome });
  registerView({
    id: "buscador",
    onShow: () => {
      window.setTimeout(() => byId<HTMLInputElement>("search-input")?.focus(), 40);
    },
  });
  registerView({ id: "vault", onShow: () => vaultView.onShow(), onHide: () => vaultView.onHide() });

  registerVerseAction({ id: "comentarios", label: toolById("comentarios")?.label || "comentarios" });
  registerVerseAction({ id: "interlineal", label: toolById("interlineal")?.label || "interlineal" });
  registerAction("tools:open", (toolId: string, segmentId: string) => openTool(toolId, segmentId));
  registerAction("tools:openTools", (source: "home" | "reading") => openToolsSheet(source));
  registerAction("tools:readingMenu", () => openReadingMenuSheet());
  registerAction("home:chat", () => openChatSheet());
  registerAction("settings:open", () => openSettingsSheet());

  vaultView.init({
    onBack: () => showView("home"),
    openVerse: (file, chapter, verse) => {
      void runAction("reading:open", file, chapter, verse !== undefined ? verse : null);
    },
    openStrong: (code) => openStrongFromVault(code),
  });
  initHome();
  initSearch();

  window.addEventListener("pagehide", () => void flushVault());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") void flushVault();
  });
  void ensureVaultLoaded();
  void ensureVersions()
    .then(() => {
      emit("versions:loaded");
    })
    .catch(() => {});

  renderHome();
  void ensureBooks()
    .then(() => {
      if (state.currentView === "lectura" && !state.lecturaCargada) {
        state.lecturaCargada = true;
        void runAction("reading:load");
      }
    })
    .catch(() => {});
}

export { initLegacy };
