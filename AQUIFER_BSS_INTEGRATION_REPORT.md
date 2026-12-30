# Informe de integración: Diccionario bíblico Aquifer en BSS

Fecha: 2026-12-30
Fuente: <https://github.com/BibleAquifer/AquiferOpenBibleDictionary> (edición española `spa/`)
Commit inspeccionado: `d9768f2e942796c9083c80a764b0140536c8dafc` (2026-12-18)

## 1. Resumen

Se integró en BSS el **Aquifer Open Bible Dictionary** (edición española) como fuente principal del diccionario bíblico general, de forma offline y bajo demanda. La integración incluye:

- Corpus español depurado en `public/data/dictionary-aquifer/`.
- Importador reproducible en `utils/build-aquifer-dictionary.mjs`.
- Correcciones explícitas de títulos en `utils/aquifer-title-corrections.json`.
- Resolución segura de remisiones, detección de ciclos y enlaces rotos.
- Índice de búsqueda generado en build y motor local determinista.
- Vista nativa «Recursos → Diccionario bíblico».
- Acción contextual «Diccionario bíblico» para una sola palabra seleccionada en Lectura.
- Atribución y licencia CC BY-SA 4.0 diferenciada de la licencia MIT del código.
- Pruebas automatizadas en `tests/dictionary.test.mjs`.

No se tradujo ningún artículo, no se usaron APIs externas ni dependencias nuevas y no se modificó el repositorio original de Aquifer.

## 2. Qué se importó y qué se descartó

### Importado

Únicamente el contenido español en JSON:

- `spa/json/*.json` (corpus de artículos).
- `spa/metadata.json` (metadatos, localizaciones y datos de atribución).

Resultado verificado en el corpus español actual:

| Dato | Valor |
| --- | ---: |
| Artículos únicos | 5.886 |
| Identificadores únicos | 5.886 |
| Títulos canónicos normalizados únicos | 5.667 |
| Palabras | 1.602.313 |
| Caracteres | 9.259.613 |
| Alias de búsqueda | 785 en 527 entradas |
| Referencias bíblicas estructuradas (inline `BBCCCVVV`) | 44.523 |
| Enlaces internos | 5.285 |

### Descartado

- Otros idiomas distintos de `spa`.
- Formatos Markdown, PDF y DOCX de Aquifer: duplican el contenido estructurado JSON y no se incorporaron al paquete de BSS.
- El repositorio original no se modificó; solo se leyó desde una copia temporal (`/tmp/aquifer`).
- En el HTML final se descartan `script`, `style`, `iframe`, `object`, `embed`, `svg`, `math`, formularios, manejadores de eventos y atributos inseguros.

## 3. Modelo de datos y carga

Salida generada en `public/data/dictionary-aquifer/`:

- `manifest.json`: fuente, atribución, licencia, libros bíblicos (66 canónicos + etiquetas de libros deuterocanónicos de Aquifer), estadísticas, duplicados, correcciones de título, ciclos, enlaces rotos, categorías y fragmentos.
- `attribution.json`: autoría, procedencia, licencia y modificaciones de BSS.
- `search-index.json`: 5.884 entradas ligeras (se excluyen los duplicados exactos no primarios). Incluye título, título normalizado, alias, alias normalizados, tipo y destino de remisión.
- `articles/00.json` … `articles/99.json`: 100 fragmentos por últimos dos dígitos del ID de Aquifer. Cada artículo conserva ID original, título canónico, título original, alias, H1, contenido HTML saneado, tipo funcional, destino de remisión, referencias compactas, categoría, fuente y licencia.

Carga bajo demanda:

- El índice de búsqueda se carga una sola vez por sesión al abrir la vista o lanzar la acción contextual.
- Los artículos se cargan solo del fragmento correspondiente y se cachean en memoria.
- No se añadió IndexedDB ni base de datos nueva; los archivos estáticos quedan disponibles para el modo offline de Android WebView.

## 4. Títulos, alias y correcciones

No se sustituyeron todos los títulos por el H1. La regla implementada es:

1. Por defecto se conserva el título original del proveedor.
2. Se añade como alias el H1 (y `index_reference` cuando aporta una variante de búsqueda).
3. Si el `title` coincide con la localización inglesa de `metadata.article_metadata`, se considera título inglés sin traducir y se usa el H1 español como canónico (40 casos).
4. Los errores reales de contenido se corrigen mediante una capa explícita y verificada (`utils/aquifer-title-corrections.json`, 10 casos). Cada caso conserva el título original como alias y documenta el motivo.
5. Los 3 artículos sin H1 mantienen un título no vacío (título del proveedor o, si faltara, derivado del identificador).

