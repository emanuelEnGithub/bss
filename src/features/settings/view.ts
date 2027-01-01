/**
 * Pantalla de Configuración (vista `config`): raíz con secciones, buscador
 * global offline, subsecciones con tarjetas M3 y confirmaciones.
 */
import creditsRaw from "../../../CREDITS.md?raw";
import licenseRaw from "../../../LICENSE?raw";
import { byId, escapeHtml, isDebug } from "../../app/data.ts";
import { closeLayerFromUi, layerStack, pushLayer, registerLayerCloser } from "../../app/history.ts";
import { runAction } from "../../app/registry.ts";
import { showView } from "../../app/router.ts";
import { closeSheet, openSheetView } from "../../app/sheet.ts";
import { state } from "../../app/state.ts";
import { idbClearKv } from "../../core/cache/idb.ts";
import { APP_NAME, APP_VERSION } from "../../core/appInfo.ts";
import { clearSearchCache } from "../../core/search/lexical.ts";
import { preferences, type PrefKey, type PrefSection } from "../../core/preferences.ts";
import { icon } from "../../ui/icons.ts";
import { applyVisualPreferences } from "./apply.ts";
import { exportBackup, startBackupImport } from "./backup.ts";

export type ConfigSectionId = "appearance" | "study" | "plans" | "accessibility" | "app";

interface Choice {
  value: string | number;
  label: string;
}

interface OptionDef {
  kind: "segmented" | "toggle" | "stepper";
  key: PrefKey;
  label: string;
  desc: string;
  keywords?: string;
  choices?: Choice[];
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  dependsOn?: PrefKey;
}

interface ActionItem {
  id: string;
  label: string;
  desc: string;
  danger?: boolean;
  group?: string;
  buttonLabel?: string;
}

interface GroupDef {
  kind: "group";
  title: string;
}

type SectionEntry = OptionDef | GroupDef;

interface SectionDef {
  id: ConfigSectionId;
  title: string;
  desc: string;
  icon: string;
  prefSections: PrefSection[];
  entries: SectionEntry[];
  actions?: ActionItem[];
}

