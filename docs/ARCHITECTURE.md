# Arquitectura modular de BSS

Regla base: `src/main.ts` es un bootstrap mínimo. Solo importa `src/app/boot.ts` y llama a `initApp()`.
Cada feature vive en `src/features/<nombre>/` y se registra con una línea en `src/app/modules.ts`.

## Capas y dependencias

```
src/core/*        datos, loaders, vault, búsqueda, markdown, interlineal... (sin DOM de vistas)
src/ui/*          hojas de herramientas y skeleton compartidos (las importan las features)
src/features/*    vistas, hojas y controladores de UI
src/app/*         shell: estado, bus, registro, router, sheet, boot, módulos
src/main.ts       solo llama a initApp()
```

Reglas (sin ciclos):

- `src/core/**` NO importa `src/app/**` ni `src/features/**` ni `src/main.ts`.
- `src/features/**` puede importar `src/core/**`, `src/ui/**` y `src/app/**`. No importa `src/main.ts`.
- Las features NO se importan entre sí. La comunicación cruzada pasa por `src/app/bus.ts` (eventos), `src/app/state.ts` (estado) o `src/app/registry.ts` (acciones y registro).
- `src/app/**` (salvo `src/app/modules.ts`) NO importa `src/features/**`.
- `src/app/modules.ts` es la ÚNICA lista de imports de features.
- `src/main.ts` solo importa `src/app/boot.ts`.
- PROHIBIDO editar `src/main.ts` o `index.html` para añadir una feature. Evita tocar `src/styles/app.css`; usa CSS propio importado desde tu módulo (`import "./styles.css"`), salvo que sea imprescindible.

Orden de registro en `src/app/modules.ts`: define el orden del menú de Herramientas (`getGlobalTools()`).
Orden actual: `search` (Buscador) → `tools` (Comparar, Comentarios, Interlineal, Strong) → `vault` (Notas) → `home` (Estadísticas) → `settings` → `reading` → `highlights` → `plans`.

## Añadir una feature

1. Crea `src/features/<nombre>/index.ts` con `export function register(): void { ... }`.
2. Registra lo que necesites:
   - Vista: `registerView({ id, onShow?, onHide? })` (el id debe coincidir con `view-<id>` en `index.html`).
   - Herramienta general: `registerGlobalTool({ key, label, short, ico, open })`.
   - Botón de la barra del versículo (`Comentarios`/`Interlineal`): `registerVerseAction({ id, label })`.
   - Acción del menú `+`: `registerVerseTool({ id, label })` (el menú se pinta con `renderVerseMenu(segmentId)`).
   - Acción interna: `registerAction("modulo:accion", fn)`; se invoca con `runAction("modulo:accion", ...args)`.
   - Inicialización DOM: `registerInit(fn)` (se ejecuta una vez en `boot`, en orden de módulos).
3. Añade UNA línea en `src/app/modules.ts`:
   `import { register as registerX } from "../features/<nombre>/index.ts";`
   y una llamada `registerX();` dentro de `registerModules()`.
4. Si necesitas CSS, crea `src/features/<nombre>/styles.css` e impórtalo desde tu módulo.
5. Comprueba: `npm run build`, `npm test`, `npm run test:smoke`.

### Sheets

- Host único: `src/app/sheet.ts` (`openSheetView`, `closeSheet`, `getSheetToken`, `initSheetChrome`).
- Para hojas tipo herramienta usa `makeSheetHost()` y pásalo a `openInterlinearSheet`, `openCommentariesSheet`, `openCompareSheet`, etc.
- No añadas listeners globales nuevos de cierre/Escape en las features; ya viven en `initSheetChrome()`.
- No cambies `sheetToken`; usa `getSheetToken()` para invalidar cargas asíncronas viejas.

## Estado (`src/app/state.ts`)

`state` es el objeto mutable compartido. Campos:

