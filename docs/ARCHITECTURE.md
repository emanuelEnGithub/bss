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
Orden actual: `search` (Buscador) → `tools` (Comparar, Comentarios, Interlineal, Strong) → `vault` (Notas) → `home` (Estadísticas) → `settings` → `reading`.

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
- `currentView` (`home` | `lectura` | `buscador` | `vault` | `stats`), `searchReturnView`.
- `fontSize`, `sheetToken`.
- `searchQuery`, `searchResults`, `searchVisibleCount`, `searchAbortController`.
- `chooserBookName`.

Helpers: `subscribe(listener)` / `notifyState(key)`, `setCurrentView`, `setCurrentVersionId`, `setSelectedSegmentId`, `bumpSheetToken`, `storedVersionId`.

Claves de almacenamiento local: `study-suite-last-read`, `study-suite-activity`, `study-suite-theme`, `study-suite-fontsize`, `study-suite-immersive-fontsize`, `study-suite-version`. La caché IndexedDB `kv` se limpia desde Ajustes; las notas del vault se conservan. `?debug=1` activa Diagnóstico en el menú de Opciones.

## Eventos del bus (`src/app/bus.ts`)

- `view:changed` `{ from, to }`: emitido por el router al activar una vista.
- `version:changed` `{ id }`: emitido por Lectura al cambiar de versión.
- `chapter:loaded` `{ file, chapter, versionId }`: emitido tras pintar un capítulo.
- `verse:selected` `{ segmentId }`: emitido al seleccionar/deseleccionar o resolver el versículo objetivo.
- `wordnotes:changed`: emitido al cargar/guardar/eliminar una nota de palabra; la feature `highlights` repinta los subrayados `.word-note-mark`.
- `versions:loaded`: emitido por el arranque cuando termina `ensureVersions()`; Lectura refresca la cabecera.
- `reading:detector-state` `{ state, since }`: emitido por el detector (`READING` | `IDLE` | `STUDYING` | `INACTIVE`); Home actualiza el indicador del detector.
- `reading:session-updated` `{ sessionId, open }`: emitido por el detector al actualizar una sesión; Estadísticas y Home refrescan con debounce.
- `plans:changed`: emitido por la feature de planes tras sus mutaciones; Estadísticas y Home refrescan el progreso de planes con debounce.

Usa `on(event, handler)` (devuelve función para desuscribir), `off(event, handler)` y `emit(event, payload)`.

## Acciones registradas (registry)

- Lectura: `reading:open`, `reading:goToChapter`, `reading:navigate`, `reading:load`, `reading:immersive`.
- Herramientas: `tools:open`, `tools:openTools`, `tools:readingMenu`, `tools:strongByCode`.
- Buscador: `search:open`, `search:query` (abre Buscador con consulta y ejecuta la búsqueda).
- Notas: `vault:open`, `vault:newNote`, `vault:openVerseNote`, `vault:openWordNote` (abre el editor de una nota de palabra en Notas).
- Home: `home:render`, `home:chat`.
- Estadísticas: `stats:open` (abre la vista `stats`). Home consulta `reading:detectorStatus` y `reading:endSession` solo si `hasAction(...)` es true (los registra el detector), y Estadísticas llama a `plans:open` solo si existe; nunca hay botones muertos si la otra pieza no está integrada.
- Ajustes: `settings:open`, `settings:diag`.

## Contrato estable de IDs/clases/`data-*`

Usados por CSS, tests o smoke; NO renombrar:

- Vistas: `view-home`, `view-lectura`, `view-buscador`, `view-vault`, `view-stats`, `.view.active`.
- Home: `home-menu-btn`, `home-account-btn`, `home-settings-btn`, `home-last-btn`, `home-last-sub`, `home-tools-btn`, `home-news-btn`, `home-random-btn`, `home-notes-btn`, `home-chat-btn`, `hero-chat-btn`, `hero-read-btn`, `hero-verse-text`, `hero-verse-ref`, `home-stats-chart`, `home-stats-note`, `home-stats-today`, `home-stats-open`, `home-detector-chip`, `home-session-banner`.
- Estadísticas: `stats-back-btn`, `stats-menu-btn`, `stats-scroll`, `.stats-period-chip[data-stats-period]` (`today` | `7d` | `30d` | `month` | `all`), `.stats-cal-day[data-stats-day]`, `[data-stats-cal-nav]`, `[data-stats-open-plans]`, `[data-stats-retry]`.
- Lectura: `read-home-btn`, `read-version-btn`, `read-book-btn`, `read-chapter-btn`, `read-search-btn`, `reading-canvas`, `verses-container`, `.verse`, `.verse.selected`, `.verse-actions`, `.chip`, `.chip-plus`, `data-segment-id`, `data-tool`, `data-action` (`tool`, `xref-toggle`, `xref-link`, `chapter-intro`, `intro-close`, `retry-reading`), `chapter-intro-slot`, `dock-chat`, `dock-prev`, `dock-tools`, `dock-next`, `dock-settings`.
- Buscador: `search-input`, `search-btn`, `search-status`, `search-results`, `search-back-btn`, `.search-result`, `#search-more`.
- Notas: `vault-back-btn`, `vault-title`, `vault-new-btn`, `vault-scroll`, `trigger-popover`, `vault-toast`.
- Hoja inferior: `bottom-sheet` (`.open`, `.sheet-full`), `sheet-overlay`, `sheet-title`, `sheet-body`, `.sheet-close`, `[data-action="close"]`, `.sheet-tool-btn`, `[data-general]`, `[data-sheet-nav]`, `[data-version]`, `[data-chooser-file]`, `[data-chooser-chapter]`, `[data-chooser-back]`, `[data-tool]`.
- Ajustes/diagnóstico: `[data-setting="theme"]`, `[data-font]`, `font-size-val`, `[data-action="clear-cache"]`, `cache-status`, `.diag-row`.
- Datos: `public/data/**` no se toca; `core` sigue siendo el dueño de las rutas y loaders.