const SECTIONS: SectionDef[] = [
  {
    id: "appearance",
    title: "Apariencia",
    desc: "Tema, tipografía y movimiento de la interfaz",
    icon: "palette",
    prefSections: ["appearance"],
    entries: [
      {
        kind: "segmented",
        key: "appearance.theme",
        label: "Tema",
        desc: "Oscuro, claro o el que use el sistema",
        keywords: "color modo oscuro claro automatico",
        choices: [
          { value: "dark", label: "Oscuro" },
          { value: "light", label: "Claro" },
          { value: "system", label: "Automático" },
        ],
      },
      {
        kind: "segmented",
        key: "appearance.uiFont",
        label: "Tipografía de interfaz",
        desc: "Familia de letra para textos y controles",
        keywords: "fuente letra dm sans instrument serif",
        choices: [
          { value: "dmsans", label: "DM Sans" },
          { value: "serif", label: "Instrument Serif" },
        ],
      },
      {
        kind: "segmented",
        key: "appearance.density",
        label: "Densidad de interfaz",
        desc: "Espaciado general de tarjetas y controles",
        keywords: "compacta comoda espaciado",
        choices: [
          { value: "comfortable", label: "Cómoda" },
          { value: "compact", label: "Compacta" },
        ],
      },
      {
        kind: "toggle",
        key: "appearance.animations",
        label: "Animaciones",
        desc: "Transiciones y efectos visuales de la interfaz",
        keywords: "movimiento transiciones",
      },
    ],
  },
  {
    id: "study",
    title: "Estudio bíblico",
    desc: "Presentación de las herramientas de estudio",
    icon: "menu_book",
    prefSections: ["study"],
    entries: [
      {
        kind: "segmented",
        key: "study.textSize",
        label: "Tamaño del texto en herramientas",
        desc: "Interlineal, Strong y Comentarios",
        keywords: "interlineal strong comentarios letra grande",
        choices: [
          { value: "normal", label: "Normal" },
          { value: "large", label: "Grande" },
        ],
      },
      {
        kind: "toggle",
        key: "study.compactSheets",
        label: "Hojas de estudio compactas",
        desc: "Reduce el relleno y el espaciado de las hojas de herramientas",
        keywords: "compacto espaciado relleno",
      },
      {
        kind: "toggle",
        key: "study.crossrefsVisible",
        label: "Referencias cruzadas",
        desc: "Muestra el bloque de referencias al seleccionar un versículo",
        keywords: "referencias xref",
      },
    ],
  },
  {
    id: "plans",
    title: "Planes y estadísticas",
    desc: "Calendario, detección de lectura y módulos de estadísticas",
    icon: "event_note",
    prefSections: ["plans", "reading", "stats"],
    entries: [
      { kind: "group", title: "Planes de lectura" },
      {
        kind: "segmented",
        key: "plans.firstDayOfWeek",
        label: "Primer día de la semana",
        desc: "Orden de las columnas del calendario mensual",
        keywords: "calendario lunes domingo semana",
        choices: [
          { value: 1, label: "Lunes" },
          { value: 0, label: "Domingo" },
        ],
      },
      { kind: "group", title: "Detección de lectura" },
      {
        kind: "toggle",
        key: "reading.detectorEnabled",
        label: "Detección automática",
        desc: "Registra sesiones de lectura mientras lees",
        keywords: "detector sesiones automatico",
      },
      {
        kind: "stepper",
        key: "reading.detectorWindowSec",
        label: "Ventana de evaluación",
        desc: "Periodo móvil para estimar la velocidad de lectura",
        keywords: "ventana segundos detector",
        min: 10,
        max: 120,
        step: 5,
        unit: "s",
        dependsOn: "reading.detectorEnabled",
      },
      {
        kind: "stepper",
        key: "reading.detectorMinExposureMs",
        label: "Exposición mínima",
        desc: "Tiempo visible de un versículo para contarlo como leído",
        keywords: "exposicion umbral detector",
        min: 500,
        max: 5000,
        step: 250,
        unit: "ms",
        dependsOn: "reading.detectorEnabled",
      },
      {
        kind: "stepper",
        key: "reading.detectorInactivitySec",
        label: "Inactividad para salir de lectura",
        desc: "Tiempo sin actividad antes de dejar de contar como lectura",
        keywords: "inactividad detector umbral",
        min: 15,
        max: 180,
        step: 5,
        unit: "s",
        dependsOn: "reading.detectorEnabled",
      },
      { kind: "group", title: "Estadísticas" },
      {
        kind: "segmented",
        key: "stats.defaultPeriod",
        label: "Periodo por defecto",
        desc: "Periodo seleccionado al abrir Estadísticas",
        keywords: "estadisticas periodo hoy semana mes",
        choices: [
          { value: "today", label: "Hoy" },
          { value: "7d", label: "7 días" },
          { value: "30d", label: "30 días" },
          { value: "month", label: "Mes" },
          { value: "all", label: "Todo" },
        ],
      },
      {
        kind: "toggle",
        key: "stats.showIndicators",
        label: "Indicadores",
        desc: "Tarjetas de métricas en Estadísticas",
        keywords: "estadisticas metricas tarjetas",
      },
      {
        kind: "toggle",
        key: "stats.showDistribution",
        label: "Distribución lectura / estudio",
        desc: "Reparto del tiempo entre lectura y estudio",
        keywords: "estadisticas distribucion",
      },
      {
        kind: "toggle",
        key: "stats.showDailyChart",
        label: "Gráfico diario",
        desc: "Actividad lectora por día",
        keywords: "estadisticas grafico barras",
      },
      {
        kind: "toggle",
        key: "stats.showCalendar",
        label: "Calendario de actividad",
        desc: "Intensidad estimada por día",
        keywords: "estadisticas calendario mapa",
      },
      {
        kind: "toggle",
        key: "stats.showPlans",
        label: "Progreso de planes",
        desc: "Tarjeta de planes activos dentro de Estadísticas",
        keywords: "estadisticas planes",
      },
      {
        kind: "toggle",
        key: "stats.showBooks",
        label: "Libros y capítulos",
        desc: "Resumen de libros y capítulos recorridos",
        keywords: "estadisticas libros capitulos",
      },
    ],
  },
  {
    id: "accessibility",
    title: "Accesibilidad",
    desc: "Escala, contraste, movimiento y legibilidad",
    icon: "chrome_reader_mode",
    prefSections: ["accessibility"],
    entries: [
      {
        kind: "segmented",
        key: "accessibility.scale",
        label: "Escalado de interfaz",
        desc: "Aumenta el tamaño base de toda la interfaz",
        keywords: "escala zoom tamano interfaz",
        choices: [
          { value: 90, label: "90 %" },
          { value: 100, label: "100 %" },
          { value: 110, label: "110 %" },
          { value: 120, label: "120 %" },
          { value: 130, label: "130 %" },
        ],
      },
      {
        kind: "segmented",
        key: "accessibility.contrast",
        label: "Contraste alto",
        desc: "Refuerza el contraste entre texto y fondo",
        keywords: "contraste accesibilidad vision",
        choices: [
          { value: "normal", label: "Normal" },
          { value: "high", label: "Alto" },
        ],
      },
      {
        kind: "toggle",
        key: "accessibility.reduceMotion",
        label: "Reducir movimiento",
        desc: "Desactiva animaciones y transiciones",
        keywords: "movimiento animaciones",
      },
      {
        kind: "segmented",
        key: "accessibility.lineHeight",
        label: "Interlineado de lectura",
        desc: "Espaciado entre líneas del texto de los versículos",
        keywords: "interlineado espaciado lineas legibilidad",
        choices: [
          { value: "normal", label: "Normal" },
          { value: "relaxed", label: "Amplio" },
        ],
      },
      {
        kind: "stepper",
        key: "accessibility.readingFontSize",
        label: "Tamaño de texto de lectura",
        desc: "Tamaño de los versículos en la vista Lectura",
        keywords: "letra lectura tamano fuente",
        min: 14,
        max: 26,
        step: 1,
        unit: "px",
      },
    ],
  },
  {
    id: "app",
    title: "Aplicación",
    desc: "Inicio, formato de fecha, información y mantenimiento",
    icon: "settings",
    prefSections: ["app"],
    entries: [
      {
        kind: "segmented",
        key: "app.dateFormat",
        label: "Formato de fecha",
        desc: "Cómo se muestran las fechas en planes y estadísticas",
        keywords: "fecha formato iso corto",
        choices: [
          { value: "short", label: "Corto" },
          { value: "iso", label: "ISO" },
        ],
      },
      {
        kind: "segmented",
        key: "app.startScreen",
        label: "Pantalla inicial",
        desc: "Vista que se abre al iniciar la aplicación",
        keywords: "inicio pantalla inicial arranque",
        choices: [
          { value: "home", label: "Inicio" },
          { value: "lectura", label: "Lectura" },
        ],
      },
    ],
    actions: [
      {
        id: "backup-export",
        label: "Copia de seguridad",
        desc: "Exporta notas, resaltados, planes, sesiones, marcas y preferencias en un único archivo JSON",
        group: "Datos",
        buttonLabel: "Exportar",
      },
      {
        id: "backup-import",
        label: "Restaurar copia de seguridad",
        desc: "Importa un archivo JSON con vista previa y modo fusionar o reemplazar",
        group: "Datos",
        buttonLabel: "Restaurar",
      },
      { id: "licenses", label: "Licencias y atribuciones", desc: "Créditos de datos, iconos y licencia del proyecto" },
      { id: "diag", label: "Diagnóstico", desc: "Estado interno de la aplicación (?debug=1)" },
      { id: "clear-cache", label: "Limpiar cachés", desc: "Datos temporales del buscador y de los capítulos" },
      { id: "reset-section", label: "Restablecer esta sección", desc: "Vuelve a los valores predeterminados de Aplicación", danger: true },
      { id: "reset-all", label: "Restablecer todas las preferencias", desc: "Vuelve a los valores predeterminados de Configuración", danger: true },
    ],
  },
];