- `books`, `booksPromise`, `chapterCache`: índice RV1909 y caché de capítulos (`versionId_bookFile_chapter`).
- `versions`, `versionsPromise`, `currentVersionId`: catálogo de versiones y versión activa.
- `selectedBookFile`, `selectedChapter`, `selectedSegmentId`: selección actual de Lectura.
- `navPrev`, `navNext`: destinos de los botones ◀ / ▶ del dock.
- `lecturaCargada`: evita recargar Lectura al arrancar.
- `currentView` (`home` | `lectura` | `buscador` | `vault` | `planes` | `stats`), `searchReturnView`.
- `fontSize`, `sheetToken`.
- `searchQuery`, `searchResults`, `searchVisibleCount`, `searchAbortController`.
- `chooserBookName`.

Helpers: `subscribe(listener)` / `notifyState(key)`, `setCurrentView`, `setCurrentVersionId`, `setSelectedSegmentId`, `bumpSheetToken`, `storedVersionId`.

Claves de almacenamiento local: `bss:preferences.v1` (preferencias centrales), `study-suite-last-read`, `study-suite-activity`, `study-suite-immersive-fontsize`, `study-suite-version`. Las claves antiguas `study-suite-theme` y `study-suite-fontsize` se migran una sola vez a `bss:preferences.v1` y se conservan sin borrar; actividad, versión y tamaño inmersivo no son preferencias de Configuración y no se tocan. La caché IndexedDB `kv` se limpia desde Configuración; las notas del vault y las marcas de capítulo (`chapter_marks`) se conservan. `?debug=1` activa Diagnóstico en Configuración.

## Eventos del bus (`src/app/bus.ts`)

- `view:changed` `{ from, to }`: emitido por el router al activar una vista.
- `version:changed` `{ id }`: emitido por Lectura al cambiar de versión.
- `chapter:loaded` `{ file, chapter, versionId }`: emitido tras pintar un capítulo.
- `verse:selected` `{ segmentId }`: emitido al seleccionar/deseleccionar o resolver el versículo objetivo.
- `wordnotes:changed`: emitido al cargar/guardar/eliminar una nota de palabra; la feature `highlights` repinta los subrayados `.word-note-mark`.
- `chaptermarks:changed` `{ key, versionId, bookFile, chapter }`: emitido por la feature `reading` tras marcar/desmarcar un capítulo como leído o favorito; la vista Lectura refresca los botones del capítulo actual.
- `versions:loaded`: emitido cuando termina `ensureVersions()` (al entrar en Lectura o abrir el selector de versión); Lectura refresca la cabecera.
- `reading:detector-state` `{ state, since }`: transición del detector (`READING` | `IDLE` | `STUDYING` | `INACTIVE`); Home actualiza el indicador del detector.
- `reading:session-updated` `{ sessionId, open }`: tras cada volcado/cierre de sesión del detector; Estadísticas y Home refrescan con debounce.
- `plans:changed`: emitido por la feature `plans` tras cualquier mutación del store de planes (crear/editar/eliminar plan, pausar/reanudar, marcar/desmarcar lectura, añadir/editar/eliminar lectura); Home, Planes y Estadísticas se refrescan con él.

Usa `on(event, handler)` (devuelve función para desuscribir), `off(event, handler)` y `emit(event, payload)`.

## Acciones registradas (registry)

- Lectura: `reading:open`, `reading:goToChapter`, `reading:navigate`, `reading:load`, `reading:immersive`, `reading:detectorStatus` (devuelve `{ state, since, sessionId, active }`) y `reading:endSession` (cierra la sesión en curso y devuelve `{ closed }`).
- Herramientas: `tools:open`, `tools:openTools`, `tools:readingMenu`, `tools:strongByCode`.
- Buscador: `search:open`, `search:query` (abre Buscador con consulta y ejecuta la búsqueda).
- Lectura (navegación desde el buscador): `reading:openVersion` (cambia de versión si hace falta y reutiliza `goToChapter`/`openInReading`).
- Notas: `vault:open`, `vault:newNote`, `vault:openVerseNote`, `vault:openWordNote` (abre el editor de una nota de palabra en Notas).
- Home: `home:render`, `home:chat`.
- Planes de lectura: `plans:open` (abre la vista; opcionalmente con `planId`, `section`, `create`, `templateId`, `focus: "overdue"`), `plans:render`.
- Estadísticas: `stats:open` (abre la vista `stats`). Home consulta `reading:detectorStatus` y `reading:endSession` solo si `hasAction(...)` es true (los registra el detector), y Estadísticas llama a `plans:open` solo si existe; nunca hay botones muertos si la otra pieza no está integrada.
- Ajustes: `settings:open`, `settings:diag`.

