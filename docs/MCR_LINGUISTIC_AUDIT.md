# Auditoría de calidad lingüística y corrección del buscador bíblico

Fecha: 31 de diciembre de 2026. Ámbito: búsqueda relacionada (MCR 3.0) y búsqueda amplia (familias léxicas) de BSS. Sin IA, sin embeddings, sin servicios externos y sin dependencias nuevas. Los datos MCR conservan su procedencia y licencia (MCR 3.0, IXA Group, CC BY 3.0, vía OMW 1.4/NLTK).

Informes generados por los scripts reproducibles:

- `docs/linguistic-audit.md` / `docs/linguistic-audit.json` → `npm run audit:linguistic`
- `docs/linguistic-corpus.md` / `docs/linguistic-corpus.json` → `npm run evaluate:linguistic`

## 1. Resumen de problemas detectados

1. **La fuente OMW de MCR 3.0 solo contiene la relación `lemma`** (términos del mismo synset). No hay relaciones jerárquicas, asociativas ni derivativas. Por tanto, el problema no estaba en MCR ni en el extractor: estaba en **tratar cualquier término de un synset como sinónimo utilizable** y en elegir el sentido por frecuencia bruta del corpus.
2. **Selección de sentido sesgada por frecuencia**: «amor» elegía `09849598-n` (`amado, amor, cariño, cielo, corazón, sol`) porque `cielo`, `corazón` y `sol` son muy frecuentes en la Biblia. Ese synset es de tratamiento cariñoso, no de sinonimia bíblica útil.
3. **Synsets heterogéneos y asociaciones temáticas tratadas como sinonimia**: 594 synsets tienen más de 4 términos (hasta 27). Incluyen tratamientos, expresiones y cohipónimos.
4. **Mezcla de relaciones**: formas flexionadas o derivadas de la consulta aparecían como sinónimos (p. ej. `amor → amado` vía `amar`); se detectaron 167 casos.
5. **Homógrafos por tildes**: `venia` (perdón) frente a `venía` (venir), `término`/`terminó`, etc. Se detectaron 152 lemas de riesgo y 289 exclusión(es) de sinónimos por este motivo.
6. **Nombres propios y palabras vacías** dentro de synsets (195 y 92 casos); frases y términos compuestos (10.245 pares) que no deben usarse como sinónimos de una palabra.
7. **Falsos positivos morfológicos en búsqueda amplia**: tablas verbales aplicadas a sustantivos por sufijo (`lugar` conjugado como verbo), derivaciones por sufijo sin control semántico (`saber→sabor`, `estar→estante/estable/estación`, `orar→oro`, `probar→probable`, `elegir→elegante`, `pastar→pastor`, `errar→error`, `importar→importante`, `saber→sabio`) y falta de separación entre flexión y derivación en el diagnóstico.
8. **Diagnóstico incompleto**: no distinguía sentidos descartados de sinónimos usados, ni flexiones de derivaciones, ni mostraba los términos excluidos y su motivo.

## 2. Entradas examinadas

Recorrido completo con `npm run audit:linguistic`:

| Concepto | Total |
| --- | ---: |
| Lemas MCR examinados | 35.919 |
| Synsets examinados | 38.340 |
| Pares lema-synset únicos examinados | 57.221 |
| Filas `lemma` en la fuente OMW | 57.764 (543 duplicadas, 349 filtradas) |
| Relaciones distintas en la fuente | 1 (`lemma`) |
| Relaciones derivativas en la fuente | 0 |
| Lemas con algún synset de varios términos | 21.033 |
| Sentidos evaluados | 40.763 |
| Lemas con expansión relacionada aplicada | 3.649 |
| Sinónimos aplicados (aristas lema→sinónimo) | 4.301 |
| Lemas del corpus auditados para familias | 5.734 |
| Flexiones aceptadas (en esos lemas) | 16.785 |
| Derivaciones aceptadas (en esos lemas) | 315 |
| Riesgos de homografía por tildes documentados | 152 |