Datos de control:

- 238 discrepancias `title`/H1 (la auditoría previa indicaba 239; la comprobación actual sobre el corpus descargado da 238).
- 3 artículos sin H1.
- 10 correcciones manuales explícitas.
- 40 títulos ingleses corregidos con H1 español.
- 785 alias en 527 entradas.

Correcciones manuales incluidas:

| ID | Título original | Título canónico |
| --- | --- | --- |
| 724626 | Ácaro | Blancas |
| 840782 | Aser (Lugar) | Asor (Lugar) |
| 827336 | En (Lugar) | On (Lugar) |
| 827047 | Epfón (Persona) | Efrón (Persona) |
| 840643 | Anatot (Persona) | Ananot (Persona) |
| 817514 | Coo. | Coos |
| 844453 | Planta redonda | Planta rodadora |
| 840904 | Baalsamus | Balsamus |
| 842773 | Cuedes | Cedes |
| 658306 | Without | Pecado |

Cada entrada de `manifest.json → titleCorrections` y del JSON de correcciones incluye motivo y alias. El título original nunca se pierde.

## 5. Duplicados

Se comparó el contenido normalizado (texto plano del cuerpo) de las 5.886 entradas. Se detectaron **2 pares de duplicados exactos reales** en el corpus actual:

- `841758` / `843676` — «Castigo Eterno».
- `658303` / `658304` — «Simón el Cananita».

Ambos artículos se conservan con sus IDs originales para no romper enlaces. El duplicado secundario apunta al primario mediante `duplicateOf`, no entra en el índice de búsqueda y las referencias a él resuelven al primario. La auditoría previa hablaba de 4 pares; con el contenido español descargado y la normalización aplicada solo se reproducen 2. La diferencia queda documentada y no se ocultó.

## 6. Remisiones, ciclos y enlaces rotos

### Clasificación funcional

Se aplica una regla basada en estructura y contenido, no solo en longitud:

- Si el artículo contiene enlaces de recurso y empieza por «Ver/Véase/Vease»: `pure-remission` si el texto plano es ≤ 260 caracteres; `bridge` si es mayor.
- Si contiene enlaces de recurso y es corto (≤ 260): `bridge`.
- Sin enlaces de recurso: `brief` si es ≤ 260; `complete` si es mayor.

Distribución resultante:

| Tipo | Entradas |
| --- | ---: |
| `complete` (artículo completo) | 3.091 |
| `brief` (entrada breve) | 1.186 |
| `bridge` (entrada puente con contenido propio) | 1.322 |
| `pure-remission` (remisión pura) | 287 |

La diferencia con la clasificación de la auditoría previa (3.397 / 935 / 1.554 con 368 puentes) se debe a que aquí la remisión pura se reserva a entradas que empiezan por «Ver/Véase» y son muy breves; las entradas «Ver …» con texto adicional se conservan como puente consultable. El texto original de todas las entradas se mantiene.

### Resolución segura

- Las remisiones conservan su texto original y se renderizan como contenido propio con un enlace al destino resuelto (y, si el destino es un duplicado, al primario).
- Se siguen cadenas de remisiones con límite de profundidad y conjunto de visitados para evitar bucles.
- Los destinos inexistentes se muestran como texto sin enlace o con indicación discreta de no disponibilidad; no se eliminan las entradas.
- Los ciclos y enlaces rotos quedan listados en `manifest.json`.

### Ciclos y rotos verificados

- Grafo completo de enlaces internos: **146 componentes fuertemente conexos** con 687 entradas implicadas (incluye relaciones «Véase también» entre artículos completos).
- Grafo de remisiones puras: **0 ciclos**.
- Enlaces internos rotos: **22 enlaces** en 22 entradas, con 19 destinos únicos:
  - 14 en artículos `complete`.
  - 8 en entradas `bridge` (equivalen al conjunto de 8 remisiones con destino roto de la segunda auditoría).
  - 0 en remisiones puras.
- Cada enlace roto queda en `manifest.json → brokenLinks` con `sourceId`, `sourceTitle`, `targetId` y etiqueta original.