## Contrato estable de IDs/clases/`data-*`

Usados por CSS, tests o smoke; NO renombrar:

- Vistas: `view-home`, `view-lectura`, `view-buscador`, `view-vault`, `view-planes`, `view-stats`, `view-config`, `.view.active`.
- Home: `home-menu-btn`, `home-account-btn`, `home-settings-btn`, `home-last-btn`, `home-last-sub`, `home-tools-btn`, `home-news-btn`, `home-random-btn`, `home-notes-btn`, `home-chat-btn`, `hero-chat-btn`, `hero-read-btn`, `hero-verse-text`, `hero-verse-ref`, `home-stats-chart`, `home-stats-note`, `home-stats-today`, `home-stats-open`, `home-detector-chip`, `home-session-banner`, `home-plan-section`, `home-plan-card`, `home-plan-title`, `home-plan-progress`, `home-plan-next`, `home-plan-cta`, `home-plan-overdue`.
- Planes: `view-planes`, `plans-back-btn`, `plans-view-title`, `plans-new-btn`, `plans-scroll`, `plans-overdue-section`, `plans-calendar`, `cal-title`, `cal-body`, `[data-plan-open]`, `[data-plan-action]`, `[data-plan-section]`, `[data-plan-template]`, `[data-reading-toggle]`, `[data-reading-read]`, `[data-reading-edit]`, `[data-reading-delete]`, `[data-cal-prev]`, `[data-cal-next]`, `[data-cal-today]`, `[data-cal-day]`, `[data-drawer-nav="planes"]`.
- Estadísticas: `stats-back-btn`, `stats-menu-btn`, `stats-scroll`, `.stats-period-chip[data-stats-period]` (`today` | `7d` | `30d` | `month` | `all`), `.stats-cal-day[data-stats-day]`, `[data-stats-cal-nav]`, `[data-stats-open-plans]`, `[data-stats-retry]`.
- Lectura: `read-home-btn`, `read-version-btn`, `read-book-btn`, `read-chapter-btn`, `read-search-btn`, `reading-canvas`, `verses-container`, `.verse`, `.verse.selected`, `.verse-actions`, `.chip`, `.chip-plus`, `data-segment-id`, `data-tool`, `data-action` (`tool`, `xref-toggle`, `xref-link`, `chapter-intro`, `intro-close`, `retry-reading`), `chapter-intro-slot`, `chapter-actions`, `chapter-read-btn`, `chapter-fav-btn`, `[data-chapter-mark]`, `dock-chat`, `dock-prev`, `dock-tools`, `dock-next`, `dock-settings`.
- Buscador: `search-input`, `search-btn`, `search-status`, `search-results`, `search-back-btn`, `.search-result`, `#search-more`; nuevos: `search-clear-btn`, `search-suggestions`, `search-phrase`, `search-filter-version`, `search-filter-testament`, `search-filter-book`, `search-filter-chapter`, `search-history-list`, `search-history-clear`, `search-history-toggle`, `search-notes`.
- Notas: `vault-back-btn`, `vault-title`, `vault-new-btn`, `vault-scroll`, `trigger-popover`, `vault-toast`.
- Hoja inferior: `bottom-sheet` (`.open`, `.sheet-full`), `sheet-overlay`, `sheet-title`, `sheet-body`, `.sheet-close`, `[data-action="close"]`, `.sheet-tool-btn`, `[data-general]`, `[data-sheet-nav]`, `[data-version]`, `[data-chooser-file]`, `[data-chooser-chapter]`, `[data-chooser-back]`, `[data-tool]`.
- Configuración/diagnóstico: `view-config`, `config-back-btn`, `config-title`, `config-search-input`, `config-scroll`, `config-content`, `[data-config-section]`, `[data-pref-key][data-pref-value]`, `[data-pref-toggle]`, `[data-pref-step]`, `[data-config-action]`, `[data-config-confirm]`, `.diag-row`.
- Datos: `public/data/**` no se toca; `core` sigue siendo el dueño de las rutas y loaders.