En el corpus de evaluación se probaron 34 consultas (26 conceptos bíblicos + 8 polisémicos/homónimos) en los tres modos sobre RV1909.

## 3. Inconsistencias detectadas (por categoría)

Las cifras son conteos por categoría y **pueden solaparse**; no representan entradas únicas. El detalle completo (incluidos ejemplos y todas las exclusiones) está en `docs/linguistic-audit.json`.

| Categoría | Severidad | Detectados | Tratamiento |
| --- | --- | ---: | --- |
| Synsets heterogéneos (>4 términos) | alta | 594 synsets | Excluidos de la expansión relacionada |
| Asociación débil / apoyo de sinonimia insuficiente | alta | 9.095 términos | No se aplican como sinónimo |
| Relación morfológica dentro de un synset | alta | 167 (100 flexión, 67 derivación) | Excluida como sinónimo; clasificada como morfológica |
| Homógrafos por tildes | alta | 289 términos | Excluidos |
| Derivaciones sospechosas o de confianza media | alta | 75 | 13 exclusiones léxicas aplicadas sobre el corpus (15 reglas auditadas) + 62 formas de confianza media marcadas |
| Sinónimo con presencia insuficiente en el corpus | media | 15.418 | No se aplica |
| Nombre propio en synset | media | 195 | Excluido |
| Sentido sin puntuación suficiente o sin sinónimos válidos | media | 22.523 | No se expande; motivo en diagnóstico |
| Palabras terminadas en -ar/-er/-ir que no son verbos | media | 49 (lemas del corpus con categoría MCR no verbal) | Solo plural regular según categoría MCR |
| Frases y palabras vacías | baja | 10.337 | No se expanden como sinónimo |
| Lemas sin información suficiente (sin synsets con sinónimos o sin sentido válido) | baja | 32.270 | Solo forma original; se informa |
| Variantes de familia descartadas | baja | 90.083 | No se usan; motivo en diagnóstico |
| Duplicados en la fuente, autobucles y pares mutuos | baja | 1.133 | Duplicados eliminados; sin autobucles; la expansión es de profundidad 1 |

Totales por severidad: **alta 10.220**, **media 38.185**, **baja 133.823**. Estas cifras incluyen señales esperadas del funcionamiento conservador (p. ej. variantes no presentes en el corpus), no solo errores.

## 4. Correcciones aplicadas