La cifra previa de 15 ciclos de remisiones no se reproduce como ciclos de remisiones puras en el corpus actual; sí existen ciclos en el grafo completo de enlaces, que se documentan aquí sin ocultarlos.

## 7. Referencias bíblicas

- Se aprovechan los identificadores estructurados `BBCCCVVV` de las etiquetas `data class="bible-ref"` y las asociaciones USFM; no se extraen referencias por expresiones regulares sobre el texto libre.
- Las referencias inline se convierten en botones `dict-bref` con `data-file`, `data-chapter` y `data-verse`.
- Los rangos y listas se resuelven a libros, capítulos y versículos individuales cuando el formato estructurado lo permite.
- Se validan contra los capítulos y versículos de la RV1909 (`public/data/rv1909/spa/metadata.json`).
- Las referencias inline no disponibles se marcan como `dict-ref-unavailable` sin inventar texto ni destino.

Resultado inline:

| Dato | Valor |
| --- | ---: |
| Referencias inline | 44.523 |
| Válidas y navegables en RV1909 | 44.505 |
| No disponibles | 18 (`unknown-verse`) |

Las 18 no disponibles corresponden a versiculaciones ausentes en la RV1909; no se cambiaron de significado. Además, las asociaciones USFM incluyen 43.044 referencias, de las cuales 655 son de libros fuera del canon de 66 (deuterocanónicos, etiquetas 68–83). Se muestran con nombre de libro (p. ej. «Judit», «1 Macabeos») y como no disponibles para navegación en BSS.

## 8. Contenido y saneamiento

- El HTML de Aquifer se sanea en el build con lista blanca de etiquetas.
- Se conservan encabezados, párrafos, listas, énfasis, tablas, referencias bíblicas, enlaces internos y externos seguros.
- Se eliminan scripts, estilos, iframes, objetos, SVG, formularios, atributos de evento y URLs no permitidas.
- Los enlaces externos llevan `target="_blank" rel="noopener noreferrer"`.
- Los enlaces internos a IDs existentes se convierten en botones de navegación del diccionario; los rotos se muestran sin enlace.
- Los enlaces `<a>` sin `href` se tratan como texto.

## 9. Motor de búsqueda

Implementado en `src/core/dictionarySearch.ts`, local, determinista y sin estado:

- Normalización: minúsculas, eliminación de tildes/diacríticos, signos a espacios, espacios colapsados.
- Coincidencia de título canónico exacto (100), alias exacto (95), título normalizado exacto (90), alias normalizado exacto (85), varios tokens (70 + bonus de prefijo +6 o de primer token +3), coincidencia parcial (40 base + cobertura y primer token, con techo en 69).
- Plurales sencillos controlados (`-s`, `-es`, variantes de token) sin stemming agresivo.
- Se ignoran stopwords en consultas de varios tokens.
- Penalización a remisiones para que no compitan contra su destino: −15 para `pure-remission`, −5 para `bridge`.
- Límite por defecto de 50 resultados, ordenados por puntuación descendente y, en empate, por título.

Pruebas de búsqueda ejecutadas sobre el índice real:

- 41/41 consultas de la auditoría en top-1 y 41/41 en top-5, incluyendo «justificación por la fe» → «Justificación, Justificado».
- Consultas obligatorias verificadas: gracia, justificación, pacto, salvación, fariseo, Jerusalén, Abraham, Espíritu Santo, bautismo, resurrección, santificación, Reino de Dios, Mesías, pecado, alianza y justificación por la fe.
- Tildes, mayúsculas, plurales, alias, términos compuestos, ambiguos e inexistentes cubiertos en la suite.

## 10. Integración en la interfaz

### Recursos → Diccionario bíblico

- La entrada «Diccionario bíblico» se inyecta en el sistema existente de navegación lateral (`.drawer-nav`) y se despacha por `drawer.ts` al evento `dictionary:open`.
- La vista `#view-diccionario` se crea dinámicamente desde la feature, sin editar `index.html`.
- Ofrece buscador, resultados ordenados por relevancia, navegación alfabética, vista de artículo, alias, etiquetas de tipo (artículo, entrada breve, remisión, entrada puente), referencias bíblicas navegables, enlaces internos y botón «Atribución y licencia».
- Los estilos siguen las variables y convenciones visuales existentes de BSS.

### Acción contextual en el lector