## Mapa de features

- `src/features/reading/`: capítulo/versículos, selección, crossrefs, Introducción, swipe entre versiones, selector de versión, selector de libro/capítulo, navegación, prefetch, modo Lectura inmersiva (`immersive.ts` + `immersiveCore.ts` + `immersive.css`: capa `immersive` en el historial, toque/swipe capítulo/libro, zoom persistente y salida), puente del detector de lectura (`detectorBridge.ts`, inicializado desde `reading/index.ts`) y acciones al final del capítulo (`chapterActions.css` + `reading/index.ts`): bloque `#chapter-actions` tras `#verses-container` con `#chapter-read-btn` ("Marcar como leído" / "Leído" + fecha corta, icono `check_circle` / `check_circle_fill`, `aria-pressed`) y `#chapter-fav-btn` ("Favorito", corazón `favorite_border` / `favorite`, `aria-pressed`), rellenados desde `core/chapterMarksStore.ts`, actualizados al cambiar de capítulo/versión y con `chaptermarks:changed`; al marcar leído, si existe `plans:open` y hay una lectura pendiente de hoy del plan activo para ese libro/capítulo, la completa con `togglePlanItem`.
- Detector de lectura: motor puro `src/core/readingDetector.ts` (`createReadingDetector({ now, config, idFactory })`, reloj inyectable) con estados `READING` / `IDLE` / `STUDYING` / `INACTIVE`, configuración centralizada (`DEFAULT_DETECTOR_CONFIG`, `configureReadingDetector(partial)`, `getDetectorConfig()`: `tickMs` 1000, `windowMs` 30000, `minExposureMs` 1500, `inactivityMs` 45000, `minWpm` 80, `maxWpm` 500, histéresis 2000, scroll rápido, etc.), ventana móvil de WPM (`palabras nuevas / minutos`, ventanas fuera de `[minWpm, maxWpm]` descartadas como indicador pero no como lectura), histéresis de entrada (actividad sostenida) y salida (`inactivityMs`), tolerancia de pausas breves, exposición sostenida del mismo fragmento como actividad, scroll rápido sin exposición, separación lectura/estudio y suspensión en `INACTIVE` (app oculta/segundo plano/lector cerrado). Criterio lectura vs estudio: es LECTURA la lectura normal y la lectura inmersiva (también con un versículo seleccionado y su barra `.verse-actions`, que no son herramientas); es STUDYING cuando hay una herramienta de estudio activa (`#bottom-sheet.open` con Comentarios/Interlineal/Strong/Comparador/nota, selección de texto/MAS con `.sel` o `html.hl-selecting`) o la vista es `vault`/`buscador` (`isStudyToolActive` en `core/readingDetector.ts` centraliza las señales). El puente `src/features/reading/detectorBridge.ts` conecta `IntersectionObserver` sobre `.verse`, scroll pasivo de `#reading-canvas` y de `#imm-scroll` (inmersiva), interacción en `#view-lectura` y en `#immersive-layer`, bus (`chapter:loaded`, `view:changed`, `version:changed`, `verse:selected`), `visibilitychange`/`pagehide`/`focus`/`blur` y las herramientas de estudio; un tick de 1000 ms solo corre con la pestaña visible, ventana enfocada y estado distinto de `INACTIVE`. Persistencia en `src/core/readingSessionStore.ts` (almacenes `reading_sessions` con índice `byStart` sobre `startedAt` y `reading_daily_stats` en `bbs-cache` v4): sesiones `{ id, startedAt, endedAt, updatedAt, heartbeatAt, open, interrupted, readingMs, studyMs, wordsExposed, versesExposed, chapters["bookFile:chapter"], books[bookFile], wpmAvg, wpmSamples }` con volcado cada 15 s, en transiciones, cambio de capítulo, ocultar y cerrar (nunca por segundo); `recoverInterruptedSessions(now)` cierra sesiones abiertas con latido viejo en `heartbeatAt` con `interrupted: true` (reciente se reanuda) y garantiza que nunca queden dos abiertas; `rebuildDailyStats(sessions)` reconstruye de forma idempotente `reading_daily_stats` `{ date local YYYY-MM-DD, readingMs, studyMs, sessions, wordsExposed, versesExposed, chapters, books, wpmSum, wpmSamples, updatedAt }` repartiendo por día local las sesiones que cruzan medianoche.
- `src/features/search/`: nuevo buscador bíblico (modos exacta / relacionada MCR 3.0 / amplia; frases literal/fragmentada; filtros versión, testamento, libro y capítulo; predicciones en vivo; historial persistente; resultados agrupados por testamento/libro en orden canónico con resaltado seguro; salto a Lectura con la versión del resultado). Motor puro en `src/core/search/`: `text.ts` (normalización y tokens con offsets), `phrase.ts` (detección de frases y palabras funcionales), `mcr.ts` (synsets y sinónimos MCR 3.0 con selección conservadora de un sentido y controles de sinonimia), `morphology.ts` (flexión/derivación verificadas con procedencia y confianza), `filters.ts` (filtros y catálogo canónico), `planner.ts` (plan de búsqueda, diagnóstico estructurado y carga perezosa de shards MCR/léxico/calidad), `engine.ts` (recuperación, puntuación, deduplicación), `results.ts` (agrupación canónica y resaltado), `suggestions.ts`/`lexicon.ts` (predicciones por prefijo), `searchHistoryStore.ts` (historial en IndexedDB). Worker en `src/workers/search.worker.ts` con índice invertido por versión en `public/data/search/{versionId}/` (generado por `utils/build-search-index-v2.mjs`). Datos MCR en `public/data/linguistic/mcr-es/` (generados por `utils/build-mcr-es.mjs` desde `utils/sources/mcr30/`): shards por prefijo, `meta.json` y `quality.json` (polysemia, categorías, formas originales y riesgos de homografía). Auditoría y corpus reproducibles: `npm run audit:linguistic` → `docs/linguistic-audit.md/.json`; `npm run evaluate:linguistic` → `docs/linguistic-corpus.md/.json`; informe en `docs/MCR_LINGUISTIC_AUDIT.md`. CSS propio en `features/search/styles.css`.
- `src/features/highlights/`: selección custom sin menú nativo (long-press ~400ms + arrastre, overlay `.sel`), MAS flotante propio (6 colores pastel incluido cian, Copiar texto + referencia, Buscar, `bookmark_add` para nota de palabra y Cerrar; `max-width: calc(100vw - 24px)`) y resaltado por rangos de caracteres `{id, start, end, color}` en IndexedDB `highlights` (`core/highlights.ts` + `core/highlightStore.ts`, migración desde localStorage v2/legacy; versículo completo = `[0, text.length]`). El render del versículo combina los rangos (`<mark class="phrase-mark hl hl-{color}">`) con los subrayados de notas de palabra (`<span class="word-note-mark" data-word-note-id="…">` dentro del mark si coinciden) usando `sliceVerseText`/`wordNoteRanges` de `core/wordNotes.ts` y se repinta en `wordnotes:changed`. CSS propio en `features/highlights/styles.css`.
- `src/core/wordNotes.ts` + `src/core/wordNoteStore.ts`: modelo puro `WordNote` (rango `[start, end)` sobre el texto plano del versículo, `versionId` + libro/capítulo/versículo), `sliceVerseText` (combina resaltados `<mark>` y subrayados sin alterar offsets), persistencia en IndexedDB `word_notes` con respaldo y búsqueda/exportación/backlinks. Tarjeta flotante 240×240 en `src/ui/wordNoteCard.ts` + `src/ui/wordNoteCard.css` (API `openWordNoteForRange`, `openWordNote`, `closeWordNoteCard`, `initWordNoteCard`; listener capture sobre `.word-note-mark` que abre la tarjeta sin alterar la selección).
- `src/features/vault/`: UI de notas (`vaultView.ts`), hoja de notas y apertura de Strong desde el vault. Incluye las notas de palabra (`core/wordNotes.ts` + `core/wordNoteStore.ts`, almacén `word_notes`) en General, Por versículo, búsqueda global, exportación, backlinks y editor propio; acción `vault:openWordNote`. CSS propio en `features/vault/wordNotes.css`.
- `src/features/home/`: dashboard, hero, última lectura, aleatorio, estadísticas, noticias, cuenta, chat offline. Incluye la tarjeta "Planes de lectura" (`home-plan-card`): con plan activo muestra nombre, progreso `X de Y · %`, próxima lectura de hoy/atrasada, botón "Continuar plan" (`plans:open` con `planId`) y aviso "Tienes N lecturas atrasadas" (`plans:open` con `focus: "overdue"`); sin plan activo ofrece "Crear plan de lectura" (`plans:open` con `create: true`) y, si hay un plan en pausa, su reanudación. Incluye también la tarjeta de Estadísticas de Hoy (`core/readingStatsService.ts`, solo agregado de hoy + racha + planes, sin recalcular el histórico) con botón "Ver estadísticas", y el indicador discreto del detector (`reading:detector-state` / `reading:detectorStatus`) con aviso no intrusivo "Sesión de lectura en curso" (Ver / Cerrar con confirmación en hoja). Se refresca con `plans:changed`, `reading:detector-state`, `reading:session-updated` y `view:changed`.
- `src/features/plans/`: vista de Planes de lectura (`view.ts`), hojas de creación/edición/lectura/confirmación/día (`sheets.ts`), filas de lectura (`rows.ts`), formatos en español (`format.ts`), pila interna sincronizada con `history` (`stack.ts`), CSS propio (`styles.css`) y registro (`index.ts`). Lista de planes activos/en pausa/completados y plantillas; detalle con progreso total y diario, lecturas agrupadas (atrasadas, hoy, próximas, completadas), pausar/reanudar, editar, eliminar con confirmación, añadir/editar/eliminar lecturas y botón "Leer" (`reading:open`). Calendario mensual con navegación de meses, estados de cumplimiento del plan (completado/parcial/pendiente/atrasado/sin lecturas) y marca separada de actividad lectora real del detector (`reading_daily_stats`); tocar un día abre su hoja con lecturas y actividad. Sub-estados en capas `plans`/`sheet`: atrás cierra primero la hoja o el detalle y después vuelve a la vista anterior. Evento `plans:changed` y acciones `plans:open` / `plans:render`. Drawer: entrada "Planes de lectura" (`data-drawer-nav="planes"`, icono `event_note`).
- `src/core/readingPlans.ts`: modelo puro de planes (`ReadingPlan`, `ReadingPlanItem`), fechas locales `YYYY-MM-DD` (`dayKey`, `addDays`, `diffDays`, `isValidDayKey`, `monthMatrix`), plantillas (`PLAN_TEMPLATES`: Evangelios 30 días, Salmos 30 días, Proverbios 31 días, Biblia en un año), `buildPlanSchedule`/`buildPlanItem`, validación y normalización, progreso (`getPlanProgress`, `listTodayItems`, `listOverdueItems`, `nextReading`), estado derivado (`pausePlan`, `resumePlan`, `completePlanIfDone`) y vista mensual `getMonthView` (cumplimiento del plan separado de la actividad lectora real). Solo el toggle manual completa lecturas (`completedManually = true`, `completedAt`).
- `src/core/readingPlanStore.ts`: caché síncrona y persistencia de planes en IndexedDB (`reading_plans` keyPath `id`; `reading_plan_items` keyPath `id` con índices `byPlan` y `byDate`; respaldo localStorage/memoria), escrituras encadenadas, borrado en cascada de lecturas, y lectura tolerante de `reading_daily_stats` para la actividad del calendario. API: `ensureReadingPlansLoaded`, `reloadReadingPlans`, `listPlans`, `getPlan`, `createPlan`, `updatePlan`, `deletePlan`, `pausePlan`, `resumePlan`, `completePlanIfDone`, `listPlanItems`, `togglePlanItem`, `addPlanItem`, `updatePlanItem`, `deletePlanItem`, `listTodayItems`, `listOverdueItems`, `getPlanProgressFor`, `listActivePlans`, `listCompletedPlans`, `getMonthViewFor`, `getHomePlanSummary`, `onPlansChanged`.
- `src/core/chapterMarksStore.ts`: marcas de capítulo leído/favorito en IndexedDB `chapter_marks` (keyPath `key` = `versionId|bookFile|chapter`; respaldo localStorage/memoria), caché síncrona, escritura encadenada y aviso `onChapterMarksChanged`. Registro `{ key, versionId, bookFile, bookName?, chapter, readAt: number|null, favoritedAt: number|null, updatedAt }`; normalización tolerante (`normalizeChapterMark`) que descarta registros sin claves o sin marcas activas. API: `chapterMarkKey`, `normalizeChapterMark`, `ensureChapterMarksLoaded`, `isChapterMarksLoaded`, `reloadChapterMarks`, `getChapterMark`, `isChapterRead`, `isChapterFavorite`, `markChapterRead`, `toggleChapterFavorite`, `listReadChapters`, `listFavoriteChapters`, `onChapterMarksChanged`.
- `src/features/stats/`: vista `stats` (panel de estadísticas con selector de periodo Hoy / 7 días / 30 días / Mes / Histórico, indicadores, gráfico diario de barras CSS, calendario heatmap mensual navegable con detalle de día en hoja, progreso de planes, distribución lectura/estudio y resumen de libros/capítulos; estados de carga con skeleton, vacío y error; acción `stats:open`). Cálculo puro en `src/core/readingStats.ts` (fechas locales `YYYY-MM-DD`, reparto de sesiones que cruzan medianoche con `splitSessionByDay`, deduplicación por id/intervalos solapados, WPM ponderado `wpmSum/wpmSamples`, racha, progreso de planes y calendario mensual) y servicio en `src/core/readingStatsService.ts` (lee `reading_sessions`, `reading_daily_stats`, `reading_plans` y `reading_plan_items` con `storeGetAll`, cachea en memoria, tolera almacenes ausentes y refresca con debounce ante `reading:session-updated`, `plans:changed` y `view:changed`; sin intervalos en segundo plano). CSS propio en `features/stats/styles.css` (incluye tarjeta/indicador de Home).
- `src/features/tools/`: hoja de Herramientas, menú `+`, hojas Comentarios/Interlineal/Strong/Comparador, selector de versículo y Opciones.
- `src/features/settings/`: vista `config` (`view-config`) con secciones Apariencia, Estudio bíblico, Planes y estadísticas, Accesibilidad y Aplicación; buscador offline; subsecciones en capa `config` del historial; confirmaciones de restablecimiento; información de versión (`core/appInfo.ts`), licencias (`CREDITS.md`/`LICENSE`), cachés y Diagnóstico `?debug=1`. Aplica las preferencias al DOM desde `apply.ts` (tema, tipografía, densidad, escala, contraste, movimiento, interlineado, atributos de estudio) y consume `core/preferences.ts`.

