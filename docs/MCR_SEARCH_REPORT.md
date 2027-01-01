# Informe final — Nuevo buscador bíblico con MCR 3.0

Fecha: 31 de diciembre de 2026. Proyecto: BSS (`study-suite`), arquitectura `core / features / app`, TypeScript, sin dependencias nuevas, sin red, sin IA ni embeddings.

## 1. Arquitectura implementada

El buscador separa interpretación de la consulta, datos lingüísticos, recuperación, puntuación y presentación:

- **Normalización y tokens** (`src/core/search/text.ts`): minúsculas, sin diacríticos (NFD), espacios colapsados, equivalencia Unicode, tokens `[a-z0-9]+` y tokens con desplazamientos de caracteres para resaltar sin alterar el texto.
- **Detección de frases** (`src/core/search/phrase.ts`): detecta consultas de varias palabras, recomienda literal (2–4 palabras) o fragmentada (5+), y aplica una lista cerrada y documentada de palabras funcionales (`STOPWORDS_ES`) al fragmentar.
- **MCR 3.0** (`src/core/search/mcr.ts`): consulta shards por prefijo de 2 caracteres; recupera synsets reales; selección conservadora de un sentido por lema (synsets de hasta 4 términos, apoyo de sinonimia entre sentidos, frecuencia mínima, sin relación morfológica, homógrafos, nombres propios ni palabras vacías; umbral de puntuación); si no hay certeza no expande; lista alternativas descartadas con motivo; no hay expansión recursiva. Detalle en `docs/MCR_LINGUISTIC_AUDIT.md`.
- **Familias léxicas** (`src/core/search/morphology.ts`): flexión regular explícita solo para verbos MCR (verbos -ar/-er/-ir) y plural regular para sustantivos/adjetivos; derivación con patrones cerrados (verbales, nominales -oso/-osamente, en-…-ado). Cada candidato se valida contra el corpus y los lemas MCR, con categoría, homografía y exclusiones léxicas auditadas; cada variante lleva tipo, regla, procedencia y confianza. No se inventan formas ni se eliminan sufijos indiscriminadamente.
- **Filtros y catálogo** (`src/core/search/filters.ts`): versión, testamento (por orden canónico 39 AT / 27 NT, nunca por nombre), libro y capítulo; reconciliación de filtros inválidos al cambiar testamento o libro.
- **Plan de búsqueda** (`src/core/search/planner.ts`): construye el `SearchPlan` (modo, frase, términos, notas transparentes de expansión, sentidos MCR, catálogo de nombres). Carga perezosa y cacheada de shards MCR y del léxico.
- **Motor** (`src/core/search/engine.ts`): recuperación sobre postings exactos por versión, filtrado de ids antes de cargar textos, carga solo de libros con candidatos, verificación de frase literal por secuencia de tokens, puntuación por relevancia, deduplicación por `versión|libro|capítulo|versículo`. Es puro y se prueba con datos reales en Node; el worker solo aporta el repositorio HTTP/IndexedDB.
- **Resultados** (`src/core/search/results.ts`): ranking, agrupación Antiguo Testamento → libro → capítulo/versículo (orden canónico y numérico) y Nuevo Testamento; resaltado seguro con escape y clases diferenciadas original / sinónimo / familia.
- **Predicciones** (`src/core/search/suggestions.ts`, `lexicon.ts`): prefijo normalizado sobre historial + léxico del corpus (51.093 formas) + lemas MCR; sin búsquedas en versículos; debounce configurable (120 ms); navegación con flechas/Enter/Esc y selección táctil.
- **Historial** (`src/core/search/searchHistoryStore.ts`): IndexedDB, almacén `search_history` (migración aditiva `bbs-cache` v6), deduplicación por consulta/parámetros, límite 50, respaldo localStorage/memoria del módulo común `cache/idb.ts`.
- **Worker** (`src/workers/search.worker.ts`): índice invertido por versión generado previamente; shards y versículos con caché en memoria e IndexedDB.
- **Interfaz** (`src/features/search/index.ts`, `styles.css`): campo con limpiar/ejecutar, predicciones, modalidad de frase, modos Exacta/Relacionada/Amplia, filtros expandibles, historial (recuperar, eliminar, limpiar), contador y notas de expansión, estados de carga/vacío/error, paginación. Reutiliza el marcado existente de `#view-buscador` sin tocar `index.html`.
- **Navegación**: nueva acción `reading:openVersion` en Lectura que cambia la versión si procede y reutiliza `goToChapter`/`openInReading`; no hay navegación paralela.

