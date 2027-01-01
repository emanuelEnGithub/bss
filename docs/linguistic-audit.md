# Auditoría lingüística del buscador bíblico (MCR 3.0 y familias léxicas)

Generado: 2026-12-31T21:42:00.465Z

Este informe lo produce `npm run audit:linguistic` a partir de la biblioteca completa. El detalle íntegro está en `docs/linguistic-audit.json`.

## Totales examinados

| Concepto | Total |
| --- | ---: |
| Lemas MCR examinados | 35919 |
| Synsets examinados | 38340 |
| Pares lema-synset examinados | 57221 |
| Filas lemma en la fuente OMW | 57764 |
| Filas duplicadas o filtradas en la fuente | 543 duplicadas, 349 filtradas |
| Lemas con algún synset de varios términos | 21033 |
| Sentidos evaluados | 40763 |
| Lemas con expansión relacionada aplicada | 3649 |
| Sinónimos aplicados (aristas lema→sinónimo) | 4301 |
| Lemas del corpus auditados para familias | 5734 |
| Flexiones aceptadas (en esos lemas) | 16785 |
| Derivaciones aceptadas (en esos lemas) | 315 |

## Clasificación de problemas detectados

| Categoría | Severidad | Detectados | Corrección aplicada |
| --- | --- | ---: | --- |
| synsets-heterogeneos: Synsets con más de 4 términos (asociaciones temáticas o tratamientos mezclados con sinónimos; p. ej. amor 09849598-n: amado, cariño, cielo, corazón, sol). | alta | 594 | Excluidos de la expansión relacionada (motivo 'synset demasiado grande'); sus términos no se usan como sinónimos. |
| asociacion-debil: Términos de un synset con apoyo de sinonimia insuficiente entre los sentidos de consulta y candidato (asociación temática o sinónimo marginal). | alta | 9095 | No se aplican; umbral mínimo de apoyo 0.26. |
| relacion-morfologica-como-sinonimo: Formas flexionadas o derivadas de la consulta que aparecían como sinónimos en un synset (p. ej. amor→amado vía amar). | alta | 167 | Se clasifican como relación morfológica excluida, no como sinónimo. |
| homografos-tildes: Sinónimos MCR cuya forma más frecuente en el corpus tiene otra sílaba tónica (venia/venía, término/terminó, etc.). | alta | 289 | Se excluyen de la expansión; se documentan en quality.json (homographRisks). |
| sinonimo-raro: Sinónimos con frecuencia en el corpus menor que 5. | media | 15418 | No se aplican como sinónimos. |
| nombre-propio: Nombres propios dentro de synsets (p. ej. edén/cielo) que no deben usarse como sinónimo intercambiable. | media | 195 | Se excluyen de la expansión. |
| frases-y-palabras-vacias: Términos compuestos, palabras funcionales o términos demasiado cortos en synsets. | baja | 10337 | No se expanden como sinónimos de una palabra. |
| sentido-insuficiente: Sentidos descartados por puntuación insuficiente (< 0.75) o sin sinónimos válidos. | media | 22523 | No se expande la consulta; se muestra el motivo en el diagnóstico. |
| lemas-sin-informacion: Lemas sin synsets con sinónimos o sin ningún sentido que supere los criterios. Es el comportamiento conservador esperado. | baja | 32270 | Se busca solo la forma original; el diagnóstico lo indica explícitamente. |
| derivacion-sospechosa: Pares de derivación que el patrón formal aceptaría pero que no son parentesco real, o bien formas de confianza media. | alta | 75 | Los falsos positivos léxicos están en DERIVATION_EXCLUSIONS y se descartan en tiempo de ejecución; las formas de confianza media se marcan. |
| flexion-no-verbal: Palabras terminadas en -ar/-er/-ir que no son verbos y que antes recibían conjugación verbal por heurística de sufijo. | media | 49 | Se usa la categoría MCR: los no verbos reciben solo plural regular (lugar→lugares, mujer→mujeres). |
| variantes-descartadas: Candidatos de familia descartados y motivos (no presentes en corpus, no lema MCR, homógrafo, categoría incompatible, etc.). | baja | 90083 | Se registran en el diagnóstico como no usados. |
| duplicados-y-ciclos: Duplicados lema-synset en la fuente, autobucles y pares mutuos de sinónimos. | baja | 1133 | Duplicados eliminados en la extracción; sin autobucles; la expansión es de profundidad 1, por lo que los pares mutuos no generan ciclos de búsqueda. |

## Correcciones aplicadas

