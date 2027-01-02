// Comprobaciones estáticas de la arquitectura modular (sin navegador ni build).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

const srcFiles = walk(path.join(root, "src")).filter((f) => f.endsWith(".ts"));
const rel = (f) => path.relative(root, f).split(path.sep).join("/");

test("main.ts es un bootstrap mínimo (< 120 líneas) y solo importa app/boot", () => {
  const main = read("src/main.ts");
  const lines = main.split("\n").length;
  assert.ok(lines < 120, `src/main.ts tiene ${lines} líneas`);
  const imports = [...main.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]);
  assert.deepEqual(imports, ["./app/boot.ts"]);
  assert.match(main, /initApp\(\)/);
});

test("index.html sigue cargando /src/main.ts y conserva IDs clave", () => {
  const html = read("index.html");
  assert.match(html, /<script type="module" src="\/src\/main\.ts"><\/script>/);
  for (const id of [
    "view-home",
    "view-lectura",
    "view-recursos",
    "view-buscador",
    "view-vault",
    "read-drawer-btn",
    "read-home-btn",
    "read-search-btn",
    "read-subbar",
    "dock-selector",
    "drawer-panel",
    "verses-container",
    "reading-canvas",
    "bottom-sheet",
    "sheet-body",
    "home-account-btn",
    "home-paper-btn",
    "home-listen-btn",
    "home-resume-btn",
    "search-input",
    "search-results",
    "bottom-nav",
    "streak-card",
    "recursos-grid",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Falta id="${id}" en index.html`);
  }
  assert.ok(!html.includes("read-menu-btn"), "el menú de tres puntos debe estar eliminado del DOM");
  for (const removed of [
    "Más herramientas",
    "Textos recomendados con IA",
    "home-secondary",
    "home-detector-chip",
    "home-session-banner",
    "hero-verse-text",
    "home-plan-section",
    "home-last-btn",
    "home-tools-btn",
    "home-news-btn",
    "home-stats-today",
    "home-random-btn",
    "home-notes-btn",
    "home-chat-btn",
    "recursos-stats-btn",
  ]) {
    assert.ok(!html.includes(removed), `${removed} debe estar eliminado de index.html`);
  }
});

test("cabecera de Lectura despejada: hamburguesa + BSS | Buscar; subbarra debajo; sin selectores antiguos", () => {
  const html = read("index.html");
  const pos = (id) => html.indexOf(`id="${id}"`);
  assert.ok(pos("read-drawer-btn") >= 0 && pos("read-drawer-btn") < pos("read-home-btn"));
  assert.ok(pos("read-home-btn") < pos("read-search-btn"));
  assert.ok(pos("read-search-btn") < pos("read-subbar"));
  assert.ok(pos("read-subbar") < pos("reading-canvas"));
  for (const old of ["read-version-btn", "read-book-btn", "read-chapter-btn", "read-version-arrow", "read-book-arrow", "read-chapter-arrow"]) {
    assert.equal(pos(old), -1, `el selector antiguo ${old} debe estar eliminado`);
  }
  for (const dock of ["dock-menu", "dock-prev", "dock-selector", "dock-next", "dock-immersive"]) {
    assert.ok(pos(dock) >= 0, `falta ${dock} en el dock`);
  }
  assert.equal(pos("dock-chat"), -1, "el dock de lectura ya no incluye Chat IA: el menú es solo Notas");
  assert.equal(pos("dock-tools"), -1, "el dock antiguo debe estar eliminado");
  assert.equal(pos("dock-settings"), -1, "el dock antiguo debe estar eliminado");
  assert.ok(pos("dock-menu") < pos("dock-prev"));
  assert.ok(pos("dock-prev") < pos("dock-selector"));
  assert.ok(pos("dock-selector") < pos("dock-next"));
  assert.ok(pos("dock-next") < pos("dock-immersive"));
});

test("navegación inferior global: una sola barra persistente con 5 pestañas y perfil deshabilitado", () => {
  const html = read("index.html");
  assert.equal((html.match(/id="bottom-nav"/g) || []).length, 1, "debe existir una única barra inferior");
  const tabs = [...html.matchAll(/data-nav-tab="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(tabs, ["home", "lectura", "notebooks", "recursos", "config"]);
  assert.match(html, /id="home-account-btn"[^>]*\bdisabled\b/, "el botón de perfil debe estar deshabilitado");
  assert.ok(!html.includes("home-menu-btn"), "Inicio ya no usa el botón de menú lateral en la cabecera");
  assert.ok(html.includes('id="view-recursos"'));
  assert.ok(html.includes('id="recursos-search-btn"'));
  assert.ok(html.includes('id="config-search-btn"'));
  assert.match(html, /data-nav-tab="notebooks"[\s\S]*?href="#ms-notebook"/, "Notebooks usa icono local de cuaderno con agujeros");
  assert.match(read("public/icons/material-symbols.svg"), /<symbol id="ms-notebook"/, "icono local de Notebooks en el sprite");
  assert.match(html, /data-nav-tab="recursos"[\s\S]*?href="#ms-newsstand"/, "Recursos usa Material Symbols Newsstand");
  const readTools = [...html.matchAll(/data-read-tool="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(readTools, ["notas", "diccionario", "lectura-dividida"], "el menú del lector ofrece Notas, Diccionario y Lectura dividida");
  assert.ok(html.includes('id="read-tools-menu"'));
  assert.match(html, /data-read-tool="lectura-dividida"[\s\S]*?<span>Lectura dividida<\/span>/);
  assert.match(read("public/icons/material-symbols.svg"), /<symbol id="ms-splitscreen"/, "icono local de Lectura dividida");
  const boot = read("src/app/boot.ts");
  assert.match(boot, /initBottomNav\(\)/);
});

test("drawer reorganizado: Navegación principal + Herramientas (Notas), sin Diccionario", () => {
  const html = read("index.html");
  assert.match(html, /Navegación principal/);
  assert.match(html, /Herramientas/);
  const order = ["home", "lectura", "recursos", "planes", "stats", "notas"].map((id) => html.indexOf(`data-drawer-nav="${id}"`));
  assert.ok(order.every((pos) => pos >= 0), "faltan entradas en el drawer");
  assert.deepEqual([...order].sort((a, b) => a - b), order, "orden del drawer: navegación principal y luego Notas");
  assert.ok(!html.includes('data-drawer-nav="diccionario"'), "Diccionario no debe estar en el drawer");
  const drawer = read("src/ui/drawer.ts");
  assert.match(drawer, /to === "notas"[\s\S]*?vault:open/);
  assert.ok(!drawer.includes("diccionario"), "drawer.ts no debe manejar Diccionario");
});

test("planes: las plantillas predefinidas se renderizan una sola vez, dentro del selector de creación", () => {
  const view = read("src/features/plans/view.ts");
  assert.ok(!view.includes("PLAN_TEMPLATES"), "la vista de planes no debe volver a listar las plantillas");
  assert.ok(!view.includes("data-plan-template-quick"), "sin tarjetas rápidas duplicadas fuera del selector");
  const sheets = read("src/features/plans/sheets.ts");
  assert.equal((sheets.match(/PLAN_TEMPLATES\.map\(/g) || []).length, 1, "un único punto de render de plantillas");
  assert.match(sheets, /data-plan-template=/);
  assert.match(sheets, /journeyType/);
});

test("diálogos flotantes: host centrado, esquinas redondeadas y variantes compacta/ancha", () => {
  const css = read("src/styles/app.css");
  assert.match(css, /\.bottom-sheet\s*\{[\s\S]*?align-items:\s*center;[\s\S]*?justify-content:\s*center;/);
  assert.match(css, /\.sheet-panel\s*\{[\s\S]*?border-radius:\s*var\(--shape-2xl\);/);
  assert.match(css, /\.bottom-sheet\.sheet-compact \.sheet-panel/);
  assert.match(css, /\.bottom-sheet\.sheet-wide \.sheet-panel/);
  assert.ok(!css.includes(".sheet-handle"), "sin asa de hoja inferior");
  assert.ok(!read("index.html").includes("sheet-handle"));
  assert.match(css, /\.bottom-sheet\.sheet-bottom \.sheet-panel/);
  assert.match(css, /@keyframes sheet-bottom-in/);
  assert.ok(read("index.html").includes('id="sheet-ref"'), "chip de referencia en el encabezado de hojas");
});

test("herramientas por versículo: salida inferior con referencia del versículo y nota con carga inmediata", () => {
  const tools = read("src/features/tools/index.ts");
  assert.match(tools, /makeSheetHost\(verseCtx\?\.ref\)/, "comentarios/interlineal/Strong usan la referencia del versículo");
  assert.match(tools, /makeSheetHost\(reference\)/, "comparar versiones usa la referencia del versículo");
  assert.match(tools, /size: "bottom", reference: ref/, "la nota y el fallback abren en salida inferior");
  assert.match(tools, /Cargando nota…/, "la nota abre al instante con estado de carga");
  assert.match(tools, /\.catch\(\(err\) =>/, "si falla la carga de la nota se muestra error en la hoja");
  const sheet = read("src/app/sheet.ts");
  assert.match(sheet, /export type SheetSize = "compact" \| "default" \| "wide" \| "bottom"/);
  assert.match(sheet, /reference\?: string/);
  assert.match(sheet, /setSheetReference\(options\.reference\)/);
  assert.match(sheet, /if \(options\.size === "bottom"\) sheet\.classList\.add\("sheet-bottom"\)/);
  const reading = read("src/features/reading/index.ts");
  assert.match(reading, /function revealSelectedVerseTools/, "las herramientas del versículo se mantienen visibles sobre el dock");
  assert.match(reading, /closest\("\.verse-float"\)\) return/, "pulsar la barra no deselecciona el versículo");
  const highlights = read("src/features/highlights/index.ts");
  assert.match(highlights, /suppressClickUntil = 0;\s*\n\s*const textEl = target\.closest/, "un gesto previo no bloquea el siguiente toque");
});

test("buscador: worker compatible con Vite 6, base URL y error real en consola", () => {
  const lexical = read("src/core/search/lexical.ts");
  const worker = read("src/workers/search.worker.ts");
  const feature = read("src/features/search/index.ts");
  assert.match(lexical, /search\.worker\.ts\?worker/);
  assert.match(worker, /import\.meta\.env\.BASE_URL/);
  assert.match(feature, /catch \(err\)[\s\S]*console\.error\(/);
});

test("src/core no importa app ni features", () => {
  const bad = [];
  for (const f of srcFiles.filter((f) => rel(f).startsWith("src/core/"))) {
    const text = readFileSync(f, "utf8");
    if (/from\s+["'][^"']*(\/app\/|\/features\/)/.test(text)) bad.push(rel(f));
  }
  assert.deepEqual(bad, []);
});

test("ninguna feature importa main.ts ni otra feature", () => {
  const bad = [];
  for (const f of srcFiles.filter((f) => rel(f).startsWith("src/features/"))) {
    const text = readFileSync(f, "utf8");
    const file = rel(f);
    const ownDir = path.posix.dirname(file);
    for (const m of text.matchAll(/from\s+["']([^"']+)["']/g)) {
      const spec = m[1];
      if (spec.includes("/main")) bad.push(`${file} -> ${spec}`);
      if (spec.includes("/features/")) {
        const resolved = path.posix.normalize(path.posix.join(ownDir, spec));
        if (!resolved.startsWith(ownDir + "/")) bad.push(`${file} -> ${spec}`);
      }
    }
  }
  assert.deepEqual(bad, []);
});

test("solo src/app/modules.ts importa features desde src/app", () => {
  const bad = [];
  for (const f of srcFiles.filter((f) => rel(f).startsWith("src/app/"))) {
    const file = rel(f);
    if (file === "src/app/modules.ts") continue;
    const text = readFileSync(f, "utf8");
    if (/from\s+["'][^"']*\/features\//.test(text)) bad.push(file);
  }
  assert.deepEqual(bad, []);
});

test("modules.ts registra todas las features existentes", () => {
  const modules = read("src/app/modules.ts");
  const featDir = path.join(root, "src/features");
  for (const name of readdirSync(featDir)) {
    if (!statSync(path.join(featDir, name)).isDirectory()) continue;
    assert.ok(modules.includes(`../features/${name}/index.ts`), `Falta ${name} en modules.ts`);
  }
});

test("cada feature exporta register() y no edita main.ts", () => {
  const featDir = path.join(root, "src/features");
  for (const name of readdirSync(featDir)) {
    if (!statSync(path.join(featDir, name)).isDirectory()) continue;
    const index = read(`src/features/${name}/index.ts`);
    assert.match(index, /export function register\(/, `${name} no exporta register()`);
  }
});

test("CI y runtime usan Node 22: .nvmrc, engines y workflow", () => {
  assert.equal(read(".nvmrc").trim(), "22");
  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.engines?.node, ">=22.6");
  const wf = read(".github/workflows/build-apk.yml");
  assert.match(wf, /node-version:\s*22\b/);
  assert.match(wf, /timeout-minutes:\s*30\b/);
  assert.match(wf, /actions\/checkout@v4/);
  assert.match(wf, /actions\/setup-node@v4/);
});

test("npm test ejecuta todos los tests con tsx y el workflow corre typecheck/test/build", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.scripts.test, "node --import tsx --test tests/*.test.mjs");
  assert.ok(pkg.devDependencies.tsx, "tsx debe estar en devDependencies");
  const testFiles = readdirSync(path.join(root, "tests")).filter((f) => f.endsWith(".test.mjs"));
  assert.ok(testFiles.length >= 4, `tests encontrados: ${testFiles.join(", ")}`);
  const wf = read(".github/workflows/build-apk.yml");
  assert.match(wf, /run: npm run typecheck/);
  assert.match(wf, /run: npm test/);
  assert.match(wf, /run: npm run build/);
  assert.match(wf, /npm run test:smoke/);
});