let activeSection: ConfigSectionId | null = null;
let query = "";
let initialized = false;

function sectionById(id: string | null): SectionDef | undefined {
  return SECTIONS.find((s) => s.id === id);
}

function optionsOf(section: SectionDef): OptionDef[] {
  return section.entries.filter((e): e is OptionDef => e.kind !== "group");
}

function allOptions(): { section: SectionDef; option: OptionDef }[] {
  return SECTIONS.flatMap((section) => optionsOf(section).map((option) => ({ section, option })));
}

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function matches(option: OptionDef, section: SectionDef, needle: string): boolean {
  const haystack = normalizeText(`${option.label} ${option.desc} ${option.keywords || ""} ${section.title}`);
  return haystack.includes(needle);
}

function controlHtml(option: OptionDef): string {
  const value = preferences.get(option.key);
  const disabled = option.dependsOn ? !preferences.get(option.dependsOn) : false;
  const key = escapeHtml(option.key);
  if (option.kind === "segmented") {
    const buttons = (option.choices || [])
      .map((choice) => {
        const active = String(value) === String(choice.value);
        return `<button type="button" class="config-seg-btn${active ? " is-active" : ""}" data-pref-key="${key}" data-pref-value="${escapeHtml(
          String(choice.value)
        )}" aria-pressed="${active}">${escapeHtml(choice.label)}</button>`;
      })
      .join("");
    return `<div class="config-segmented" role="group" aria-label="${escapeHtml(option.label)}">${buttons}</div>`;
  }
  if (option.kind === "toggle") {
    const checked = Boolean(value);
    return `<button type="button" class="config-switch${checked ? " is-on" : ""}" role="switch" aria-checked="${checked}" aria-label="${escapeHtml(
      option.label
    )}" data-pref-toggle="${key}"><span class="config-switch-thumb"></span></button>`;
  }
  return `<div class="config-stepper${disabled ? " is-disabled" : ""}">
    <button type="button" class="config-step-btn" data-pref-step="-1" data-pref-key="${key}" aria-label="Reducir ${escapeHtml(
      option.label
    )}" ${disabled ? "disabled" : ""}>${icon("remove", { size: 20 })}</button>
    <span class="config-step-val" data-pref-display="${key}">${escapeHtml(String(value))}${escapeHtml(option.unit || "")}</span>
    <button type="button" class="config-step-btn" data-pref-step="1" data-pref-key="${key}" aria-label="Aumentar ${escapeHtml(
      option.label
    )}" ${disabled ? "disabled" : ""}>${icon("add", { size: 20 })}</button>
  </div>`;
}

