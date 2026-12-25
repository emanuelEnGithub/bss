# Créditos y licencias — Study Suite / BBS

## Texto bíblico
- **Reina-Valera 1909** (dominio público), dividida por capítulos en `public/data/rv1909/`.

## Interlineal (palabras hebreas y griegas)
Los archivos de `public/data/interlinear/` se derivan de:

- **GabeBrPierce/bible-interlinear** — <https://github.com/GabeBrPierce/bible-interlinear>
  (copia de trabajo del 25 de diciembre de 2026, rama `master`).
- Fuente original: **STEPBible** — <https://stepbible.org/>, basado en trabajo de **Tyndale House, Cambridge**:
  - **TAHOT** — Translators Amalgamated Hebrew Old Testament.
  - **TAGNT** — Translators Amalgamated Greek New Testament.
  - Repositorio fuente: <https://github.com/STEPBible/STEPBible-Data>.
- **Licencia: Creative Commons Attribution 4.0 International (CC BY 4.0)** — <https://creativecommons.org/licenses/by/4.0/>.

Cambios hechos para esta app (`utils/build-interlinear-data.mjs` y `utils/build-interlinear-compact.mjs`):
- Agrupación de los versículos en un archivo compacto por capítulo de la RV1909 (`{bookFile}_{chapter}.json`).
- Formato por palabra: `[original, translit, strongs, morph, gloss]` (morph queda vacío si la fuente no lo trae).
- Conservación solo de esos campos; el runtime sigue aceptando el formato anterior `{bookFile}/{chapter}.json` como respaldo.

## Léxico Strong en español (predeterminado)
`public/data/strongs/es/lexicon_es.json` y `public/data/strongs/es/glosses_es.json` se generan con
`utils/build-strong-lexicon-es.mjs` a partir de:

- **es-419_uhl** — Léxico hebreo y arameo bíblico en español, una entrada por número de Strong.
  <https://git.door43.org/es-419_gl/es-419_uhl> (Idiomas Puentes / unfoldingWord).
  Adaptación del *UBS Dictionary of Biblical Hebrew* © United Bible Societies, 2023, adaptado a su vez
  del *Semantic Dictionary of Biblical Hebrew* © 2000-2023 United Bible Societies. Las Sociedades Bíblicas
  Unidas no han revisado ni avalan esta adaptación. 73 entradas se tradujeron del *Strong's Hebrew Dictionary*
  (Open Scriptures Hebrew Bible Project, CC BY 4.0; texto de Strong en dominio público).
- **es-419_ugl** — Léxico griego bíblico en español, una entrada por número de Strong.
  <https://git.door43.org/es-419_gl/es-419_ugl> (Idiomas Puentes / unfoldingWord).
  Adaptación del *UBS Dictionary of Biblical Greek* © United Bible Societies. 22 entradas se tradujeron del
  *Strong's Greek Dictionary* vía unfoldingWord (`en_ugl`).
- **bcv-commons/strongs** (`glosses/spa.tsv`) — glosas cortas en español por código Strong.
  <https://huggingface.co/datasets/bcv-commons/strongs> (BCV Commons; datos derivados del diccionario UBS
  y glosas generadas con LLM).
- **Licencia: Creative Commons Atribución-CompartirIgual 4.0 Internacional (CC BY-SA 4.0)** —
  <https://creativecommons.org/licenses/by-sa/4.0/>.

Cambios hechos para esta app (`utils/build-strong-lexicon-es.mjs` y `utils/build-strong-shards.mjs`):
- Fusión de las fichas individuales de Door43 en un mapa `strong → { lemma, translit, gloss, definition, morph, source? }`.
- División del mapa en shards deterministas `public/data/strongs/es/shards/{H0..H9,G0..G9}.json` + `manifest.json` (letra + primer dígito de la base a 4 dígitos). El runtime carga solo el shard del código consultado.
- Definición por entrada a partir de sus sentidos (`definition: glosas`); se omiten referencias y códigos de dominio.
- Glosa corta: la de `bcv-commons` (prefiriendo `ubs-dict`/`lexicon` sobre LLM) o, si falta, la del léxico Door43.
- Transliteración y categoría gramatical de respaldo tomadas del léxico inglés (STEPBible) cuando faltan.
- `glosses_es.json`: mapa `strong → glosa corta` para las glosas de los tokens del interlineal.