- En `src/features/highlights/index.ts` se añadió el botón `data-hl="dictionary"` («Diccionario bíblico») en la barra contextual MAS.
- Solo se muestra cuando la selección del lector es exactamente una palabra (`isSingleWordSelection`).
- No abre el diccionario automáticamente: aparece como acción disponible.
- Al pulsarla, limpia la selección y ejecuta `dictionary:lookupWord`; abre la vista, busca la palabra y:
  - si hay una coincidencia clara, muestra el artículo;
  - si hay varias, permite elegir entre resultados;
  - si no existe coincidencia, informa de ello.
- No interfiere con copiar, citar, resaltar, notas ni Strong; la barra existente conserva sus demás acciones.

## 11. Licencia y atribución

- Atribución en `CREDITS.md` y en `public/data/dictionary-aquifer/attribution.json`.
- Visible en la aplicación desde «Diccionario bíblico → Atribución y licencia».
- Datos conservados:
  - Aquifer Open Bible Dictionary © 2026 Mission Mutual.
  - Adaptación de Tyndale Open Bible Dictionary © 2023 Tyndale House Publishers.
  - Repositorio original de Aquifer.
  - Licencia CC BY-SA 4.0.
  - Lista de modificaciones realizadas por BSS.
- La licencia del contenido (CC BY-SA 4.0) se presenta separada de la licencia MIT del código de BSS.

## 12. Pruebas ejecutadas y resultados

Comandos ejecutados tras la última modificación:

| Comprobación | Resultado |
| --- | --- |
| `node --max-old-space-size=4096 utils/build-aquifer-dictionary.mjs /tmp/aquifer` | OK; corpus regenerado |
| `npm run typecheck` | OK, sin errores |
| `npm test` | 156/156 pruebas aprobadas, 0 fallos |
| `npm run build` | OK; `dist/` generado |

Pruebas nuevas (`tests/dictionary.test.mjs`, 12 pruebas):

1. Inventario íntegro del corpus español.
2. Títulos, alias y correcciones explícitas.
3. Duplicados exactos fuera del índice de búsqueda.
4. Remisiones, ciclos y destinos rotos identificados.
5. Referencias bíblicas estructuradas válidas y navegables.
6. HTML saneado sin scripts, eventos ni etiquetas inseguras.
7. 41 consultas de referencia con top-1 y top-5.
8. Tildes, mayúsculas, plurales, alias, compuestos, ambiguos e inexistentes.
9. Puntuaciones y remisiones que no compiten contra su destino.
10. `isSingleWordSelection`: solo una palabra activa el diccionario.
11. Contrato de UI: Recursos → Diccionario bíblico y acción contextual del lector.
12. Rendimiento: carga de índice y 41 búsquedas locales (la suite tarda ~1,3 s en esa prueba; el índice `search-index.json` pesa ~428 KB y se parsea en pocos milisegundos).

Verificación en navegador (dev server, vista previa):

- La app carga sin errores de consola visibles en las acciones probadas.
- Se abrió «Recursos → Diccionario bíblico» desde el menú lateral.
- Se buscó «gracia», aparecieron 2 resultados y se abrió «Gracia».
- El artículo mostró contenido, referencias bíblicas como botones, enlaces internos y sección de atribución.
- Se pulsó la referencia «Ex 34:6» y la app navegó a Éxodo 34:6 en Lectura con el versículo seleccionado.
- Se seleccionó una palabra en el lector y apareció la acción «Diccionario bíblico» en la barra MAS; al pulsarla se abrió la vista con la consulta y resultados.
- **No verificado en navegador:** la ocultación del botón con una frase seleccionada no se pudo simular de forma fiable con eventos sintéticos en el navegador (la simulación acabó seleccionando solo una palabra); está cubierta por la prueba unitaria de `isSingleWordSelection` y por la condición de la barra MAS. Tampoco se probó en un dispositivo Android WebView físico; los datos son archivos estáticos locales sin llamadas de red.

## 13. Tamaño añadido

- `public/data/dictionary-aquifer/`: **23,62 MiB (24M en disco)**.
  - `search-index.json`: ~428 KB.
  - `manifest.json`: ~88 KB.
  - 100 fragmentos `articles/XX.json`: resto del corpus.
- `dist/data/dictionary-aquifer/`: ~24M copiados al build.
- No se añadieron dependencias npm ni bases de datos.

## 14. Limitaciones conocidas