function optionHtml(option: OptionDef, showSectionLabel?: string): string {
  const section = showSectionLabel ? `<div class="config-option-section">${escapeHtml(showSectionLabel)}</div>` : "";
  return `<article class="config-option" data-option-key="${escapeHtml(option.key)}">
    ${section}
    <div class="config-option-text">
      <div class="config-option-label">${escapeHtml(option.label)}</div>
      <div class="config-option-desc">${escapeHtml(option.desc)}</div>
    </div>
    ${controlHtml(option)}
  </article>`;
}

function actionRowHtml(action: ActionItem): string {
  return `<article class="config-option config-action${action.danger ? " is-danger" : ""}">
    <div class="config-option-text">
      <div class="config-option-label">${escapeHtml(action.label)}</div>
      <div class="config-option-desc">${escapeHtml(action.desc)}</div>
    </div>
    <button type="button" class="m3-btn ${action.danger ? "btn-text config-danger-btn" : "btn-tonal"}" data-config-action="${escapeHtml(
      action.id
    )}">${escapeHtml(
      action.buttonLabel ?? (action.danger ? "Restablecer" : action.id === "clear-cache" ? "Limpiar" : "Abrir")
    )}</button>
  </article>`;
}

function sectionCardHtml(section: SectionDef): string {
  const count = optionsOf(section).length;
  return `<button type="button" class="m3-card config-section-card" data-config-section="${section.id}">
    <span class="config-section-ico">${icon(section.icon, { size: 24 })}</span>
    <span class="config-section-text">
      <span class="config-section-title">${escapeHtml(section.title)}</span>
      <span class="config-section-desc">${escapeHtml(section.desc)}</span>
      <span class="config-section-count">${count} ${count === 1 ? "opción" : "opciones"}</span>
    </span>
    <span class="config-section-chevron">${icon("chevron_right", { size: 24 })}</span>
  </button>`;
}

