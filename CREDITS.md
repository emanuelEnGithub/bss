# Créditos y licencias — Study Suite / BBS

## Iconos
- **Material Symbols Rounded** — <https://fonts.google.com/icons> (Google LLC).
  Licencia **Apache 2.0**. Sprite local en `public/icons/material-symbols.svg`;
  texto de licencia en `public/icons/LICENSE-APACHE-2.0.txt`.

## Texto bíblico
- **Reina-Valera 1909** (dominio público), dividida por capítulos en `public/data/rv1909/`.

### Versiones adicionales (`public/data/versions/`)
Generadas con `utils/build-versions.mjs` desde las fuentes descargadas en `utils/src/` (no versionadas).

| Versión | Fuente | Licencia |
| --- | --- | --- |
| **RV1865** — Reina-Valera 1865 | `scrollmapper/bible_databases` → `formats/json/SpaRV1865.json`, a partir del módulo `SpaRV1865` de CrossWire (Ministerios Valera 1865) | Dominio público; edición digital 2018 bajo CC0 |
| **Oso1569** — Biblia del Oso 1569 | `psdann/biblias-espanol-json` → `Spanish1569Bible.json` (texto de Casiodoro de Reina, 1569) | Dominio público por antigüedad. El repositorio de la digitalización no trae archivo `LICENSE` explícito: la licencia de la digitalización queda **pendiente de verificar**; mientras tanto se toma tal cual y se cita la fuente |
| **VBL** — Versión Biblia Libre | <https://ebible.org/spavbl/> (USFM) | © 2018–2020 Jonathan Gallagher y Shelly Barrios de Avila; **CC BY-SA 4.0** |
| **BLM** — Santa Biblia Libre para el Mundo | <https://ebible.org/spablm/> (USFM) | Dominio público (David Williams y Michael Paul Johnson). Borrador de traducción |
| **BES** — La Biblia en Español Sencillo | <https://ebible.org/spabes/> (USFM) | Dominio público (AudioBiblia.org, Irma Flores) |

Cambios hechos para esta app (`utils/build-versions.mjs`):
- Conversión de USFM y de JSON a `Segment[]` por capítulo en `public/data/versions/{id}/{libro}/{capítulo}.json`.
- Se quitan marcadores USFM (`\w`, `\f`, `\x`, `\add`, etc.); se conserva el texto.
- Solo se incluyen los 66 libros canónicos (se excluye el material deuterocanónico de BLM).
- `manifest.json` con id, nombre, abreviatura, año, licencia, complejidad y libros.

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

## Diccionario bíblico (Aquifer Open Bible Dictionary, español)
`public/data/dictionary-aquifer/` se genera con `utils/build-aquifer-dictionary.mjs` a partir de:

- **BibleAquifer/AquiferOpenBibleDictionary** — <https://github.com/BibleAquifer/AquiferOpenBibleDictionary>,
  edición española (`spa/json/*.json` y `spa/metadata.json`).