- **seleccion-sentido-conservadora**: Un solo sentido por lema; synsets de más de 4 términos descartados por heterogéneos; apoyo de sinonimia entre sentidos; umbral mínimo de apoyo, frecuencia y puntuación; sinónimos sin relación morfológica, homógrafos, nombres propios ni palabras vacías. (`src/core/search/mcr.ts`; datos: `public/data/linguistic/mcr-es/meta.json, quality.json`)
- **relaciones-mcr**: La fuente OMW de MCR 3.0 solo contiene la relación lemma (mismo synset). No se inventan relaciones jerárquicas, asociativas ni derivativas; las asociaciones temáticas de synsets grandes se excluyen en lugar de tratarse como sinonimia. (`utils/build-mcr-es.mjs`)
- **datos-compactados**: meta.json corregido: pairCount real (57221 pares únicos frente a 57415 filas con duplicados), estadísticas de synsets y relación declarada. Se añade quality.json con polysemia, categorías, formas originales y 152 riesgos de homografía por tildes. (`utils/build-mcr-es.mjs`)
- **flexion-vs-derivacion**: Cada variante de familia lleva lema de origen, forma, tipo (inflection/derivation), procedencia, confianza y regla. Las tablas verbales solo se aplican a verbos MCR; los sustantivos usan plural regular. (`src/core/search/morphology.ts`)
- **derivacion-controlada**: Derivaciones verificadas en corpus y MCR, con patrones cerrados, filtro de categoría, bloqueo de homógrafos, raíz mínima y lista de exclusiones léxicas auditadas (saber→sabor, estar→estante, etc.). Se añaden derivaciones nominales -oso/-osamente y en-...-ado. (`src/core/search/morphology.ts`; datos: `DERIVATION_EXCLUSIONS`)
- **diagnostico-estructurado**: El plan guarda diagnósticos separados: synsets usados, sinónimos usados, sentidos descartados, relaciones excluidas, flexiones, derivaciones y variantes descartadas. Solo lo usado participa en la consulta. (`src/core/search/planner.ts, src/features/search/index.ts`)

## Correcciones propuestas / pendientes

- **normalizacion-tildes**: La normalización sin tildes confluye homógrafos (amo/amó, venia/venía). quality.json detecta 152 lemas con sílaba tónica distinta a la forma dominante del corpus, pero la detección no es exhaustiva (solo compara la forma más frecuente). Propuesta: Añadir índice de formas superficiales acentuadas o lematización con acentos en una futura versión.
- **flexion-irregular**: Las flexiones irregulares (tener→tengo, ir→fui, ser→soy) no se generan si no aparecen por regla; solo se incluyen formas regulares presentes en el corpus. Propuesta: Integrar un analizador morfológico o tabla de irregulares verificada.
- **mcr-sin-sinonimos**: MCR/OMW no tiene sinónimos para varios conceptos bíblicos frecuentes (misericordia, gracia, justicia, esperanza, arrepentimiento, tinieblas, santidad...): el modo relacionado no expande y se indica en el diagnóstico. Propuesta: Complementar con otra fuente léxica española con licencia compatible y auditoría equivalente.
- **desambiguacion-contextual**: La selección de sentido no usa el contexto de la consulta; puede elegir un sentido válido pero no el más frecuente en usos bíblicos (p. ej. conocimiento→conciencia, espíritu→ánimo, confianza con apoyo medio). Propuesta: Revisión humana de los casos de confianza media y, si se desea, desambiguación manual por lema.

## Ejemplos por categoría

### synsets-heterogeneos (594)