## Almacenes IndexedDB (`bbs-cache`, DB_VERSION = 6)

| Almacén | keyPath | Índices | Uso |
| --- | --- | --- | --- |
| `kv` | clave | — | Caché JSON (índice RV1909, capítulos, léxico…) |
| `notes` | `id` | — | Notas del vault |
| `note_links` | `id` | `sourceId` | Enlaces salientes de notas |
| `note_tags` | `tag` | — | Etiquetas usadas |
| `highlights` | `key` | — | Resaltados por versículo |
| `word_notes` | `id` | — | Notas de palabra |
| `reading_plans` | `id` | — | Planes de lectura (`ReadingPlan`) |
| `reading_plan_items` | `id` | `byPlan` (`planId`), `byDate` (`date`) | Lecturas programadas (`ReadingPlanItem`) |
| `reading_sessions` | `id` | `byStart` (`startedAt`) | Sesiones del detector (`ReadingSession`) |
| `reading_daily_stats` | `date` | — | Agregados diarios del detector (`ReadingDailyStat`) |
| `chapter_marks` | `key` (`versionId|bookFile|chapter`) | — | Marcas de capítulo leído/favorito (`ChapterMark`) |
| `search_history` | `id` | — | Historial de búsquedas del buscador (`SearchHistoryEntry`), migración aditiva v6, fuera de la caché `kv` |

