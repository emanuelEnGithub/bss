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

Cambios hechos para esta app (`utils/build-interlinear-data.mjs`):
- Agrupación de los versículos por libro y capítulo de la RV1909 (`{bookFile}/{chapter}.json`).
- Conservación solo de los campos `original`, `translit`, `strongs`, `morph` y `gloss` de cada palabra.
- Generación de `public/data/interlinear/index.json` con la cobertura por libro.

## Léxico Strong
`public/data/strongs/lexicon.json` se deriva de la carpeta `lexicon/` del mismo repositorio
**GabeBrPierce/bible-interlinear**, a su vez derivada de los léxicos de **STEPBible**:

- **TBESH** — Translators Brief lexicon of Extended Strongs for Hebrew (hebreo), resumen de
  **BDB** (Brown-Driver-Briggs Hebrew and English Lexicon, dominio público).
- **TBESG** — Translators Brief lexicon of Extended Strongs for Greek (griego), resumen de
  **Abbott-Smith** (A Manual Greek Lexicon of the New Testament).
- Fuente: **STEPBible** — <https://stepbible.org/>.
- **Licencia: CC BY 4.0** — <https://creativecommons.org/licenses/by/4.0/>.

Cambios hechos para esta app (`utils/build-interlinear-data.mjs`):
- Fusión de las 24.098 fichas individuales en un solo mapa `strong → { lemma, translit, gloss, definition, morph, testament, source? }`.
- Sin cambios en el texto de las definiciones.
