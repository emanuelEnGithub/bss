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
    "view-buscador",
    "view-vault",
    "read-version-btn",
    "read-search-btn",
    "verses-container",
    "reading-canvas",
    "bottom-sheet",
    "sheet-body",
    "home-account-btn",
    "home-tools-btn",
    "search-input",
    "search-results",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Falta id="${id}" en index.html`);
  }
  assert.ok(!html.includes("read-menu-btn"), "el menú de tres puntos debe estar eliminado del DOM");
});

test("cabecera de Lectura en orden: BSS | Versión | Libro | Capítulo | Buscar", () => {
  const html = read("index.html");
  const pos = (id) => html.indexOf(`id="${id}"`);
  assert.ok(pos("read-home-btn") >= 0 && pos("read-home-btn") < pos("read-version-btn"));
  assert.ok(pos("read-version-btn") < pos("read-book-btn"));
  assert.ok(pos("read-book-btn") < pos("read-chapter-btn"));
  assert.ok(pos("read-chapter-btn") < pos("read-search-btn"));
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