## 2. Archivos creados y modificados

Creados:
- `src/core/search/types.ts`, `text.ts` (ampliado), `phrase.ts`, `mcr.ts`, `morphology.ts`, `filters.ts`, `planner.ts`, `engine.ts`, `results.ts`, `lexicon.ts`, `suggestions.ts`, `searchHistoryStore.ts`
- `src/features/search/styles.css`
- `utils/build-mcr-es.mjs`, `utils/build-search-index-v2.mjs`, `utils/measure-search.mjs`
- `utils/sources/mcr30/wn-data-spa.tab`, `LICENSE`, `citation.bib`
- `public/data/linguistic/mcr-es/` (meta + 330 shards)
- `public/data/search/` (índice de 6 versiones + `lexicon.json` + `manifest.json`)
- `tests/search.test.mjs`, `docs/MCR_SEARCH_REPORT.md`

Modificados:
- `src/features/search/index.ts` (interfaz completa)
- `src/core/search/lexical.ts` (cliente del worker con planes)
- `src/workers/search.worker.ts` (buscador por versión)
- `src/app/state.ts` (tipo `SearchResult` del nuevo motor)
- `src/features/reading/index.ts` (acción `reading:openVersion`)
- `src/core/cache/idb.ts` (v6 + almacén `search_history`)
- `tests/chapterMarks.test.mjs`, `tests/readingDetector.test.mjs` (versión de esquema)
- `docs/ARCHITECTURE.md`, `CREDITS.md` (arquitectura y atribución MCR)

## 3. Fuente exacta de MCR 3.0, versión y licencia

- Fuente: **Multilingual Central Repository (MCR) 3.0**, datos del español (lemas y synsets).
- Distribución utilizada: **Open Multilingual Wordnet (OMW) 1.4**, paquete `omw-1.4.zip` de NLTK, archivo `omw-1.4/mcr/wn-data-spa.tab` (1.632.858 bytes), descargado de `https://raw.githubusercontent.com/nltk/nltk_data/gh-pages/packages/corpora/omw-1.4.zip`. El archivo incluye la cabecera `# Multilingual Central Repository	spa	http://adimen.si.ehu.es/web/MCR/	CC BY 3.0`.
- El sitio oficial `https://adimen.ehu.eus/web/MCR/` no respondió desde el entorno de trabajo; se verificó la procedencia mediante la cabecera del archivo y las licencias/cita incluidas por OMW en la carpeta `mcr/`.
- **Licencia de los datos españoles: CC BY 3.0** (`utils/sources/mcr30/LICENSE`). El WordNet inglés de MCR tiene licencia de Princeton; no se incorporó. La licencia del software UKB no se aplica a la base de datos.
- Se conservan copia de la licencia, `citation.bib` y atribución en `CREDITS.md` y en `public/data/linguistic/mcr-es/meta.json`.

## 4. Procedimiento de extracción

`node utils/build-mcr-es.mjs`:
1. Lee `utils/sources/mcr30/wn-data-spa.tab` (líneas `offset-pos`, tipo `lemma`, lema).
2. Normaliza lemas (minúsculas, sin tildes, espacios colapsados).
3. Descarta entradas sin forma alfanumérica, entre paréntesis/corchetes o frases de más de 5 palabras.
4. Agrupa por synset real de MCR y por lema; conserva solo términos del mismo synset (sinónimos) y el id de synset.
5. Escribe shards por prefijo de 2 caracteres (`public/data/linguistic/mcr-es/shards/{prefijo}.json`) y `meta.json`. No se carga MCR completo en memoria: la app pide solo el shard del prefijo consultado.

`node utils/build-search-index-v2.mjs`:
- Lee el catálogo real de BSS (`public/data/rv1909/spa/index.json` y `public/data/versions/manifest.json`) y los capítulos de las 6 versiones; genera por versión `inv/{prefijo}.json` y `verses/{libro}.json` con id canónico `libro(2)+capítulo(3)+versículo(3)` y el vocabulario de sugerencias. No duplica catálogos ni textos.