```json
[
  {
    "synsetId": "05559256-n",
    "size": 27,
    "terms": [
      "ancas",
      "ano",
      "as de oros",
      "asentaderas",
      "asiento",
      "cachas",
      "cachetes",
      "cola"
    ]
  },
  {
    "synsetId": "00358431-v",
    "size": 19,
    "terms": [
      "asfixiarse",
      "caer muerto",
      "dejar de existir",
      "dinar",
      "entregar el alma",
      "espichar",
      "estirar la pata",
      "expirar"
    ]
  },
  {
    "synsetId": "00824767-v",
    "size": 17,
    "terms": [
      "amonestar",
      "censurar",
      "criticar",
      "dar una paliza",
      "discutir",
      "echar una reprimenda",
      "increpar",
      "llamar la atencion"
    ]
  },
  {
    "synsetId": "09917593-n",
    "size": 15,
    "terms": [
      "alevin",
      "chaval",
      "chico",
      "chiquelo",
      "chiquillo",
      "cria",
      "criatura",
      "crio"
    ]
  },
  {
    "synsetId": "13774404-n",
    "size": 15,
    "terms": [
      "avalancha",
      "barbaridad",
      "bestialidad",
      "burrada",
      "cantidad",
      "cumulo",
      "enormidad",
      "fajo"
    ]
  },
  {
    "synsetId": "08101937-n",
    "size": 14,
    "terms": [
      "abolengo",
      "arbol genealogico",
      "casta",
      "descendencia",
      "estirpe",
      "linaje",
      "linea",
      "linea de descendencia"
    ]
  },
  {
    "synsetId": "06611998-n",
    "size": 13,
    "terms": [
      "aguachirle",
      "bagatela",
      "baratija",
      "basura",
      "bobadas",
      "borra",
      "chorradas",
      "hojarasca"
    ]
  },
  {
    "synsetId": "06629610-n",
    "size": 13,
    "terms": [
      "adios",
      "adios muy buenas",
      "arrivederci",
      "au revoir",
      "auf wiedersehen",
      "buen dia",
      "bye",
      "bye bye"
    ]
  },
  {
    "synsetId": "00074790-n",
    "size": 12,
    "terms": [
      "blooper",
      "cagada",
      "caida",
      "cante",
      "chapuceria",
      "disparate",
      "embrollo",
      "equivocacion"
    ]
  },
  {
    "synsetId": "00883226-v",
    "size": 12,
    "terms": [
      "alardear",
      "bravear",
      "dragonear",
      "fachendear",
      "farolear",
      "gallardear",
      "gloriarse",
      "jactarse"
    ]
  },
  {
    "synsetId": "03990834-n",
    "size": 12,
    "terms": [
      "canamo",
      "cannabis",
      "chaqueton",
      "chocolate",
      "costo",
      "grifa",
      "hierba",
      "maria"
    ]
  },
  {
    "synsetId": "13977366-n",
    "size": 12,
    "terms": [
      "agitacion",
      "alboroto",
      "confusion",
      "conmocion",
      "disturbio",
      "lio",
      "movida",
      "quehacer"
    ]
  }
]
```

### asociacion-debil (9095)

```json
[
  {
    "lemma": "abanderar",
    "synsetId": "00511040-v",
    "term": "marcar",
    "reason": "apoyo de sinonimia insuficiente: asociación débil o sentido poco compartido",
    "detail": "apoyo 0.25 < 0.26"
  },
  {
    "lemma": "abandonar",
    "synsetId": "00613683-v",
    "term": "olvidar",
    "reason": "apoyo de sinonimia insuficiente: asociación débil o sentido poco compartido",
    "detail": "apoyo 0.08 < 0.26"
  },
  {
    "lemma": "abandonar",
    "synsetId": "00614057-v",
    "term": "desamparar",
    "reason": "apoyo de sinonimia insuficiente: asociación débil o sentido poco compartido",
    "detail": "apoyo 0.21 < 0.26"
  },
  {
    "lemma": "abandonar",
    "synsetId": "00614057-v",
    "term": "desasistir",
    "reason": "apoyo de sinonimia insuficiente: asociación débil o sentido poco compartido",
    "detail": "apoyo 0.21 < 0.26"
  },
  {
    "lemma": "abandonar",
    "synsetId": "00778885-v",
    "term": "guardar",
    "reason": "apoyo de sinonimia insuficiente: asociación débil o sentido poco compartido",
    "detail": "apoyo 0.08 < 0.26"
  },
  {
    "lemma": "abandonar",
    "synsetId": "00778885-v",
    "term": "reservar",
    "reason": "apoyo de sinonimia insuficiente: asociación débil o sentido poco compartido",
    "detail": "apoyo 0.10 < 0.26"
  },
  {
    "lemma": "abandonar",
    "synsetId": "02229055-v",
    "term": "entregar",
    "reason": "apoyo de sinonimia insuficiente: asociación débil o sentido poco compartido",
    "detail": "apoyo 0.05 < 0.26"
  },
  {
    "lemma": "abandonar",
    "synsetId": "00550117-v",
    "term": "cambiar",
    "reason": "apoyo de sinonimia insuficiente: asociación débil o sentido poco compartido",
    "detail": "apoyo 0.05 < 0.26"
  },
  {
    "lemma": "abandonar",
    "synsetId": "00613393-v",
    "term": "renunciar",
    "reason": "apoyo de sinonimia insuficiente: asociación débil o sentido poco compartido",
    "detail": "apoyo 0.14 < 0.26"
  },
  {
    "lemma": "abandonar",
    "synsetId": "00757544-v",
    "term": "renunciar",
    "reason": "apoyo de sinonimia insuficiente: asociación débil o sentido poco compartido",
    "detail": "apoyo 0.14 < 0.26"
  },
  {
    "lemma": "abandonar",
    "synsetId": "00757544-v",
    "term": "repudiar",
    "reason": "apoyo de sinonimia insuficiente: asociación débil o sentido poco compartido",
    "detail": "apoyo 0.21 < 0.26"
  },
  {
    "lemma": "abandonar",
    "synsetId": "01799235-v",
    "term": "fallar",
    "reason": "apoyo de sinonimia insuficiente: asociación débil o sentido poco compartido",
    "detail": "apoyo 0.15 < 0.26"
  }
]
```