function rootHtml(): string {
  return `<div class="config-root">
    <p class="config-intro">Ajustes de apariencia, estudio, planes, accesibilidad y aplicación. Todo se guarda en este dispositivo.</p>
    <div class="config-section-list">${SECTIONS.map(sectionCardHtml).join("")}</div>
  </div>`;
}

function sectionHtml(section: SectionDef): string {
  const parts: string[] = [];
  let currentGroup = "";
  const options = new Map(optionsOf(section).map((o) => [o.key, o]));
  for (const entry of section.entries) {
    if (entry.kind === "group") {
      currentGroup = entry.title;
      parts.push(`<h3 class="config-group-title">${escapeHtml(entry.title)}</h3>`);
    } else {
      void currentGroup;
      parts.push(optionHtml(entry));
    }
  }
  void options;
  if (section.id === "app") {
    parts.push(`<article class="config-option config-info-row">
      <div class="config-option-text">
        <div class="config-option-label">Versión</div>
        <div class="config-option-desc">${escapeHtml(APP_NAME)}</div>
      </div>
      <span class="config-version-val" id="config-version">${escapeHtml(APP_VERSION)}</span>
    </article>`);
  }
  const actions = (section.actions || []).filter((a) => a.id !== "diag" || isDebug());
  if (actions.length) {
    let currentGroup = "";
    for (const action of actions) {
      const group = action.group || "Información y mantenimiento";
      if (group !== currentGroup) {
        currentGroup = group;
        parts.push(`<h3 class="config-group-title">${escapeHtml(group)}</h3>`);
      }
      parts.push(actionRowHtml(action));
    }
    if (actions.some((a) => a.id === "clear-cache")) {
      parts.push(`<div class="config-cache-status" id="config-cache-status" role="status" aria-live="polite"></div>`);
    }
  }
  if (section.id !== "app") {
    parts.push(`<div class="config-section-footer">
      <button type="button" class="m3-btn btn-text config-danger-btn" data-config-action="reset-section">Restablecer sección</button>
    </div>`);
  }
  return `<div class="config-section-body" data-active-section="${section.id}">
    <h3 class="config-section-heading">${escapeHtml(section.title)}</h3>
    <p class="config-section-sub">${escapeHtml(section.desc)}</p>
    ${parts.join("")}
  </div>`;
}

function searchHtml(needle: string): string {
  const matchesList = allOptions().filter(({ section, option }) => matches(option, section, needle));
  if (matchesList.length === 0) {
    return `<div class="config-empty" role="status">
      <span class="config-empty-ico">${icon("search", { size: 28 })}</span>
      <p>Sin resultados para «${escapeHtml(query.trim())}».</p>
      <p class="config-empty-hint">Prueba con tema, contraste, calendario, periodo o detección.</p>
    </div>`;
  }
  const grouped = new Map<string, string[]>();
  for (const { section, option } of matchesList) {
    const list = grouped.get(section.title) || [];
    list.push(optionHtml(option, section.title));
    grouped.set(section.title, list);
  }
  return `<div class="config-search-results">${[...grouped.entries()]
    .map(([title, items]) => `<h3 class="config-group-title">${escapeHtml(title)}</h3>${items.join("")}`)
    .join("")}</div>`;
}

function syncConfigChrome(): void {
  const section = sectionById(activeSection);
  const title = byId("config-title");
  if (title) title.textContent = section ? section.title : "Configuración";
  const back = byId("config-back-btn");
  if (back) back.hidden = !section;
}

export function renderConfigContent(): void {
  const content = byId("config-content");
  if (!content) return;
  const needle = normalizeText(query.trim());
  if (needle.length > 0) {
    content.innerHTML = searchHtml(needle);
    syncConfigChrome();
    return;
  }
  const section = sectionById(activeSection);
  content.innerHTML = section ? sectionHtml(section) : rootHtml();
  syncConfigChrome();
}