## 5. Tamaño del recurso y cifras reales

Datos generados (medidos en disco):
- **MCR-es**: 35.919 lemas normalizados, 38.340 synsets, 57.415 pares lema-synset, 330 shards, **2,94 MB** de shards (el archivo fuente tiene 36.681 formas únicas y 38.512 synsets antes de filtrar).
- **Índice de búsqueda de las 6 versiones**: 59,52 MB (62.411.892 bytes):
  - rv1909: 31.084 versículos, 27.411 tokens, 9,87 MB
  - rv1865: 31.098 versículos, 25.616 tokens, 9,83 MB
  - oso1569: 31.102 versículos, 24.476 tokens, 9,90 MB
  - vbl: 31.086 versículos, 25.829 tokens, 10,34 MB
  - blm: 31.098 versículos, 25.823 tokens, 9,91 MB
  - bes: 31.102 versículos, 20.084 tokens, 9,67 MB
- **Léxico de sugerencias**: 51.093 términos, 1,32 MB.
- **Fuente MCR versionada en el repositorio**: 1,6 MB (`utils/sources/mcr30/`).

## 6. Cobertura morfológica real

- Sinónimos MCR: cobertura de las 35.919 entradas españolas incluidas (un sentido aplicado por lema; synsets de hasta 4 términos; umbrales de apoyo, frecuencia y puntuación). No toda entrada se expande: 3.649 lemas superan los criterios en la auditoría.
- Relaciones derivativas de MCR: **0** en la tabla OMW utilizada; no se atribuyen relaciones inexistentes.
- Búsqueda amplia: flexión regular española (conjugaciones -ar/-er/-ir, gerundios, participios, plurales) y derivación con patrones explícitos (verbal y nominal), **validadas** contra el léxico del corpus (flexión) y los lemas MCR (derivación), con exclusiones auditadas. No cubre flexiones irregulares que no estén ya en el corpus/MCR ni todas las familias; no se declara cobertura completa. La interfaz separa flexiones usadas, derivaciones usadas y variantes descartadas.

## 7. Funcionamiento de los tres modos

- **Exacta**: búsqueda de tokens exactos; una palabra (`amor`, `mar`) no arrastra prefijos accidentales (`amar` no aparece en `mar`). Las frases respetan la secuencia literal o aplican la regla documentada de fragmentación; la fragmentada puntúa coincidencias, proximidad y número de términos.
- **Relacionada (MCR 3.0)**: normaliza, busca synsets reales, elige un sentido conservador (o no expande si no hay certeza), añade solo sinónimos verificados del mismo synset sin recursión, marca resultados exactos por encima de sinónimos y muestra por separado synsets usados, sinónimos usados, sentidos descartados y relaciones excluidas. Si no hay entrada o no hay sentido válido, busca solo la forma original y lo indica.
- **Amplia**: añade flexiones y derivaciones verificadas; los resultados exactos quedan por encima de los de familia; cada resultado indica la variante y el tipo. Los falsos positivos por inversión automática de género se evitaron (p. ej. `casa` no genera `caso`).

## 8. Filtros

Cuatro filtros combinables: versión (6 versiones + «Todas las versiones»), testamento (Todos / AT / NT por orden canónico), libro (catálogo real de BSS, filtrado por testamento) y capítulo (capítulos reales del libro; deshabilitado sin libro). Al cambiar testamento o libro se reinician los filtros inválidos. La versión predeterminada al abrir desde el lector es `state.currentVersionId`; si el usuario la cambia se respeta durante la sesión. «Todas las versiones» conserva la identidad por versión. Los filtros se aplican a los ids antes de cargar textos.

## 9. Predicciones

Prefijo normalizado con debounce de 120 ms sobre historial, léxico del corpus (con forma acentuada más frecuente) y lemas MCR del shard correspondiente; límite de 8; prioridad historial > corpus > MCR; navegación con ArrowUp/ArrowDown, Enter, Escape y clic/táctil; cierre al hacer clic fuera. No se ejecuta búsqueda completa en cada pulsación.

## 10. Historial