### relacion-morfologica-como-sinonimo (167)

```json
[
  {
    "lemma": "aceleracion",
    "synsetId": "00330160-n",
    "term": "acelerar",
    "reason": "relación morfológica (derivation), no sinonimia",
    "detail": "aceleracion es derivado morfológico de acelerar"
  },
  {
    "lemma": "acelerar",
    "synsetId": "00330160-n",
    "term": "aceleracion",
    "reason": "relación morfológica (derivation), no sinonimia",
    "detail": "aceleracion es derivado morfológico de acelerar"
  },
  {
    "lemma": "actas",
    "synsetId": "06508112-n",
    "term": "acta",
    "reason": "relación morfológica (inflection), no sinonimia",
    "detail": "actas es forma flexionada de acta"
  },
  {
    "lemma": "alicate",
    "synsetId": "03966976-n",
    "term": "alicates",
    "reason": "relación morfológica (inflection), no sinonimia",
    "detail": "alicates es forma flexionada de alicate"
  },
  {
    "lemma": "alicates",
    "synsetId": "03966976-n",
    "term": "alicate",
    "reason": "relación morfológica (inflection), no sinonimia",
    "detail": "alicates es forma flexionada de alicate"
  },
  {
    "lemma": "altocumulo",
    "synsetId": "09195098-n",
    "term": "altocumulos",
    "reason": "relación morfológica (inflection), no sinonimia",
    "detail": "altocumulos es forma flexionada de altocumulo"
  },
  {
    "lemma": "altocumulos",
    "synsetId": "09195098-n",
    "term": "altocumulo",
    "reason": "relación morfológica (inflection), no sinonimia",
    "detail": "altocumulos es forma flexionada de altocumulo"
  },
  {
    "lemma": "ambiguedad",
    "synsetId": "06610897-n",
    "term": "ambiguedades",
    "reason": "relación morfológica (inflection), no sinonimia",
    "detail": "ambiguedades es forma flexionada de ambiguedad"
  },
  {
    "lemma": "ambiguedades",
    "synsetId": "06610897-n",
    "term": "ambiguedad",
    "reason": "relación morfológica (inflection), no sinonimia",
    "detail": "ambiguedades es forma flexionada de ambiguedad"
  },
  {
    "lemma": "anochecer",
    "synsetId": "15169421-n",
    "term": "anochecida",
    "reason": "relación morfológica (inflection), no sinonimia",
    "detail": "anochecida es forma flexionada de anochecer"
  },
  {
    "lemma": "anochecida",
    "synsetId": "15169421-n",
    "term": "anochecer",
    "reason": "relación morfológica (inflection), no sinonimia",
    "detail": "anochecida es forma flexionada de anochecer"
  },
  {
    "lemma": "apar",
    "synsetId": "02455135-n",
    "term": "apara",
    "reason": "relación morfológica (inflection), no sinonimia",
    "detail": "apara es forma flexionada de apar"
  }
]
```

### homografos-tildes (289)