1. Los archivos de auditoría previos (`AQUIFER_SPANISH_CORPUS_AUDIT*.md`, `aquifer_audit_results*.json`, `aquifer_title_mismatches.csv`) no estaban en el workspace; las comprobaciones se reprodujeron sobre el corpus real descargado. Las diferencias numéricas con los resúmenes previos se documentan en este informe.
2. La clasificación funcional difiere de la auditoría previa porque separa remisiones puras (inicio «Ver/Véase» y ≤260 caracteres) de entradas puente con contenido; no se eliminó texto.
3. Los 18 versículos inline no disponibles y las 655 asociaciones deuterocanónicas se muestran como no disponibles; no se inventan equivalencias.
4. Los ciclos del grafo completo de enlaces (146 SCC) se documentan y no provocan bucles en tiempo de ejecución; las remisiones puras no tienen ciclos.
5. La búsqueda local del índice de 5.884 entradas se ejecuta en el hilo principal con debounce en la UI; no se añadió worker para no duplicar el worker del buscador bíblico existente. En hardware muy modesto puede haber pequeñas pausas al teclear.
6. La calidad lingüística del corpus no se auditó de forma exhaustiva; solo se corrigieron los títulos verificados y no se tradujo contenido.
7. No se ejecutó una prueba en dispositivo Android WebView real; la arquitectura usa archivos estáticos locales y carga bajo demanda, sin red.
8. Queda `utils/aquifer-audit-output.json` como salida de auditoría reproducible del importador; el corpus fuente no se versiona dentro de BSS.

## 15. Cómo actualizar el corpus en el futuro

1. Clonar o actualizar el repositorio de Aquifer en una carpeta temporal (sin modificar el original):

   ```bash
   git clone https://github.com/BibleAquifer/AquiferOpenBibleDictionary /tmp/aquifer
   # o, si ya existe:
   git -C /tmp/aquifer pull
   ```

2. Ejecutar el importador reproducible desde la raíz de BSS:

   ```bash
   node --max-old-space-size=4096 utils/build-aquifer-dictionary.mjs /tmp/aquifer
   ```

   También se puede indicar la ruta con la variable `AQUIFER_SOURCE` o colocar el repo en `utils/src/AquiferOpenBibleDictionary`.

3. Revisar la salida del script: entradas, tipos, duplicados, discrepancias de título, referencias no disponibles, enlaces rotos, ciclos y tamaño. La salida de auditoría se escribe en `utils/aquifer-audit-output.json` y los metadatos en `public/data/dictionary-aquifer/manifest.json`.

4. Si el nuevo corpus añade errores de título verificados, agregarlos a `utils/aquifer-title-corrections.json` con ID, título canónico, alias y motivo documentado.

5. Ejecutar las comprobaciones:

   ```bash
   npm run typecheck
   npm test
   npm run build
   ```

6. Si el número de entradas o el corpus cambian, revisar `tests/dictionary.test.mjs` para actualizar las expectativas solo cuando la diferencia esté justificada. No ocultar errores del corpus en las pruebas.

## 16. Archivos principales de la integración

| Archivo | Función |
| --- | --- |
| `utils/build-aquifer-dictionary.mjs` | Importación, normalización, correcciones, remisiones, referencias, saneado, índice y salida |
| `utils/aquifer-title-corrections.json` | Correcciones explícitas verificadas de títulos |
| `utils/aquifer-audit-output.json` | Resultado de auditoría del importador |
| `public/data/dictionary-aquifer/` | Corpus generado, manifiesto, atribución, índice y fragmentos |
| `src/core/dictionary.ts` | Carga bajo demanda, referencias y validación |
| `src/core/dictionarySearch.ts` | Puntuación, búsqueda y `isSingleWordSelection` |
| `src/features/dictionary/index.ts` | Vista, búsqueda, artículo, referencias, enlaces, atribución y acción contextual |
| `src/features/dictionary/styles.css` | Estilos de la vista y de la acción contextual |
| `src/features/highlights/index.ts` | Botón contextual de una sola palabra en la barra MAS |
| `src/app/modules.ts`, `src/app/state.ts`, `src/ui/drawer.ts` | Registro, tipo de vista y navegación |
| `CREDITS.md` | Atribución y licencia de Aquifer |
| `tests/dictionary.test.mjs` | Pruebas de datos, búsqueda, selección, UI y rendimiento |
