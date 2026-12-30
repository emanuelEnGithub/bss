import { parseIndexReference } from "../../core/rv1909Loader.ts";
import { formatDayShort, todayKey } from "../../core/readingPlans.ts";
import {
  ensureReadingPlansLoaded,
  getHomePlanSummary,
  isReadingPlansLoaded,
  resumePlan,
} from "../../core/readingPlanStore.ts";
import { formatDuration, type HomeSummary } from "../../core/readingStats.ts";
import { getHomeSummary, onStatsChanged } from "../../core/readingStatsService.ts";
import { state, CORPUS_TITLE } from "../../app/state.ts";
import { escapeHtml, byId, ensureBooks, loadChapter } from "../../app/data.ts";
import { on } from "../../app/bus.ts";
import { getLastRead, lastReadLabel, dayKey, loadActivity } from "../../app/prefs.ts";
import { openSheetView, closeSheet } from "../../app/sheet.ts";
import { showView } from "../../app/router.ts";
import { icon } from "../../ui/icons.ts";
import { openDrawer } from "../../ui/drawer.ts";
import {
  hasAction,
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

/* ---------- ESTADÍSTICAS DE HOY (core/readingStatsService) ---------- */

let homeStatsToken = 0;

function homeStatsTodayHtml(summary: HomeSummary): string {
  const parts: string[] = [];
  if (!summary.hasData) {
    parts.push(`<p class="home-stats-empty">Aún no hay actividad de lectura</p>`);
  } else {
    const plansText =
      summary.activePlansPercent !== null
        ? `${summary.activePlansPercent}%`
        : summary.plansProgress.length > 0
          ? "0%"
          : "Sin planes";
    const plansSub =
      summary.activePlansTotal > 0
        ? `${summary.activePlansDone} de ${summary.activePlansTotal} lecturas`
        : summary.plansProgress.length > 0
          ? "Plan sin lecturas"
          : "Crea un plan de lectura";
    const timeSub = summary.studyMs > 0 ? `Estudio: ${formatDuration(summary.studyMs)}` : `Racha: ${summary.streakDays} día(s)`;
    parts.push(`<div class="home-stats-grid">
      <div class="home-stat"><span class="home-stat-label">Tiempo de lectura hoy</span><span class="home-stat-value">${escapeHtml(formatDuration(summary.readingMs))}</span><span class="home-stat-sub">${escapeHtml(timeSub)}</span></div>
      <div class="home-stat"><span class="home-stat-label">Racha / días activos</span><span class="home-stat-value">${summary.streakDays} día(s)</span><span class="home-stat-sub">${summary.activeDays7} día(s) activos en 7 días</span></div>
      <div class="home-stat"><span class="home-stat-label">Versículos expuestos hoy</span><span class="home-stat-value">${summary.versesExposed}</span><span class="home-stat-sub">Texto visible (estimado)</span></div>
      <div class="home-stat"><span class="home-stat-label">Planes activos</span><span class="home-stat-value">${escapeHtml(plansText)}</span><span class="home-stat-sub">${escapeHtml(plansSub)}</span></div>
    </div>`);
  }
  if (!summary.hasData && summary.plansProgress.length > 0) {
    const p = summary.plansProgress[0];
    const extra = summary.plansProgress.length > 1 ? ` (+${summary.plansProgress.length - 1})` : "";
    parts.push(
      `<p class="home-stats-empty">Plan activo: ${escapeHtml(p.name)}${escapeHtml(extra)} · ${p.done} de ${p.total} lecturas (${p.percent}%)</p>`
    );
  }
  return parts.join("");
}

async function renderHomeStats(): Promise<void> {
  const token = ++homeStatsToken;
  const el = byId("home-stats-today");
  if (!el) return;
  try {
    const summary = await getHomeSummary(new Date());
    if (token !== homeStatsToken) return;
    el.innerHTML = homeStatsTodayHtml(summary);
  } catch {
    if (token !== homeStatsToken) return;
    el.innerHTML = `<p class="home-stats-empty">No se pudieron cargar las estadísticas.</p>`;
  }
}

/* ---------- ESTADO DEL DETECTOR ---------- */

type DetectorState = "READING" | "IDLE" | "STUDYING" | "INACTIVE";

interface DetectorStatus {
  state: DetectorState;
  since?: number;
  sessionId?: string | null;
  active?: boolean;
}

const DETECTOR_META: Record<DetectorState, { label: string; ico: string }> = {
  READING: { label: "Leyendo", ico: "chrome_reader_mode" },
  IDLE: { label: "En pausa", ico: "timer" },
  STUDYING: { label: "Estudiando", ico: "edit_note" },
  INACTIVE: { label: "Inactivo", ico: "history" },
};

let detectorStatus: DetectorStatus = { state: "INACTIVE" };

function isDetectorState(value: unknown): value is DetectorState {
  return value === "READING" || value === "IDLE" || value === "STUDYING" || value === "INACTIVE";
}

function parseDetectorPayload(payload: unknown): Partial<DetectorStatus> {
  if (!payload || typeof payload !== "object") return {};
  const p = payload as Record<string, unknown>;
  const out: Partial<DetectorStatus> = {};
  if (isDetectorState(p.state)) out.state = p.state;
  if (typeof p.since === "number" && Number.isFinite(p.since)) out.since = p.since;
  if (typeof p.sessionId === "string" || p.sessionId === null) out.sessionId = p.sessionId as string | null;
  if (typeof p.active === "boolean") out.active = p.active;
  return out;
}

function readDetectorStatus(): DetectorStatus {
  if (!hasAction("reading:detectorStatus")) return { state: "INACTIVE" };
  try {
    const parsed = parseDetectorPayload(runAction("reading:detectorStatus"));
    return {
      state: parsed.state ?? "INACTIVE",
      since: parsed.since,
      sessionId: parsed.sessionId ?? null,
      active: parsed.active === true,
    };
  } catch {
    return { state: "INACTIVE" };
  }
}

function syncDetector(): void {
  detectorStatus = readDetectorStatus();
}

function renderDetectorUi(): void {
  const chip = byId("home-detector-chip");
  if (chip) {
    const meta = DETECTOR_META[detectorStatus.state];
    chip.className = `home-detector-chip is-${detectorStatus.state.toLowerCase()}`;
    chip.setAttribute("aria-label", `Estado del detector: ${meta.label}`);
    chip.innerHTML = `${icon(meta.ico, { size: 18 })}<span>${meta.label}</span>`;
  }
  const banner = byId("home-session-banner");
  if (!banner) return;
  const sessionActive = detectorStatus.active === true || !!detectorStatus.sessionId;
  if (sessionActive) {
    banner.hidden = false;
    banner.innerHTML = `<span class="home-session-text">Sesión de lectura en curso</span>
      <button type="button" class="home-session-btn is-primary" data-session-action="view">Ver</button>
      <button type="button" class="home-session-btn" data-session-action="close">Cerrar</button>`;
  } else {
    banner.hidden = true;
    banner.innerHTML = "";
  }
}

function applyDetectorEvent(payload: unknown): void {
  const parsed = parseDetectorPayload(payload);
  if (hasAction("reading:detectorStatus")) {
    const fresh = readDetectorStatus();
    detectorStatus = { ...fresh, ...parsed, state: parsed.state ?? fresh.state };
  } else {
    detectorStatus = { ...detectorStatus, ...parsed };
  }
  renderDetectorUi();
}

function openEndSessionConfirm(): void {
  openSheetView(
    "Cerrar sesión de lectura",
    `<p class="sheet-placeholder">¿Cerrar la sesión de lectura en curso? Se guardará la actividad registrada hasta ahora.</p>
     <div class="home-session-sheet-actions">
       <button type="button" class="m3-btn btn-tonal" data-session-confirm="cancel">Cancelar</button>
       <button type="button" class="m3-btn btn-filled" data-session-confirm="end">Cerrar sesión</button>
     </div>`,
    {
      click: (e) => {
        const btn = (e.target as Element).closest<HTMLElement>("[data-session-confirm]");
        if (!btn) return;
        if (btn.getAttribute("data-session-confirm") === "end") {
          if (hasAction("reading:endSession")) runAction("reading:endSession");
          closeSheet();
          syncDetector();
          renderDetectorUi();
          void renderHomeStats();
        } else {
          closeSheet();
        }
      },
    }
  );
}

function renderHomePlanCard(): void {
  const host = byId("home-plan-section");
  if (!host) return;
  if (!isReadingPlansLoaded()) {
    host.innerHTML = `<article class="m3-card home-plan-card is-loading" id="home-plan-card" aria-busy="true">
      <div class="home-plan-head">
        <span class="home-plan-ico">${icon("event_note")}</span>
        <div class="home-plan-headtext">
          <span class="home-plan-eyebrow">Plan de lectura</span>
          <h3 id="home-plan-title">Planes de lectura</h3>
        </div>
      </div>
      <div class="home-plan-progress" id="home-plan-progress">Cargando planes…</div>
      <p class="home-plan-next" id="home-plan-next"></p>
      <div class="home-plan-actions"><button type="button" class="m3-btn btn-filled" id="home-plan-cta" data-plan-action="open" disabled>Continuar plan</button></div>
      <div id="home-plan-overdue" hidden></div>
    </article>`;
    return;
  }
  const summary = getHomePlanSummary();
  const today = todayKey();
  const active = summary.activePlan;
  if (active) {
    const next = summary.nextItem;
    let nextText = "Todas las lecturas completadas";
    if (next) {
      if (next.date < today) nextText = `Atrasada: ${next.label} (${formatDayShort(next.date)})`;
      else if (next.date === today) nextText = `Hoy: ${next.label}`;
      else nextText = `Próxima: ${next.label} (${formatDayShort(next.date)})`;
    } else if (summary.total === 0) {
      nextText = "Sin lecturas programadas";
    }
    const overdueBtn =
      summary.overdueCount > 0
        ? `<button type="button" class="home-plan-overdue" id="home-plan-overdue" data-plan-action="overdue" data-plan-id="${escapeHtml(active.id)}">${icon("info", { size: 16 })}<span>Tienes ${summary.overdueCount} ${summary.overdueCount === 1 ? "lectura atrasada" : "lecturas atrasadas"}</span></button>`
        : `<div id="home-plan-overdue" hidden></div>`;
    host.innerHTML = `<article class="m3-card home-plan-card" id="home-plan-card">
      <div class="home-plan-head">
        <span class="home-plan-ico">${icon("event_note")}</span>
        <div class="home-plan-headtext">
          <span class="home-plan-eyebrow">Plan de lectura · Activo</span>
          <h3 id="home-plan-title">${escapeHtml(active.name)}</h3>
        </div>
        <span class="plan-badge plan-badge-active">Activo</span>
      </div>
      <div class="home-plan-progress-wrap">
        <div class="plan-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${summary.percent}" aria-label="Progreso del plan ${escapeHtml(active.name)}"><div class="plan-progress-bar" style="width:${summary.percent}%"></div></div>
        <div class="home-plan-progress" id="home-plan-progress">${summary.done} de ${summary.total} lecturas · ${summary.percent}%</div>
      </div>
      <p class="home-plan-next" id="home-plan-next">${escapeHtml(nextText)}</p>
      <div class="home-plan-actions">
        <button type="button" class="m3-btn btn-filled" id="home-plan-cta" data-plan-action="open" data-plan-id="${escapeHtml(active.id)}">Continuar plan</button>
        ${overdueBtn}
      </div>
    </article>`;
    return;
  }
  const paused = summary.pausedPlan;
  const progressText = paused
    ? `Tienes un plan en pausa: ${paused.name} · ${summary.done} de ${summary.total} lecturas`
    : "Organiza tus lecturas por días y sigue tu progreso.";
  const nextText = paused
    ? "Puedes reanudarlo o crear un plan nuevo."
    : "Aún no tienes planes de lectura.";
  host.innerHTML = `<article class="m3-card home-plan-card" id="home-plan-card">
    <div class="home-plan-head">
      <span class="home-plan-ico">${icon("event_note")}</span>
      <div class="home-plan-headtext">
        <span class="home-plan-eyebrow">Plan de lectura</span>
        <h3 id="home-plan-title">Planes de lectura</h3>
      </div>
      ${paused ? `<span class="plan-badge plan-badge-paused">En pausa</span>` : ""}
    </div>
    <div class="home-plan-progress-wrap">
      ${paused ? `<div class="plan-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${summary.percent}" aria-label="Progreso del plan en pausa"><div class="plan-progress-bar" style="width:${summary.percent}%"></div></div>` : ""}
      <div class="home-plan-progress" id="home-plan-progress">${escapeHtml(progressText)}</div>
    </div>
    <p class="home-plan-next" id="home-plan-next">${escapeHtml(nextText)}</p>
    <div class="home-plan-actions">
      <button type="button" class="m3-btn btn-filled" id="home-plan-cta" data-plan-action="create">Crear plan de lectura</button>
      ${paused ? `<button type="button" class="m3-btn btn-tonal" id="home-plan-resume" data-plan-action="resume" data-plan-id="${escapeHtml(paused.id)}">Reanudar plan</button>` : ""}
    </div>
    <div id="home-plan-overdue" hidden></div>
  </article>`;
}

function initHomePlanCard(): void {
  byId("home-plan-section")?.addEventListener("click", (e) => {
    const target = e.target as Element;
    const el = target.closest<HTMLElement>("[data-plan-action]");
    if (!el || el.hasAttribute("disabled")) return;
    const action = el.getAttribute("data-plan-action");
    const planId = el.getAttribute("data-plan-id") || undefined;
    if (action === "create") {
      if (hasAction("plans:open")) runAction("plans:open", { create: true });
      return;
    }
    if (action === "open") {
      if (hasAction("plans:open")) runAction("plans:open", planId ? { planId } : {});
      return;
    }
    if (action === "overdue") {
      if (hasAction("plans:open")) runAction("plans:open", planId ? { planId, focus: "overdue" } : { focus: "overdue" });
      return;
    }
    if (action === "resume" && planId) {
      void resumePlan(planId).catch((err) => console.error(err));
    }
  });
  on("plans:changed", () => {
    if (state.currentView === "home") renderHomePlanCard();
  });
  on("view:changed", (payload) => {
    const evt = payload as { to?: string } | undefined;
    if (evt?.to === "home") renderHomePlanCard();
  });
  on("reading:session-updated", () => {
    if (state.currentView === "home") renderHomePlanCard();
  });
  void ensureReadingPlansLoaded()
    .then(() => {
      if (state.currentView === "home") renderHomePlanCard();
    })
    .catch(() => {});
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
  renderHomePlanCard();

  syncDetector();
  renderDetectorUi();
  void renderHomeStats();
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
    // Número de versículo (no id): los ids cambian entre versiones.
    await runAction("reading:goToChapter", book.file, chapter, seg ? seg.number : null);
  } catch (err) {
    console.error(err);
    showToastSheet("Texto aleatorio", `<p class="sheet-placeholder">No se pudo abrir un texto aleatorio: ${escapeHtml(String((err as Error).message || err))}</p>`);
  }
}