function openResetConfirm(scope: "all" | ConfigSectionId): void {
  const section = scope === "all" ? undefined : sectionById(scope);
  const label = scope === "all" ? "todas las preferencias" : `las preferencias de ${section?.title || "esta sección"}`;
  const html = `<p class="sheet-placeholder">Se restablecerán ${escapeHtml(
    label
  )} a sus valores predeterminados. Tus notas, planes y sesiones de lectura no se ven afectados.</p>
  <div class="config-confirm-actions">
    <button type="button" class="m3-btn btn-tonal" data-config-confirm="cancel">Cancelar</button>
    <button type="button" class="m3-btn btn-filled" data-config-confirm="${scope}">Restablecer</button>
  </div>`;
  openSheetView(
    "Restablecer preferencias",
    html,
    {
      click: (e) => {
        const btn = (e.target as Element).closest<HTMLElement>("[data-config-confirm]");
        if (!btn) return;
        const value = btn.getAttribute("data-config-confirm");
        if (value === "cancel") {
          closeSheet();
          return;
        }
        if (value === "all") {
          preferences.resetAll();
        } else {
          const target = sectionById(value);
          if (target) {
            for (const prefSection of target.prefSections) preferences.resetSection(prefSection);
          }
        }
        applyVisualPreferences();
        closeSheet();
        renderConfigContent();
      },
    },
    { size: "compact" }
  );
}

function openClearCacheConfirm(): void {
  const html = `<p class="sheet-placeholder">Se vaciarán los datos temporales del buscador y de los capítulos en memoria y la caché local. Tus notas, planes, sesiones de lectura y marcas de capítulo no se ven afectados.</p>
  <div class="config-confirm-actions">
    <button type="button" class="m3-btn btn-tonal" data-config-confirm="cancel">Cancelar</button>
    <button type="button" class="m3-btn btn-filled" data-config-confirm="clear-cache">Limpiar</button>
  </div>`;
  openSheetView(
    "Limpiar cachés",
    html,
    {
      click: (e) => {
        const btn = (e.target as Element).closest<HTMLElement>("[data-config-confirm]");
        if (!btn) return;
        const value = btn.getAttribute("data-config-confirm");
        if (value === "cancel") {
          closeSheet();
          return;
        }
        closeSheet();
        const status = byId("config-cache-status");
        if (status) status.textContent = "Limpiando…";
        void clearCaches().then((msg) => {
          const st = byId("config-cache-status");
          if (st) st.textContent = msg;
        });
      },
    },
    { size: "compact" }
  );
}

function openLicensesSheet(): void {
  const html = `<div class="config-licenses">
    <p class="sheet-placeholder">Licencia del proyecto (LICENSE) y créditos de datos y recursos (CREDITS.md).</p>
    <h4 class="config-group-title">Licencia</h4>
    <pre class="config-license-text">${escapeHtml(licenseRaw)}</pre>
    <h4 class="config-group-title">Créditos y atribuciones</h4>
    <pre class="config-license-text">${escapeHtml(creditsRaw)}</pre>
  </div>`;
  openSheetView("Licencias y atribuciones", html, undefined, { size: "wide" });
}

async function clearCaches(): Promise<string> {
  const memCount = state.chapterCache.size;
  state.chapterCache.clear();
  clearSearchCache();
  const kvCleared = await idbClearKv();
  return `Cachés limpiadas: ${kvCleared ? 1 : 0} almacén(es) de caché y ${memCount} capítulo(s) en memoria. Las notas del vault y las marcas de capítulo se conservan.`;
}