## Mapa de features

- `src/features/reading/`: capítulo/versículos, selección, crossrefs, Introducción, swipe entre versiones, selector de versión, selector de libro/capítulo, navegación, prefetch y modo Lectura inmersiva (`immersive.ts` + `immersiveCore.ts` + `immersive.css`: capa `immersive` en el historial, toque/swipe capítulo/libro, zoom persistente y salida).
- `src/features/search/`: input, paginación, highlight y salto a Lectura (worker en `src/workers/`).
- `src/features/highlights/`: selección custom sin menú nativo (long-press ~400ms + arrastre, overlay `.sel`), MAS flotante propio (6 colores pastel incluido cian, Copiar texto + referencia, Buscar, `bookmark_add` para nota de palabra y Cerrar; `max-width: calc(100vw - 24px)`) y resaltado por rangos de caracteres `{id, start, end, color}` en IndexedDB `highlights` (`core/highlights.ts` + `core/highlightStore.ts`, migración desde localStorage v2/legacy; versículo completo = `[0, text.length]`). El render del versículo combina los rangos (`<mark class="phrase-mark hl hl-{color}">`) con los subrayados de notas de palabra (`<span class="word-note-mark" data-word-note-id="…">` dentro del mark si coinciden) usando `sliceVerseText`/`wordNoteRanges` de `core/wordNotes.ts` y se repinta en `wordnotes:changed`. CSS propio en `features/highlights/styles.css`.
- `src/core/wordNotes.ts` + `src/core/wordNoteStore.ts`: modelo puro `WordNote` (rango `[start, end)` sobre el texto plano del versículo, `versionId` + libro/capítulo/versículo), `sliceVerseText` (combina resaltados `<mark>` y subrayados sin alterar offsets), persistencia en IndexedDB `word_notes` con respaldo y búsqueda/exportación/backlinks. Tarjeta flotante 240×240 en `src/ui/wordNoteCard.ts` + `src/ui/wordNoteCard.css` (API `openWordNoteForRange`, `openWordNote`, `closeWordNoteCard`, `initWordNoteCard`; listener capture sobre `.word-note-mark` que abre la tarjeta sin alterar la selección).
- `src/features/vault/`: UI de notas (`vaultView.ts`), hoja de notas y apertura de Strong desde el vault. Incluye las notas de palabra (`core/wordNotes.ts` + `core/wordNoteStore.ts`, almacén `word_notes`) en General, Por versículo, búsqueda global, exportación, backlinks y editor propio; acción `vault:openWordNote`. CSS propio en `features/vault/wordNotes.css`.
- `src/features/home/`: dashboard, hero, última lectura, aleatorio, estadísticas, noticias, cuenta, chat offline. Incluye la tarjeta de Estadísticas de Hoy (`core/readingStatsService.ts`, solo agregado de hoy + racha + planes, sin recalcular el histórico) con botón "Ver estadísticas", y el indicador discreto del detector (`reading:detector-state` / `reading:detectorStatus`) con aviso no intrusivo "Sesión de lectura en curso" (Ver / Cerrar con confirmación en hoja).
- `src/features/stats/`: vista `stats` (panel de estadísticas con selector de periodo Hoy / 7 días / 30 días / Mes / Histórico, indicadores, gráfico diario de barras CSS, calendario heatmap mensual navegable con detalle de día en hoja, progreso de planes, distribución lectura/estudio y resumen de libros/capítulos; estados de carga con skeleton, vacío y error; acción `stats:open`). Cálculo puro en `src/core/readingStats.ts` (fechas locales `YYYY-MM-DD`, reparto de sesiones que cruzan medianoche con `splitSessionByDay`, deduplicación por id/intervalos solapados, WPM ponderado `wpmSum/wpmSamples`, racha, progreso de planes y calendario mensual) y servicio en `src/core/readingStatsService.ts` (lee `reading_sessions`, `reading_daily_stats`, `reading_plans` y `reading_plan_items` con `storeGetAll`, cachea en memoria, tolera almacenes ausentes y refresca con debounce ante `reading:session-updated`, `plans:changed` y `view:changed`; sin intervalos en segundo plano). CSS propio en `features/stats/styles.css` (incluye tarjeta/indicador de Home).
- `src/features/tools/`: hoja de Herramientas, menú `+`, hojas Comentarios/Interlineal/Strong/Comparador, selector de versículo y Opciones.
- `src/features/settings/`: Ajustes, tema/fuente, cachés y Diagnóstico `?debug=1`.