```json
[
  {
    "lemma": "abrazo apasionado",
    "synsetId": "00417859-n",
    "term": "abrazo",
    "reason": "homógrafo ambiguo por tildes en el corpus",
    "detail": "abrazó"
  },
  {
    "lemma": "abuso",
    "synsetId": "00419908-n",
    "term": "maltrato",
    "reason": "homógrafo ambiguo por tildes en el corpus",
    "detail": "maltrató"
  },
  {
    "lemma": "acceso",
    "synsetId": "02671062-n",
    "term": "paso",
    "reason": "homógrafo ambiguo por tildes en el corpus",
    "detail": "pasó"
  },
  {
    "lemma": "acceso",
    "synsetId": "07014854-n",
    "term": "arranque",
    "reason": "homógrafo ambiguo por tildes en el corpus",
    "detail": "arranqué"
  },
  {
    "lemma": "acuerdo",
    "synsetId": "07177437-n",
    "term": "acomodo",
    "reason": "homógrafo ambiguo por tildes en el corpus",
    "detail": "acomodó"
  },
  {
    "lemma": "adaptacion",
    "synsetId": "07177437-n",
    "term": "acomodo",
    "reason": "homógrafo ambiguo por tildes en el corpus",
    "detail": "acomodó"
  },
  {
    "lemma": "adorno",
    "synsetId": "03420440-n",
    "term": "aderezo",
    "reason": "homógrafo ambiguo por tildes en el corpus",
    "detail": "aderezó"
  },
  {
    "lemma": "agente doble",
    "synsetId": "09970192-n",
    "term": "topo",
    "reason": "homógrafo ambiguo por tildes en el corpus",
    "detail": "topó"
  },
  {
    "lemma": "agitacion",
    "synsetId": "04904996-n",
    "term": "sobresalto",
    "reason": "homógrafo ambiguo por tildes en el corpus",
    "detail": "sobresaltó"
  },
  {
    "lemma": "aislado",
    "synsetId": "00594267-a",
    "term": "disperso",
    "reason": "homógrafo ambiguo por tildes en el corpus",
    "detail": "dispersó"
  },
  {
    "lemma": "ajuste",
    "synsetId": "07177437-n",
    "term": "acomodo",
    "reason": "homógrafo ambiguo por tildes en el corpus",
    "detail": "acomodó"
  },
  {
    "lemma": "alameda",
    "synsetId": "03242713-n",
    "term": "paseo",
    "reason": "homógrafo ambiguo por tildes en el corpus",
    "detail": "paseó"
  }
]
```

### sinonimo-raro (15418)

```json
[
  {
    "lemma": "abad",
    "synsetId": "09754404-n",
    "term": "archimandita",
    "reason": "sinónimo con presencia insuficiente en el corpus",
    "detail": "frecuencia 0 < 5"
  },
  {
    "lemma": "abad",
    "synsetId": "09754404-n",
    "term": "archimandrita",
    "reason": "sinónimo con presencia insuficiente en el corpus",
    "detail": "frecuencia 0 < 5"
  },
  {
    "lemma": "abalizar",
    "synsetId": "01218512-v",
    "term": "reflotar",
    "reason": "sinónimo con presencia insuficiente en el corpus",
    "detail": "frecuencia 0 < 5"
  },
  {
    "lemma": "abalorio",
    "synsetId": "02815237-n",
    "term": "astragalo",
    "reason": "sinónimo con presencia insuficiente en el corpus",
    "detail": "frecuencia 0 < 5"
  },
  {
    "lemma": "abalorio",
    "synsetId": "02815237-n",
    "term": "junquillo",
    "reason": "sinónimo con presencia insuficiente en el corpus",
    "detail": "frecuencia 0 < 5"
  },
  {
    "lemma": "abanderado",
    "synsetId": "10647475-n",
    "term": "cabecilla",
    "reason": "sinónimo con presencia insuficiente en el corpus",
    "detail": "frecuencia 3 < 5"
  },
  {
    "lemma": "abandono",
    "synsetId": "00091013-n",
    "term": "dejacion",
    "reason": "sinónimo con presencia insuficiente en el corpus",
    "detail": "frecuencia 0 < 5"
  },
  {
    "lemma": "abandono",
    "synsetId": "04896878-n",
    "term": "dejadez",
    "reason": "sinónimo con presencia insuficiente en el corpus",
    "detail": "frecuencia 0 < 5"
  },
  {
    "lemma": "abasto",
    "synsetId": "01057200-n",
    "term": "abastecimiento",
    "reason": "sinónimo con presencia insuficiente en el corpus",
    "detail": "frecuencia 4 < 5"
  },
  {
    "lemma": "abatanar",
    "synsetId": "01399305-v",
    "term": "batanar",
    "reason": "sinónimo con presencia insuficiente en el corpus",
    "detail": "frecuencia 0 < 5"
  },
  {
    "lemma": "abatanar",
    "synsetId": "01399305-v",
    "term": "enfurtir",
    "reason": "sinónimo con presencia insuficiente en el corpus",
    "detail": "frecuencia 0 < 5"
  },
  {
    "lemma": "abatir",
    "synsetId": "01814396-v",
    "term": "deprimir",
    "reason": "sinónimo con presencia insuficiente en el corpus",
    "detail": "frecuencia 0 < 5"
  }
]
```

### nombre-propio (195)

