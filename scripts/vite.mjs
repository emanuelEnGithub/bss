// Resuelve Vite en el dispositivo o en local y lo lanza con el proyecto como root.
// En Android la carpeta de trabajo es /storage/emulated/0, donde los binarios
// nativos (esbuild/rollup) no pueden mapearse; se usa una copia ejecutable en
// /data/local/tmp en ese caso. En desktop se usa node_modules normal.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

const LOCAL = path.resolve("node_modules/vite/dist/node/cli.js");
const FALLBACK = "/data/local/tmp/androidharness-scratch/suite/node_modules/vite/dist/node/cli.js";

function usable(p) {
  if (!existsSync(p)) return false;
  const r = spawnSync(process.execPath, [p, "--version"], { encoding: "utf8" });
  return r.status === 0;
}

const cli = usable(LOCAL) ? LOCAL : usable(FALLBACK) ? FALLBACK : null;
if (!cli) {
  console.error("No se encontró Vite ejecutable. En desktop: npm install. En el móvil: instala el bundle en /data/local/tmp/androidharness-scratch/suite.");
  process.exit(1);
}

const args = process.argv.slice(2);
const r = spawnSync(process.execPath, [cli, ...args], { stdio: "inherit", cwd: process.cwd() });
process.exit(r.status ?? 1);