`readingPlanStore` lee `reading_daily_stats` con `storeGetAll` para la actividad lectora real del calendario (tolerando que el almacén no exista), separada del cumplimiento del plan. `chapter_marks` se conserva al limpiar la caché `kv` desde Configuración.


## Preferencias centrales (`src/core/preferences.ts`)

- Fuente única de verdad: `PreferenceStore` + singleton `preferences`, con claves tipadas por sección (`appearance.*`, `study.*`, `plans.*`, `accessibility.*`, `app.*`, `reading.*`, `stats.*`).
- Persistencia: `localStorage` bajo `bss:preferences.v1` con `{ v, values }`. Se eligió `localStorage` (ya usado por `app/prefs.ts`) porque el tema y el tamaño de letra deben aplicarse de forma síncrona antes del primer pintado y sin abrir IndexedDB; los datos pesados (notas, planes, sesiones) siguen en IndexedDB. La UI nunca escribe el almacenamiento directamente.
- Validación: cada clave declara tipo, enum o rango; valores inválidos o corruptos vuelven al valor por defecto.
- Migración: si no existe `bss:preferences.v1`, se leen `study-suite-theme` → `appearance.theme` y `study-suite-fontsize` → `accessibility.readingFontSize` (rango 14–26). Las claves antiguas no se borran. `study-suite-activity`, `study-suite-version` y `study-suite-immersive-fontsize` quedan intactas (no son preferencias de este panel).
- API: `get(key)`, `set(key, value)`, `subscribe(key, cb)`, `subscribeAll(cb)`, `resetAll()`, `resetSection(section)`, `all()`, `DEFAULT_PREFERENCES`, `normalizePrefValue`, `isValidPrefValue` y `migrateLegacyPreferences`.
- Efectos reales: tema (claro/oscuro/automático con `prefers-color-scheme`), familia de interfaz, densidad, animaciones, tamaño y tamaño de texto de estudio, referencias cruzadas, primer día de la semana y formato de fecha en Planes/Estadísticas, escala de interfaz, contraste alto, reducción de movimiento, interlineado, tamaño de letra de lectura, pantalla inicial, detección de lectura (activación + ventana/exposición/inactividad aplicadas con `configureReadingDetector` y puente del detector), periodo y módulos de Estadísticas.
- Pendientes documentados (no se muestran como ajustes porque exigirían refactorizar): esquemas de color y personalización de tarjetas (no hay tokens/roles por esquema), idioma (solo español), recordatorios (no hay sistema de notificaciones), TalkBack/etiquetas avanzadas (sin soporte nativo específico), límite de referencias cruzadas (loader `core/crossrefs.ts` no configurable), opciones de glosas/numeración de Interlineal/Strong/Comentarios (requieren cambiar loaders y vistas de herramientas).