```json
[
  {
    "lemma": "acierto",
    "synsetId": "00064789-n",
    "term": "diana",
    "reason": "nombre propio; no se trata como sinónimo",
    "detail": "Diana"
  },
  {
    "lemma": "acta",
    "synsetId": "06508112-n",
    "term": "actas",
    "reason": "nombre propio; no se trata como sinónimo",
    "detail": "Actas"
  },
  {
    "lemma": "actor aficionado",
    "synsetId": "10158010-n",
    "term": "aficionado",
    "reason": "nombre propio; no se trata como sinónimo",
    "detail": "Aficionado"
  },
  {
    "lemma": "aferrar",
    "synsetId": "01216004-v",
    "term": "asir",
    "reason": "nombre propio; no se trata como sinónimo",
    "detail": "Asir"
  },
  {
    "lemma": "aferrar",
    "synsetId": "01574292-v",
    "term": "asir",
    "reason": "nombre propio; no se trata como sinónimo",
    "detail": "Asir"
  },
  {
    "lemma": "aficionado al deporte",
    "synsetId": "10639925-n",
    "term": "aficionado",
    "reason": "nombre propio; no se trata como sinónimo",
    "detail": "Aficionado"
  },
  {
    "lemma": "afinador de pianos",
    "synsetId": "10733117-n",
    "term": "afinador",
    "reason": "nombre propio; no se trata como sinónimo",
    "detail": "Afinador"
  },
  {
    "lemma": "agarradera",
    "synsetId": "03485997-n",
    "term": "asa",
    "reason": "nombre propio; no se trata como sinónimo",
    "detail": "Asa"
  },
  {
    "lemma": "agarrar",
    "synsetId": "01216004-v",
    "term": "asir",
    "reason": "nombre propio; no se trata como sinónimo",
    "detail": "Asir"
  },
  {
    "lemma": "agarrar",
    "synsetId": "01224001-v",
    "term": "asir",
    "reason": "nombre propio; no se trata como sinónimo",
    "detail": "Asir"
  },
  {
    "lemma": "agarrar firmemente",
    "synsetId": "01574292-v",
    "term": "asir",
    "reason": "nombre propio; no se trata como sinónimo",
    "detail": "Asir"
  },
  {
    "lemma": "agarrar firmente",
    "synsetId": "01574292-v",
    "term": "asir",
    "reason": "nombre propio; no se trata como sinónimo",
    "detail": "Asir"
  }
]
```

### frases-y-palabras-vacias (10337)

```json
[
  {
    "lemma": "19 de marzo",
    "synsetId": "15194739-n",
    "term": "san jose",
    "reason": "término compuesto o con caracteres no léxicos; no se expanden frases"
  },
  {
    "lemma": "24 de junio",
    "synsetId": "15222202-n",
    "term": "solsticio de verano",
    "reason": "término compuesto o con caracteres no léxicos; no se expanden frases"
  },
  {
    "lemma": "29 de septiembre",
    "synsetId": "15186412-n",
    "term": "san miguel",
    "reason": "término compuesto o con caracteres no léxicos; no se expanden frases"
  },
  {
    "lemma": "4wd",
    "synsetId": "03389761-n",
    "term": "traccion total",
    "reason": "término compuesto o con caracteres no léxicos; no se expanden frases"
  },
  {
    "lemma": "aalto",
    "synsetId": "10806693-n",
    "term": "alvar aalto",
    "reason": "término compuesto o con caracteres no léxicos; no se expanden frases"
  },
  {
    "lemma": "aalto",
    "synsetId": "10806693-n",
    "term": "hugo alvar henrik aalto",
    "reason": "término compuesto o con caracteres no léxicos; no se expanden frases"
  },
  {
    "lemma": "abajo",
    "synsetId": "00468326-r",
    "term": "mas abajo",
    "reason": "término compuesto o con caracteres no léxicos; no se expanden frases"
  },
  {
    "lemma": "abalorio",
    "synsetId": "02815389-n",
    "term": "adorno de cuentas",
    "reason": "término compuesto o con caracteres no léxicos; no se expanden frases"
  },
  {
    "lemma": "abama",
    "synsetId": "12464128-n",
    "term": "narthecium americanum",
    "reason": "término compuesto o con caracteres no léxicos; no se expanden frases"
  },
  {
    "lemma": "abandonar el trabajo",
    "synsetId": "02412647-v",
    "term": "declararse en huelga",
    "reason": "término compuesto o con caracteres no léxicos; no se expanden frases"
  },
  {
    "lemma": "abandonar el trabajo",
    "synsetId": "02412647-v",
    "term": "estar en huelga",
    "reason": "término compuesto o con caracteres no léxicos; no se expanden frases"
  },
  {
    "lemma": "abatir",
    "synsetId": "01976488-v",
    "term": "perder el equilibrio",
    "reason": "término compuesto o con caracteres no léxicos; no se expanden frases"
  }
]
```