function onConfigClick(e: MouseEvent): void {
  const target = e.target as Element;
  const sectionBtn = target.closest<HTMLElement>("[data-config-section]");
  if (sectionBtn) {
    const id = sectionBtn.getAttribute("data-config-section") as ConfigSectionId | null;
    if (!id || !sectionById(id)) return;
    activeSection = id;
    query = "";
    const input = byId<HTMLInputElement>("config-search-input");
    if (input) input.value = "";
    pushLayer("config", id);
    renderConfigContent();
    const scroll = byId("config-scroll");
    if (scroll) scroll.scrollTop = 0;
    return;
  }
  const segBtn = target.closest<HTMLElement>("[data-pref-key][data-pref-value]");
  if (segBtn) {
    const key = segBtn.getAttribute("data-pref-key") as PrefKey | null;
    const raw = segBtn.getAttribute("data-pref-value");
    if (!key || raw === null) return;
    const option = allOptions().find(({ option: o }) => o.key === key)?.option;
    const value = option?.choices?.find((c) => String(c.value) === raw)?.value ?? raw;
    preferences.set(key, value);
    return;
  }
  const toggleBtn = target.closest<HTMLElement>("[data-pref-toggle]");
  if (toggleBtn) {
    const key = toggleBtn.getAttribute("data-pref-toggle") as PrefKey | null;
    if (!key) return;
    preferences.set(key, !preferences.get(key));
    return;
  }
  const stepBtn = target.closest<HTMLElement>("[data-pref-step]");
  if (stepBtn) {
    const key = stepBtn.getAttribute("data-pref-key") as PrefKey | null;
    const dir = Number(stepBtn.getAttribute("data-pref-step")) || 0;
    const def = allOptions().find(({ option: o }) => o.key === key)?.option;
    if (!key || !def || def.kind !== "stepper") return;
    const step = def.step || 1;
    const min = def.min ?? 0;
    const max = def.max ?? Number.MAX_SAFE_INTEGER;
    const current = Number(preferences.get(key));
    const next = Math.max(min, Math.min(max, current + dir * step));
    if (next !== current) preferences.set(key, next);
    return;
  }
  const actionBtn = target.closest<HTMLElement>("[data-config-action]");
  if (actionBtn) {
    const action = actionBtn.getAttribute("data-config-action");
    if (action === "backup-export") {
      void exportBackup();
    } else if (action === "backup-import") {
      startBackupImport(() => renderConfigContent());
    } else if (action === "licenses") {
      openLicensesSheet();
    } else if (action === "diag") {
      runAction("settings:diag");
    } else if (action === "clear-cache") {
      openClearCacheConfirm();
    } else if (action === "reset-all") {
      openResetConfirm("all");
    } else if (action === "reset-section") {
      const section = sectionById(activeSection);
      if (section) openResetConfirm(section.id);
    }
  }
}

function backFromConfig(): void {
  if (activeSection) {
    closeLayerFromUi("config");
    handleConfigLayerBack();
    return;
  }
  if (layerStack.peek()?.layer === "view") {
    history.back();
    return;
  }
  showView("home");
}

/** Llamado por el historial cuando el botón atrás consume una capa `config`. */
export function handleConfigLayerBack(): void {
  if (activeSection) {
    activeSection = null;
    renderConfigContent();
    const scroll = byId("config-scroll");
    if (scroll) scroll.scrollTop = 0;
  }
}

export function showConfigView(): void {
  if (!initialized) return;
  renderConfigContent();
  syncConfigChrome();
}

export function hideConfigView(): void {
  // Al salir de la vista se vuelve a la raíz para la siguiente apertura.
  activeSection = null;
  query = "";
  const input = byId<HTMLInputElement>("config-search-input");
  if (input) input.value = "";
}

export function initConfigView(): void {
  if (initialized) return;
  initialized = true;
  byId("config-back-btn")?.addEventListener("click", () => backFromConfig());
  byId("config-home-btn")?.addEventListener("click", () => showView("home"));
  byId("config-search-btn")?.addEventListener("click", () => runAction("search:open", "config"));
  const content = byId("config-content");
  content?.addEventListener("click", (e) => onConfigClick(e));
  const input = byId<HTMLInputElement>("config-search-input");
  input?.addEventListener("input", () => {
    query = input.value || "";
    renderConfigContent();
  });
  registerLayerCloser("config", () => handleConfigLayerBack());
  preferences.subscribeAll(() => {
    // El cambio de preferencia ya se aplica al DOM desde apply.ts; aquí se repintan los controles.
    if (state.currentView === "config") renderConfigContent();
  });
  renderConfigContent();
}
