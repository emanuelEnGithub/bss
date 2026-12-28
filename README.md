# BSS — Bible Studio Suite

BSS es una app de estudio bíblico offline: lectura por capítulos y versiones,
buscador, comentarios históricos, interlineal con Strong, referencias cruzadas,
notas y resaltados. Funciona en el navegador y como app Android (Capacitor).

## Requisitos

- Node.js 22 o superior (`>=22.6`; ver `.nvmrc`)
- npm

## Scripts

| Comando | Qué hace |
| --- | --- |
| `npm ci` | Instala dependencias desde el lockfile |
| `npm run dev` | Servidor de desarrollo con Vite |
| `npm run build` | Genera el build de producción en `dist/` |
| `npm run preview` | Sirve el build en el puerto 3002 (`-- --port 3002`) |
| `npm test` | Tests con `node --test` y `tsx` (todos los `tests/*.test.mjs`) |
| `npm run typecheck` | `tsc --noEmit` (0 errores) |
| `npm run test:smoke` | Smoke HTTP contra el preview en el puerto 3002 |
| `npm run test:smoke:browser` | Smoke de navegador (requiere Playwright; si no está, termina con SKIP) |

## Estructura

- `index.html`: shell de la app.
- `src/main.ts` y `src/app/`: arranque, router, registro de acciones y estado.
- `src/core/`: lógica pura (datos, búsqueda, Strong, comentarios, notas).
- `src/features/`: pantallas (home, lectura, buscador, vault, herramientas…).
- `src/ui/`: componentes de hoja y menús.
- `src/styles/app.css`: estilos y tokens M3.
- `public/data/`: datos procesados (textos, versiones, Strong, comentarios…).
- `utils/`: scripts de construcción de datos.
- `tests/`: tests unitarios, de arquitectura y smoke.
- `docs/ARCHITECTURE.md`: notas de arquitectura.

## Licencia

El código de BSS se publica bajo **MIT** (ver `LICENSE`).
Los datos, textos bíblicos, comentarios, léxicos e imágenes tienen sus propias
licencias y atribuciones: ver `CREDITS.md`.