- **Aquifer Open Bible Dictionary** © 2026 [Mission Mutual](https://missionmutual.org). Adaptación de
  *Tyndale Open Bible Dictionary* © 2023 Tyndale House Publishers.
- **Licencia: Creative Commons Atribución-CompartirIgual 4.0 Internacional (CC BY-SA 4.0)** —
  <https://creativecommons.org/licenses/by-sa/4.0/>. Esta licencia del contenido es independiente
  de la licencia MIT del código de BSS.

Cambios hechos para esta app (`utils/build-aquifer-dictionary.mjs` y `utils/aquifer-title-corrections.json`):
- Importación exclusiva del contenido español en JSON; se descartan PDF, DOCX, Markdown y otros idiomas.
- Conversión de referencias bíblicas `BBCCCVVV` y enlaces internos de Aquifer a controles navegables de BSS;
  las referencias fuera del canon de 66 libros o no presentes en RV1909 se marcan como no disponibles.
- Saneamiento del HTML: se permiten solo etiquetas seguras, sin scripts, estilos, eventos ni atributos inseguros.
- Títulos: se conserva el título original del proveedor, se añade título canónico, alias y motivo de corrección;
  10 correcciones explícitas verificadas y 40 títulos ingleses sustituidos por el H1 español.
- Deduplicación de 2 pares de artículos con contenido exactamente duplicado, conservando identificadores y relaciones.
- Clasificación funcional (artículo completo, entrada breve, remisión pura, entrada puente), resolución segura de
  remisiones y detección explícita de ciclos y destinos rotos.
- Índice de búsqueda normalizado e indexación de artículos por fragmentos para carga bajo demanda y uso offline.
- La atribución completa y el detalle de cambios están en `public/data/dictionary-aquifer/attribution.json`
  y en la vista «Diccionario bíblico → Atribución y licencia».

## Referencias cruzadas
`public/data/crossrefs/` se genera con `utils/build-crossrefs.py` a partir de:

- **Treasury of Scripture Knowledge (TSK)** — dominio público, empaquetada como JSON en
  **j0sue-dev/Comentarios** (`es/tsk/tsk.json.xz`, <https://github.com/j0sue-dev/Comentarios>).
- Cambios hechos para esta app: extracción de las referencias `[[ref:...]]` de cada versículo,
  etiquetas con los nombres de libro en español de `index.json`, eliminación de autorreferencias y
  duplicados, y límite de 16 enlaces por versículo. Salida: `public/data/crossrefs/{bookFile}_{chapter}.json`.

## Introducciones a los libros
`public/data/intros/books.json` se genera con `utils/build-book-intros.mjs` desde la **API oficial de
Wikipedia en español** (<https://es.wikipedia.org/w/api.php>), un extracto por cada uno de los 66 libros.
El texto de Wikipedia está bajo **Creative Commons Atribución-CompartirIgual 4.0 Internacional
(CC BY-SA 4.0)**. La app muestra el enlace a la fuente y la atribución «Fuente: Wikipedia (CC BY-SA 4.0)».

## Comentarios históricos por temporadas
`public/data/commentaries/` se genera con `utils/build-commentaries.py` a partir de:

### Fuentes en español (preferentes)
- **j0sue-dev/Comentarios** — <https://github.com/j0sue-dev/Comentarios> (Infobase).
  Módulos de comentarios de dominio público (CrossWire) con **traducción al español de Infobase**.
  Módulos usados: `es/matthew-henry/mhcc`, `es/jfb/jfb`, `es/ginebra/geneva`,
  `es/tomas-aquino/catena` y `es/wesley/wesley`. Cuando existe la versión española de una obra,
  esa versión sustituye a la edición inglesa (no se muestran las dos).
- Obras afectadas y atribución resultante: *Comentario a toda la Biblia* (Matthew Henry);
  *Comentario crítico y explicativo de toda la Biblia (JFB)* (Robert Jamieson, A. R. Fausset y David Brown);
  *Notas de la Biblia de Ginebra (1599)* (Teodoro de Beza); *Catena Aurea* (Tomás de Aquino);
  *Notas explicativas sobre el Nuevo Testamento* (John Wesley).
- **rust-sword-modules** (módulos ya en español): `calvin-es` (*Comentarios sobre la Biblia*, Juan Calvino)
  y `scio-evangelios` (*Notas a los Santos Evangelios (1790)*, Felipe Scío de San Miguel).
  Textos en dominio público; indexado CC0 1.0.

### Traducciones al español con LLM
- Los comentarios que **solo existen en inglés** (Padres de la Iglesia, Calvino, Adam Clarke,
  Keil-Delitzsch, Haydock, etc.) se traducen con un modelo de lenguaje (LLM) a través de un
  endpoint compatible con OpenAI, configurable con `TRANSLATE_BASE_URL`, `TRANSLATE_API_KEY` y
  `TRANSLATE_MODEL`.
- Script de lote: `utils/translate-commentaries.mjs`. Caché incremental en
  `utils/.cache/commentaries-es.json` (clave: hash del texto inglés normalizado), de modo que
  cada bloque se traduce una sola vez. Los JSON finales guardan `text_es` y conservan `text_en`.
- Traducción bajo demanda: si un bloque no tiene `text_es`, la UI muestra el original con un botón
  «Traducir». Ese botón traduce solo ese bloque y lo guarda en IndexedDB; nunca se traduce todo el
  corpus al cargar.
- **Aviso:** estas traducciones son automáticas y pueden contener errores; no son traducciones
  oficiales ni revisadas por las iglesias o editoriales citadas.
- **Marca en la UI:** los JSON no guardan un flag de traducción. La app aplica la regla
  «hay texto original (`text_en`) y hay `text_es` → traducción automática» y muestra en ese
  bloque la insignia discreta «Traducción automática no revisada». Las fuentes que ya venían
  en español (sin `text_en`) no llevan insignia.

### Fuentes en inglés (texto original, se conserva como `text_en`)

- **Logia open data** — <https://logia.faith/open-data> (código y datos: <https://github.com/jdegreef/logia>).
  78.163 excerpts de 35 autores, 21 libros; **CC0 1.0**. Textos originales en inglés; los títulos de obra
  y los nombres de autor mostrados en la app se presentan en español como etiqueta de UI.
- **rust-sword-modules** — <https://github.com/garridolecca/rust-sword-modules>. Textos en dominio público;
  el indexado por versículo y los archivos JSON están bajo **CC0 1.0**. Módulos incluidos:
  `jfb`, `barnes-notes`, `keil-delitzsch`, `catena-aurea`, `geneva-notes` y `scofield`
  (*Notas de referencia de la Biblia Scofield (1917)*, Cyrus I. Scofield, dominio público).
- **bibliaco-dados** — <https://github.com/joathanmf/bibliaco-dados>, release `classicos-en-2026-10-19`.
  Obra incluida: `adam-clarke` (Adam Clarke, *Commentary and Critical Notes on the Holy Bible*),
  dominio público.
- **Contemporáneo / Acceso Abierto**: por ahora no hay una fuente clara con licencia abierta; la temporada
  se genera vacía con `"pending": true` (aviso «En preparación» en la UI).

Cambios hechos por el pipeline:
- Normalización de cada comentario a `{ era, author, work, ref, scope, from, to, lang, html, text_en?, text_es?, key }`,
  con `scope` = `verse` o `chapter` y `lang` = `es` o `en` según el texto principal disponible.
- Autor y obra canónicos por obra (JFB, Keil-Delitzsch, Catena Aurea, Ginebra): un mismo comentario
  no se reparte entre varias etiquetas de autor.
- Deduplicación por `(temporada, autor, obra, from-to, hash del texto normalizado)` y similitud de
  texto (Jaccard ≥ 0,90) para eliminar duplicados casi idénticos.
- Agrupación de los fragmentos de una misma obra que cubren el mismo pasaje en una sola entrada.
- Conversión de Markdown/texto plano a HTML en el build (conversor propio, sin dependencias); el HTML
  de los módulos sword se sanea (etiquetas seguras, sin atributos ni scripts).
- Agrupación en archivos por temporada, libro y capítulo (`{era}/{bookFile}/{chapter}.json`); índice
  `index.json` con temporadas, autores y cobertura.
- Temporadas: `patristic` (Padres de la Iglesia), `medieval` (Edad Media), `reformation` (Reforma),
  `enlightenment` (Ilustración / Post-Reforma), `modern` (Modernos) y `contemporary`
  (Contemporáneo / Acceso Abierto).

<!-- INTRO-IMAGES:START -->
## Imágenes de las introducciones

Las imágenes de `public/data/intros/images/` se descargan en el build (`utils/build-book-intros.mjs`)
desde la API de Wikipedia en español / **Wikimedia Commons** y se guardan en local para funcionar sin red.
Si una descarga falla, la app muestra un placeholder local (`placeholder.svg`).

- `public/data/intros/images/01-1.jpg` — «La caída del hombre, por Lucas Cranach el Viejo». Autor: Lucas Cranach el Viejo. Licencia: Public domain. [Archivo original](https://commons.wikimedia.org/wiki/File:Adam-und-Eva-1513.jpg).
- `public/data/intros/images/01-2.jpg` — «El sacrificio de Isaac, por Andrea del Sarto». Autor: Andrea del Sarto. Licencia: Public domain. [Archivo original](https://commons.wikimedia.org/wiki/File:Andrea_del_Sarto_006.jpg).
- `public/data/intros/images/02-1.jpg` — «Los israelitas saliendo de Egipto, por David Roberts». Autor: David Roberts. Licencia: Public domain. [Archivo original](https://commons.wikimedia.org/wiki/File:David_Roberts-IsraelitesLeavingEgypt_1828.jpg).
- `public/data/intros/images/02-2.jpg` — «Decálogo de Jekuthiel Sofer (1768)». Autor: Jekuthiel Sofer. Licencia: Public domain. [Archivo original](https://commons.wikimedia.org/wiki/File:Decalogue_parchment_by_Jekuthiel_Sofer_1768.jpg).
- `public/data/intros/images/19-1.jpg` — «Salterio de San Floriano». Autor: Desconocido Unknown (Wawel Castle scriptorium). Licencia: Public domain. [Archivo original](https://commons.wikimedia.org/wiki/File:Psa%C5%82terz_florianski1.jpg).
- `public/data/intros/images/19-2.jpg` — «Salterio de Utrecht». Autor: Unknown monks c. 800. Licencia: Public domain. [Archivo original](https://commons.wikimedia.org/wiki/File:Utrecht_Psalter_(cropped).jpg).
- `public/data/intros/images/40-1.jpg` — «Evangelio de Mateo, códice de la escuela de Ada». Autor: Meister der Ada-Gruppe. Licencia: Public domain. [Archivo original](https://commons.wikimedia.org/wiki/File:Meister_der_Ada-Gruppe_002.jpg).
- `public/data/intros/images/40-2.jpg` — «Monograma Chi-Rho del Libro de Kells». Autor: Wikimedia Commons. Licencia: Public domain. [Archivo original](https://commons.wikimedia.org/wiki/File:KellsFol034rChiRhoMonogram.jpg).
- `public/data/intros/images/43-1.jpg` — «Evangelio de Juan, Codex Aureus de Echternach». Autor: Wikimedia Commons. Licencia: Public domain. [Archivo original](https://commons.wikimedia.org/wiki/File:Codexaureus_25.jpg).
- `public/data/intros/images/43-2.jpg` — «Papiro P52 (recto), fragmento del Evangelio de Juan». Autor: Papyrologist Bernard Grenfell (1920), as preserved at the John Rylands Library . Photo: courtesy of JRUL.. Licencia: Public domain. [Archivo original](https://commons.wikimedia.org/wiki/File:P52_recto.jpg).
- `public/data/intros/images/66-1.jpg` — «El Apocalipsis, icono bizantino». Autor: Desconocido Unknown author. Licencia: Public domain. [Archivo original](https://commons.wikimedia.org/wiki/File:Apokalipsis_XVI.jpg).
- `public/data/intros/images/66-2.jpg` — «Los cuatro jinetes del Apocalipsis, por Alberto Durero». Autor: Alberto Durero. Licencia: Public domain. [Archivo original](https://commons.wikimedia.org/wiki/File:Durer_Revelation_Four_Riders.jpg).
<!-- INTRO-IMAGES:END -->

## Buscador bíblico — MCR 3.0 (datos lingüísticos del español)

- **Multilingual Central Repository (MCR) 3.0** — IXA Group, Universidad del País Vasco.
  Sitio oficial: <https://adimen.ehu.eus/web/MCR/>.
- Datos utilizados: **lemas y synsets del español** (`wn-data-spa.tab`), distribuidos por
  **Open Multilingual Wordnet (OMW) 1.4** en el paquete `omw-1.4.zip` de NLTK
  (`omw-1.4/mcr/wn-data-spa.tab`), descargado de
  <https://raw.githubusercontent.com/nltk/nltk_data/gh-pages/packages/corpora/omw-1.4.zip>.
- **Licencia de los datos españoles: Creative Commons Attribution 3.0 Unported (CC BY 3.0)** —
  <https://creativecommons.org/licenses/by/3.0/>. Copia de licencia y cita original en
  `utils/sources/mcr30/LICENSE` y `utils/sources/mcr30/citation.bib`.
  La licencia del software UKB (que permite consultar MCR) no se aplica a estos datos.
- Atribución y cita requerida:
  González-Agirre, A., Laparra, E. y Rigau, G. (2012). *Multilingual Central Repository
  version 3.0: upgrading a very large lexical knowledge base*. Proceedings of the 6th
  Global WordNet Conference (GWC 2012), Matsue.
- Datos incorporados en la app (generados por `utils/build-mcr-es.mjs`): únicamente lemas
  normalizados y términos del mismo synset (sinónimos) en `public/data/linguistic/mcr-es/`.
  No se incluye la base MCR completa ni el WordNet inglés.
- Limitación conocida: la tabla OMW de MCR 3.0 utilizada no contiene enlaces derivativos;
  la búsqueda amplia usa reglas morfológicas españolas explícitas y verificadas contra el
  corpus y los lemas MCR (ver `docs/MCR_SEARCH_REPORT.md`).