function showToastSheet(title: string, html: string): void {
  openSheetView(title, html);
}

function initHome(): void {
  byId("home-menu-btn")?.addEventListener("click", () => openDrawer());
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
    void runAction("reading:open", v.file, v.chapter, parsed?.verse ?? null);
  });
  initHomePlanCard();
  byId("home-stats-open")?.addEventListener("click", () => showView("stats"));
  byId("home-session-banner")?.addEventListener("click", (e) => {
    const btn = (e.target as Element).closest<HTMLElement>("[data-session-action]");
    if (!btn) return;
    const action = btn.getAttribute("data-session-action");
    if (action === "view") showView("stats");
    else if (action === "close") openEndSessionConfirm();
  });
  on("reading:detector-state", (payload) => applyDetectorEvent(payload));
  on("reading:session-updated", () => {
    syncDetector();
    renderDetectorUi();
    void renderHomeStats();
  });
  on("plans:changed", () => {
    void renderHomeStats();
  });
  on("view:changed", (payload) => {
    const to = (payload as { to?: string } | undefined)?.to;
    if (to === "home") {
      syncDetector();
      renderDetectorUi();
      void renderHomeStats();
    }
  });
  onStatsChanged(() => {
    if (state.currentView === "home") {
      syncDetector();
      renderDetectorUi();
      void renderHomeStats();
    }
  });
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

function openChatSheet(): void {
  // Sin API conectada: no se simula conversación, solo se indica que está próximamente.
  const html = `
    <div class="chat-soon" role="status">
      <span class="soon-badge">Próximamente</span>
      <p class="sheet-placeholder">El Chat IA estará disponible cuando se conecte la API.</p>
    </div>`;
  openSheetView("Chat IA", html);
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
    open: () => showView("stats"),
  });
  registerInit(initHome);
}