## Léxico Strong en inglés (respaldo)
`public/data/strongs/en/shards/{H0..H9,G0..G9}.json` + `manifest.json` se usan cuando un código Strong
no tiene entrada en español (la UI lo marca con «(en inglés)»). Se derivan de la carpeta `lexicon/` del mismo repositorio
**GabeBrPierce/bible-interlinear**, a su vez derivada de los léxicos de **STEPBible**:

- **TBESH** — Translators Brief lexicon of Extended Strongs for Hebrew (hebreo), resumen de
  **BDB** (Brown-Driver-Briggs Hebrew and English Lexicon, dominio público).
- **TBESG** — Translators Brief lexicon of Extended Strongs for Greek (griego), resumen de
  **Abbott-Smith** (A Manual Greek Lexicon of the New Testament).
- Fuente: **STEPBible** — <https://stepbible.org/>.
- **Licencia: CC BY 4.0** — <https://creativecommons.org/licenses/by/4.0/>.

Cambios hechos para esta app (`utils/build-interlinear-data.mjs` y `utils/build-strong-shards.mjs`):
- Fusión de las 24.091 fichas individuales en un mapa `strong → { lemma, translit, gloss, definition, morph, source? }`.
- División del mapa en shards deterministas `public/data/strongs/en/shards/` + `manifest.json`; el runtime carga solo el shard necesario.
- Sin cambios en el texto de las definiciones.

## Comentarios históricos por temporadas
`public/data/commentaries/` se genera con `utils/build-commentaries.py` a partir de:

- **Logia open data** — <https://logia.faith/open-data> (código y datos: <https://github.com/jdegreef/logia>).
  78.163 excerpts de 35 autores, 21 libros; **CC0 1.0**. Textos originales en inglés; los títulos de obra
  y los nombres de autor mostrados en la app se presentan en español como etiqueta de UI.
- **rust-sword-modules** — <https://github.com/garridolecca/rust-sword-modules>. Textos en dominio público;
  el indexado por versículo y los archivos JSON están bajo **CC0 1.0**. Módulos incluidos:
  `jfb`, `barnes-notes`, `keil-delitzsch`, `catena-aurea` y `geneva-notes`.
- **bibliaco-dados** — <https://github.com/joathanmf/bibliaco-dados>, release `classicos-en-2026-10-19`.
  Obra incluida: `adam-clarke` (Adam Clarke, *Commentary and Critical Notes on the Holy Bible*),
  dominio público.
- **Contemporáneo / Acceso Abierto**: por ahora no hay una fuente clara con licencia abierta; la temporada
  se genera vacía con `"pending": true` (aviso «En preparación» en la UI).

Cambios hechos por el pipeline:
- Normalización de cada comentario a `{ era, author, work, ref, from, to, html }`.
- Conversión de Markdown/texto plano a HTML en el build (conversor propio, sin dependencias); el HTML
  de los módulos sword se sanea (etiquetas seguras, sin atributos ni scripts).
- Agrupación en archivos por temporada, libro y capítulo (`{era}/{bookFile}/{chapter}.json`); índice
  `index.json` con temporadas, autores y cobertura.
- Temporadas: `patristic` (Padres de la Iglesia), `medieval` (Edad Media), `reformation` (Reforma),
  `enlightenment` (Ilustración / Post-Reforma), `modern` (Modernos) y `contemporary`
  (Contemporáneo / Acceso Abierto).