### lemas-sin-informacion (32270)

```json
[
  "100",
  "14 de julio",
  "14 de junio",
  "17 de septiembre",
  "19 de marzo",
  "20 de enero",
  "24 de junio",
  "29 de septiembre",
  "4wd",
  "1 de agosto",
  "1 de enero",
  "2 de febrero",
  "2 de marzo",
  "4 de julio",
  "5 de noviembre",
  "6 de agosto",
  "a anos luz",
  "a buena fe",
  "a cambio",
  "a capella"
]
```

### derivacion-sospechosa (75)

```json
[
  {
    "sourceToken": "saber",
    "token": "sabor",
    "rule": "derivación verbal -er: raíz + -or",
    "detail": "falso positivo léxico: sabor no deriva de saber"
  },
  {
    "sourceToken": "estar",
    "token": "estante",
    "rule": "derivación verbal -ar: raíz + -ante",
    "detail": "falso positivo léxico: estante no deriva de estar"
  },
  {
    "sourceToken": "estar",
    "token": "estantes",
    "rule": "derivación verbal -ar: raíz + -antes",
    "detail": "falso positivo léxico: estantes no deriva de estar"
  },
  {
    "sourceToken": "estar",
    "token": "estable",
    "rule": "derivación verbal -ar: raíz + -able",
    "detail": "falso positivo léxico: estable no deriva de estar"
  },
  {
    "sourceToken": "estar",
    "token": "estables",
    "rule": "derivación verbal -ar: raíz + -ables",
    "detail": "falso positivo léxico: estables no deriva de estar"
  },
  {
    "sourceToken": "estar",
    "token": "estacion",
    "rule": "derivación verbal -ar: raíz + -acion",
    "detail": "falso positivo léxico: estación no deriva de estar"
  },
  {
    "sourceToken": "estar",
    "token": "estaciones",
    "rule": "derivación verbal -ar: raíz + -aciones",
    "detail": "falso positivo léxico: estaciones no deriva de estar"
  },
  {
    "sourceToken": "errar",
    "token": "error",
    "rule": "derivación verbal -ar: raíz + -or",
    "detail": "falso positivo léxico: error no deriva sincrónicamente de errar"
  },
  {
    "sourceToken": "amor",
    "token": "amorosa",
    "relation": "derivation",
    "rule": "derivación nominal: -osa (forma de género/número de amoroso)",
    "confidence": "media",
    "provenance": "forma flexionada en el corpus de BSS + base derivada verificada (amoroso, MCR 3.0)",
    "reason": "confianza media: forma de género/número o patrón menos productivo"
  },
  {
    "sourceToken": "amor",
    "token": "amorosos",
    "relation": "derivation",
    "rule": "derivación nominal: -osos (forma de género/número de amoroso)",
    "confidence": "media",
    "provenance": "forma flexionada en el corpus de BSS + base derivada verificada (amoroso, MCR 3.0)",
    "reason": "confianza media: forma de género/número o patrón menos productivo"
  },
  {
    "sourceToken": "amor",
    "token": "amorosamente",
    "relation": "derivation",
    "rule": "derivación nominal adverbial: -osamente (forma de género/número de amoroso)",
    "confidence": "media",
    "provenance": "forma flexionada en el corpus de BSS + base derivada verificada (amoroso, MCR 3.0)",
    "reason": "confianza media: forma de género/número o patrón menos productivo"
  },
  {
    "sourceToken": "amor",
    "token": "enamorado",
    "relation": "derivation",
    "rule": "derivación parasintética: en- + raíz + -ado",
    "confidence": "media",
    "provenance": "patrón morfológico explícito + lema MCR 3.0 + presencia en corpus de BSS",
    "reason": "confianza media: forma de género/número o patrón menos productivo"
  },
  {
    "sourceToken": "amor",
    "tok
```

### flexion-no-verbal (49)

