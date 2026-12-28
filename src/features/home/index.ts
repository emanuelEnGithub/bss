import { parseIndexReference } from "../../core/rv1909Loader.ts";
import { listVaultNotes } from "../../core/vault/store.ts";
import { state, CORPUS_TITLE } from "../../app/state.ts";
import { escapeHtml, byId, ensureBooks, loadChapter } from "../../app/data.ts";
import { getLastRead, lastReadLabel, dayKey, loadActivity } from "../../app/prefs.ts";
import { openSheetView, closeSheet } from "../../app/sheet.ts";
import { showView } from "../../app/router.ts";
import {
  registerAction,
  registerGlobalTool,
  registerInit,
  registerView,
  runAction,
} from "../../app/registry.ts";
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
  byId("home-settings-btn")?.addEventListener("click", () => runAction("settings:open"));
  byId("home-last-btn")?.addEventListener("click", () => void openLastRead());
  byId("home-tools-btn")?.addEventListener("click", () => runAction("tools:openTools", "home"));
  byId("home-news-btn")?.addEventListener("click", openNewsSheet);
  byId("home-random-btn")?.addEventListener("click", () => void openRandomVerse());
  byId("home-notes-btn")?.addEventListener("click", () => void runAction("vault:open"));
  byId("home-chat-btn")?.addEventListener("click", openChatSheet);
  byId("hero-chat-btn")?.addEventListener("click", openChatSheet);
  byId("hero-read-btn")?.addEventListener("click", () => {
    const v = heroVerse();
    const parsed = parseIndexReference(v.id);
    void runAction("reading:open", v.file, v.chapter, parsed?.verse ?? v.id);
  });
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
export function register(): void {
  registerView({ id: "home", onShow: renderHome });
  registerAction("home:render", () => renderHome());
  registerAction("home:chat", () => openChatSheet());
  registerGlobalTool({
    key: "estadisticas",
    label: "Estadísticas",
    short: "Actividad",
    ico: "bar_chart",
    open: () => openStatsSheet(),
  });
  registerInit(initHome);
}