Cada registro guarda consulta original, modo, modalidad de frase, versión seleccionada, testamento, libro, capítulo y fecha. Permite recuperar (restaura parámetros y ejecuta), eliminar uno y limpiar todo. Deduplica consultas equivalentes conservando la consulta original, limita a 50 registros y persiste en IndexedDB con respaldo localStorage/memoria. Al iniciar una búsqueda nueva desde el lector se vuelve a aplicar la versión activa.

## 11. Pruebas

- `npm run typecheck`: correcto.
- `npm test`: **211 pruebas, 211 aprobadas, 0 fallidas** (25 pruebas en `tests/search.test.mjs` y 9 de calidad lingüística en `tests/linguisticQuality.test.mjs`; además `npm run audit:linguistic` y `npm run evaluate:linguistic`). Ver `docs/MCR_LINGUISTIC_AUDIT.md`.
- `npm run build`: correcto (`vite v6.4.6`, 103 módulos, worker `search.worker-*.js` generado).
- Servidor de desarrollo y `tests/smoke-http.mjs` contra el build de vista previa: **16/16 PASS**.
- No se realizó revisión visual en navegador ni prueba táctil real; la interfaz se verificó por compilación, pruebas estáticas y smoke HTTP, no por inspección visual. El smoke de navegador con Playwright no se ejecutó.

## 12. Mediciones de rendimiento

Medición con `node --import tsx utils/measure-search.mjs` (Node 24.22.1, repositorio que lee los JSON reales; sin transferencia de worker ni render):

| Consulta | Plan | Ejecución | Total | Resultados |
| --- | ---: | ---: | ---: | ---: |
| Exacta `amor` (RV1909) | 0,5 ms | 23,0 ms | 23,5 ms | 160 |
| Relacionada `amar` (RV1909) | 0,8 ms | 8,8 ms | 9,6 ms | 10 |
| Amplia `amar` (RV1909) | 0,9 ms | 28,4 ms | 29,3 ms | 684 (limitado a 600 en la app) |
| Literal `reino de Dios` | 0,1 ms | 6,8 ms | 6,9 ms | 66 |
| Fragmentada `el amor de Dios hacia nosotros` | 0,1 ms | 55,3 ms | 55,5 ms | 3.717 (limitado a 600) |
| Exacta `gracia` en 6 versiones | 0,1 ms | 133,8 ms | 133,8 ms | 1.091 (limitado a 600) |

No se introdujo un Web Worker nuevo por anticipación: se mantiene el worker ya existente para descargar shards/versículos y no bloquear el hilo principal. No se hizo perfilado en dispositivo modesto real; las cifras son una referencia del entorno de trabajo.

## 13. Problemas pendientes y limitaciones conocidas

- El sitio oficial de MCR (`adimen.ehu.eus`) no fue accesible desde el entorno; los datos proceden de la distribución agregada OMW 1.4/NLTK, con licencia CC BY 3.0 verificada en su `LICENSE` y en la cabecera del `.tab`.
- La tabla OMW de MCR 3.0 no incluye relaciones derivativas ni relaciones semánticas adicionales (hiperónimos, etc.); solo se usan sinónimos del mismo synset. No se añadieron relaciones no presentes en los datos.
- La búsqueda amplia es un generador morfológico regular validado, no un analizador completo: no cubre todas las familias léxicas ni formas irregulares no presentes en corpus/MCR. No se declara cobertura completa.
- El historial no se incluye en la copia de seguridad JSON (los almacenes de respaldo existentes mantienen su formato y pruebas); se documenta como mejora pendiente.
- La búsqueda en 6 versiones y las consultas muy frecuentes pueden superar los 600 resultados; la interfaz indica que están limitados y permite afinar filtros.
- La interfaz no se inspeccionó visualmente en escritorio/móvil/Android WebView en este entorno; conviene una revisión visual y táctil antes de publicar.
- El modelo de sentido MCR elige un solo sentido por lema con criterios conservadores de sinonimia (no frecuencia bruta); no hay selección manual de sentido en la UI (sí se muestran los sentidos descartados y su motivo). Limitaciones de calidad lingüística y falsos positivos conocidos en `docs/MCR_LINGUISTIC_AUDIT.md`.
- Las consultas de varias palabras en modo relacionado/amplio con modalidad literal exigen la frase literal; la fragmentada es la vía para combinar términos.