```json
[
  {
    "lemma": "lugar",
    "pos": "n"
  },
  {
    "lemma": "mujer",
    "pos": "n"
  },
  {
    "lemma": "altar",
    "pos": "n"
  },
  {
    "lemma": "ester",
    "pos": "n"
  },
  {
    "lemma": "lider",
    "pos": "n"
  },
  {
    "lemma": "lagar",
    "pos": "n"
  },
  {
    "lemma": "amanecer",
    "pos": "n"
  },
  {
    "lemma": "cadaver",
    "pos": "n"
  },
  {
    "lemma": "atardecer",
    "pos": "n"
  },
  {
    "lemma": "caracter",
    "pos": "n"
  },
  {
    "lemma": "hogar",
    "pos": "n"
  },
  {
    "lemma": "homer",
    "pos": "n"
  },
  {
    "lemma": "pulgar",
    "pos": "n"
  },
  {
    "lemma": "collar",
    "pos": "n"
  },
  {
    "lemma": "pilar",
    "pos": "n"
  },
  {
    "lemma": "familiar",
    "pos": "an"
  },
  {
    "lemma": "mercader",
    "pos": "n"
  },
  {
    "lemma": "telar",
    "pos": "n"
  },
  {
    "lemma": "fornicar",
    "pos": "n"
  },
  {
    "lemma": "particular",
    "pos": "a"
  },
  {
    "lemma": "bienestar",
    "pos": "n"
  },
  {
    "lemma": "militar",
    "pos": "an"
  },
  {
    "lemma": "porvenir",
    "pos": "n"
  },
  {
    "lemma": "estandar",
    "pos": "an"
  },
  {
    "lemma": "azar",
    "pos": "n"
  },
  {
    "lemma": "similar",
    "pos": "a"
  },
  {
    "lemma": "alquiler",
    "pos": "n"
  },
  {
    "lemma": "vulgar",
    "pos": "a"
  },
  {
    "lemma": "singular",
    "pos": "a"
  },
  {
    "lemma": "alcazar",
    "pos": "n"
  },
  {
    "lemma": "millar",
    "pos": "n"
  },
  {
    "lemma": "shofar",
    "pos": "n"
  },
  {
    "lemma": "niger",
    "pos": "n"
  },
  {
    "lemma": "alfiler",
    "pos": "n"
  },
  {
    "lemma": "ejemplar",
    "pos": "an"
  },
  {
    "lemma": "escalar",
    "pos": "a"
  },
  {
    "lemma": "malestar",
    "pos": "n"
  },
  {
    "lemma": "martir",
    "pos": "n"
  },
  {
    "lemma": "super",
    "pos": "r"
  },
  {
    "lemma": "biliar",
    "pos": "a"
  },
  {
    "lemma": "hazmerreir",
    "pos": "n"
  },
  {
    "lemma": "irregular",
    "pos": "a"
  },
  {
    "lemma": "juglar",
    "pos": "n"
  },
  {
    "lemma": "nacar",
    "pos": "n"
  },
  {
    "lemma": "nectar",
    "pos": "n"
  },
  {
    "lemma": "peculiar",
    "pos": "an"
  },
  {
    "lemma": "rectangular",
    "pos": "a"
  },
  {
    "lemma": "solar",
    "pos": "an"
  },
  {
    "lemma": "voltear",
    "pos": "n"
  }
]
```

### duplicados-y-ciclos (1133)

```json
{
  "rawLemmaRows": 57764,
  "uniquePairs": 57221,
  "duplicateRows": 543,
  "filteredRows": 349,
  "selfLoops": 0,
  "mutualSynonymPairs": 590,
  "expansionCyclesApplied": 0
}
```

## Limitaciones conocidas

- La fuente OMW de MCR 3.0 solo contiene la relación lemma; no hay jerarquía ni derivación que clasificar o usar.
- La selección de sentido no es contextual: usa estructura de synsets, apoyo entre sentidos, categoría y frecuencia del corpus.
- Los umbrales (apoyo 0.26, frecuencia mínima 5, synset máximo 4 términos, puntuación mínima 0.75) son conservadores y reducen la cobertura en favor de la precisión.
- La detección de homógrafos por tildes usa la forma más frecuente del corpus y reglas generales de acentuación; no es exhaustiva (amo/amó no se detecta porque 'amo' es la forma dominante).
- Las formas irregulares de flexión no se generan por regla; solo aparecen si están en el corpus.
- Las derivaciones nominales se limitan a patrones cerrados (-oso/-osa/-osamente, en-...-ar/ado) y a formas de género/número de una base derivada verificada.

## Procedencia y licencia

Datos léxicos derivados de MCR 3.0 (IXA Group, Universidad del País Vasco), distribuidos bajo CC BY 3.0. Licencia: CC BY 3.0. Cita: González-Agirre, Laparra & Rigau (2012). Multilingual Central Repository version 3.0: upgrading a very large lexical knowledge base. GWC 2012.