1. **Selección conservadora de sentido en MCR** (`src/core/search/mcr.ts`): un solo sentido por lema; synsets de más de 4 términos descartados por heterogéneos; apoyo de sinonimia entre sentidos; umbrales `apoyo ≥ 0,26`, `frecuencia del sinónimo ≥ 5`, `puntuación de sentido ≥ 0,75`; exclusión de sinónimos con relación morfológica, homógrafos, nombres propios, palabras vacías, frases o términos poco frecuentes; bloqueo de consultas ambiguas que son también forma verbal de otro verbo (`amo`, `venia`, `vino`); sin recursión. Si ningún sentido supera los criterios, no se expande y se explica por qué.
2. **Apoyo de sinonimia** (fórmula): para consulta `q` y candidato `t`, `apoyo = sqrt((sentidos_compartidos/|sentidos(q)|) · (sentidos_compartidos/|sentidos(t)|))`. Un término que solo coincide con la consulta en un synset aislado y muy polisémico no llega al umbral. Así se evita elegir un sentido por la frecuencia bruta de sus palabras.
3. **Recurso MCR corregido** (`utils/build-mcr-es.mjs`): `meta.json` pasa a esquema 2; se corrige `pairCount` a **57.221** pares únicos (antes 57.415 por duplicados de la fuente); se añaden estadísticas de synsets y de relaciones; se genera `quality.json` con número de sentidos, categorías MCR, forma original y **riesgos de homografía por tildes** (reglas de acentuación comparando forma MCR y forma dominante del corpus). Los shards mantienen su formato. La tabla OMW solo tiene `lemma`; no se inventaron relaciones.
4. **Familias léxicas** (`src/core/search/morphology.ts`): tablas verbales solo para verbos MCR (los sustantivos usan plural regular); derivaciones con patrones cerrados validados en corpus **y** lema MCR; filtro de categoría MCR; bloqueo de homógrafos; raíz mínima; **15 exclusiones léxicas auditadas** (13 aplicadas sobre los lemas del corpus; `saber→sabor`, `probar→probable`, `elegir→elegante`, `orar→oro`, `estar→estante/estantes/estable/estables/estacion/estaciones`, `pastar→pastor`, `errar→error`, `importar→importante/importantes`, `saber→sabio`); derivaciones nominales cerradas (`-oso/-osa/-osos/-osas`, `-osamente`, `en-…-ar/ado`) y formas de género/número de una base derivada verificada. Cada variante guarda lema de origen, forma, tipo (`inflection`/`derivation`), regla, procedencia y confianza (`alta`/`media`); las descartadas guardan motivo y no participan.
5. **Diagnóstico estructurado** (`src/core/search/types.ts`, `planner.ts`, `src/features/search/index.ts`, `styles.css`): el plan guarda `diagnostics.mcr` (synsets usados, sinónimos usados, sentidos descartados con todos sus términos y motivos, relaciones semánticas excluidas, términos sin entrada) y `diagnostics.family` (flexiones usadas, derivaciones usadas, variantes descartadas). El panel muestra secciones separadas y solo los términos aplicados se presentan como usados; los descartados aparecen marcados como «no usados».
6. **Pruebas**: `tests/linguisticQuality.test.mjs` (9 pruebas) convierte «amor» en regresión permanente y cubre selección conservadora, homógrafos, ambigüedad verbal, separación flexión/derivación, exclusiones auditadas, fidelidad del diagnóstico en las 34 consultas, relevancia y datos/auditoría. `tests/search.test.mjs` se actualizó (el caso de varios sentidos usa «fe»; «corazón» ya no expande).

## 5. Cambios en el algoritmo (detalle)

### Búsqueda relacionada
- Se evalúan todos los sentidos del término con `evaluateSenses` y se registra cada término candidato con su motivo de aceptación o descarte.
- Se rechaza el synset completo si tiene más de 4 términos (heterogéneo).
- Se rechaza un candidato si: es frase/no léxico, palabra funcional, nombre propio, homógrafo por tildes, tiene relación morfológica con la consulta (flexión o derivación, incluso mediada por un verbo: `amado → amar → amor`), apoyo `< 0,26`, o frecuencia en el corpus `< 5`.
- Se puntúa cada sentido como `apoyo_medio × ln(1 + frecuencia_total)` y se exige `≥ 0,75`; se elige un único sentido (empate por id). Los demás se muestran como alternativas descartadas con su motivo (nunca se fusionan sus términos).
- Término ambiguo (lema MCR que además es forma verbal regular de otro verbo MCR sin derivación verificada): no se expande (`amo`, `venia`, `vino`).
- Expansión de profundidad 1: sin recursión, sin autobucles, sin duplicados.

### Búsqueda amplia
- La flexión se decide por categoría MCR: verbos (`v`) usan tablas regulares; sustantivos/adjetivos usan plural regular. Se eliminó la conjugación por sufijo de no verbos.
- La derivación usa patrones explícitos, exige presencia en corpus y lema MCR (salvo adverbio `-mente`/`-osamente` sobre base derivada verificada y formas de género/número de una base ya aceptada), comprueba categoría MCR, homografía, raíz mínima y exclusiones auditadas.
- Se separan claramente flexión y derivación en las variantes y en el diagnóstico; no se amplía recursivamente.

## 6. Resultados del corpus de pruebas

`npm run evaluate:linguistic` (RV1909, 34 consultas: 26 conceptos + 8 polisémicos/homónimos):

- **Casos positivos: 6/6**. Ejemplos: `amar` (relacionada) recupera Romanos 7:18, 2 Corintios 8:11 y Filipenses 2:13 por «querer» sin «amar»; `fe` recupera 40 pasajes por «confianza» sin «fe» (2 Reyes 18:19, Job 4:6, …); `salvación` recupera 22 pasajes por «redencion»; `amor` recupera 4 pasajes por «afecto» (Romanos 1:31, Efesios 1:5, 1 Tesalonicenses 4:5, 2 Timoteo 3:3); `amar` en amplia recupera por flexión y por derivación.
- **Casos negativos: 10/10**. `amor` no usa cielo/sol/corazón/amado; `gracia` no usa aire/garbo/broma/chiste; `perdón` no usa `venia`; `corazón` no usa alma/centro/medio/ojo/cielo/amor; `saber` no deriva `sabor`; `estar` no deriva estante/estable/estación; `elegir` no deriva elegante; `orar` no usa `oro` ni como flexión ni como derivación; `venia` no expande a perdón; `amo` no expande a dueño/propietario.
- **Cobertura**: la búsqueda relacionada añade resultados en 10/34 consultas y la amplia en 20/34. Es un resultado deliberadamente conservador: los conceptos sin sinónimos verificados en MCR (misericordia, gracia, justicia, esperanza, pecado, arrepentimiento, santidad, sabiduría, perdón, paz, gloria, carne, muerte, luz, tinieblas, reino, verdad, alianza, adoración, corazón, cielo, sol) no se expanden y el diagnóstico explica el motivo.
- Sinónimos aplicados en el corpus: `amar→querer`, `fe→confianza`, `salvación→redencion`, `amor→afecto, cariño`, `conocimiento→conciencia`, `ira→colera`, `espíritu→animo`, `vida→existencia`, `temor→miedo`, `mundo→universo`.
- Valoración de utilidad: la expansión no perjudica la búsqueda exacta (no modifica el modo exacto) y solo añade resultados etiquetados como sinónimo/familia por debajo de los exactos. Casos de confianza media que conviene revisar humanos: `conocimiento→conciencia`, `espíritu→animo`, `vida→existencia`, `mundo→universo`, `ira→colera`.

## 7. Ejemplo antes / después de «amor»

**Antes**

- MCR: sentido usado `09849598-n` (`amado, amor, cariño, cielo, corazón, sol`); sinónimos usados: `corazón, cielo, sol, amado, cariño`; alternativas no aplicadas `01132148-n`, `04627000-n`, `04627241-n`.
- Familia: `amores` (flexión).
- Resultado: el modo relacionado añadía resultados por cielo/sol/corazón/amado, es decir, por asociación temática y forma morfológica.

**Después**

- MCR: sentido usado `04627241-n` (`afecto, amor, cariño, ternura`); sinónimos usados **`afecto, carino`** (apoyo 0,27; confianza media).
- Sentido `09849598-n` **descartado** por synset demasiado grande (6 términos); sus términos `amado, amor, carino, cielo, corazon, sol` quedan documentados como no usados.
- Al evaluar `09849598-n` sin el límite de tamaño, `amado` se clasifica como **relación morfológica** (`amado` es forma de `amar`; `amor` deriva de `amar`), no como sinónimo; `cielo`, `sol` y `corazón` se excluyen por apoyo insuficiente.
- Otros sentidos (`04627000-n`, `01132148-n`, `05813229-n`, `07488340-n`, `07543288-n`, `13931889-n`) quedan como alternativas descartadas con su motivo.
- Búsqueda relacionada: 164 resultados frente a 160 exactos; +4 pasajes por `afecto`, todos etiquetados como sinónimo. `amores` no se usa como sinónimo semántico.
- Búsqueda amplia: flexión `amores`; derivaciones `amoroso, amorosa, amorosos, amorosamente, enamorado, enamorada, enamorados` (177 resultados). Cada variante lleva tipo, regla, procedencia y confianza.

## 8. Archivos modificados

- Motor/datos léxicos: `src/core/search/mcr.ts`, `src/core/search/morphology.ts`, `src/core/search/planner.ts`, `src/core/search/types.ts`.
- Interfaz: `src/features/search/index.ts`, `src/features/search/styles.css`.
- Extracción de datos: `utils/build-mcr-es.mjs`.
- Scripts de auditoría/evaluación: `utils/audit-linguistic.mjs`, `utils/evaluate-linguistic-corpus.mjs`.
- Datos regenerados: `public/data/linguistic/mcr-es/meta.json`, `public/data/linguistic/mcr-es/quality.json`, shards `public/data/linguistic/mcr-es/shards/*.json`.
- Pruebas: `tests/linguisticQuality.test.mjs` (nuevo), `tests/search.test.mjs` (actualizado).
- Scripts npm: `package.json` (`audit:linguistic`, `evaluate:linguistic`).
- Documentación e informes: `docs/MCR_LINGUISTIC_AUDIT.md`, `docs/linguistic-audit.md/.json`, `docs/linguistic-corpus.md/.json`, `docs/ARCHITECTURE.md`, `docs/MCR_SEARCH_REPORT.md`.

## 9. Cambios en los datos de MCR

- Fuente: sin cambios; se mantiene `utils/sources/mcr30/` con `LICENSE`, `citation.bib` y la cabecera CC BY 3.0.
- `meta.json`: esquema 2, `pairCount` corregido (57.221), estadísticas de synsets y pares, tipos de relación declarados (`lemma` únicamente; derivativas 0).
- `quality.json` (nuevo): 35.919 lemas con nº de sentidos, categorías MCR y forma original; 152 riesgos de homografía por tildes con forma MCR y forma dominante del corpus.
- Shards: regenerados con el mismo formato; sin relaciones inventadas.

## 10. Falsos positivos conocidos y limitaciones restantes

- **`amo`/`amó`**: la normalización sin tildes confluye formas. En búsqueda amplia de `amar` se incluye `amo` como flexión (es una forma válida: «yo amo»), pero el corpus también contiene `amó`. Se bloqueó la expansión relacionada de la consulta `amo`, no la flexión de `amar`. `quality.json` no detecta este caso porque la forma dominante del corpus es `amo`.
- **Detección de homógrafos no exhaustiva**: compara solo la forma más frecuente del corpus; si la forma ambigua no es la dominante (o comparte acentuación), no se detecta.
- **Flexión irregular**: no se generan formas irregulares (`tengo`, `fui`, `soy`); solo aparecen si están en corpus/MCR. `saber→sabio` se excluyó explícitamente por ser una forma irregular mal generada.
- **Selección de sentido no contextual**: no usa el contexto de la consulta ni IA; casos de confianza media (`conocimiento→conciencia`, `espíritu→animo`, `vida→existencia`, `mundo→universo`, `ira→colera`) son sinónimos válidos de un sentido de MCR, pero no necesariamente el sentido más frecuente en usos bíblicos. Se marcan como confianza media; falta revisión humana opcional.
- **Cobertura limitada de MCR/OMW**: no hay sinónimos para varios conceptos bíblicos frecuentes ni relaciones derivativas/jerárquicas; no se inventan.
- **Derivación nominal cerrada**: solo patrones `-oso/-osa/-osamente` y `en-…-ar/ado` además de los verbales; no es un analizador morfológico completo.
- **Interfaz no revisada visualmente**: los cambios de diagnóstico se verificaron por typecheck, pruebas, build y smoke HTTP, no por inspección visual ni táctil.
- **Revisión de los 15 casos de exclusión auditada**: son decisiones léxicas documentadas en `DERIVATION_EXCLUSIONS`; conviene que un lingüista las valide antes de publicar.

## 11. Verificaciones ejecutadas

- `npm run typecheck`: correcto.
- `npm test`: 211 pruebas, 211 aprobadas, 0 fallidas (incluye `tests/linguisticQuality.test.mjs`).
- `npm run audit:linguistic`: correcto; informes regenerados.
- `npm run evaluate:linguistic`: positivo 6/6, negativo 10/10.
- La búsqueda exacta no se modificó; sus pruebas siguen pasando.
