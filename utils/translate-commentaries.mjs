#!/usr/bin/env node
/**
 * Traduce al español los comentarios que solo existen en inglés (Padres de la Iglesia,
 * clásicos sin traducción ES publicada) con un endpoint compatible con OpenAI.
 *
 * Configuración por variables de entorno:
 *   TRANSLATE_BASE_URL   p. ej. https://api.openai.com/v1  (obligatorio)
 *   TRANSLATE_API_KEY    clave del servicio
 *   TRANSLATE_MODEL      modelo (por defecto gpt-4o-mini)
 *
 * Guarda la caché incremental en utils/.cache/commentaries-es.json
 * (clave = sha1 de los 16 primeros hex del texto inglés normalizado) y escribe
 * `text_es` + `html` en los JSON de capítulo que ya tengan `text_en`.
 *
 * Uso:
 *   TRANSLATE_BASE_URL=... TRANSLATE_API_KEY=... node utils/translate-commentaries.mjs --limit 50
 *   node utils/translate-commentaries.mjs --book 01 --chapter 1 --dry-run
 *
 * Nunca traduce todo el corpus por defecto: `--limit` limita las entradas por ejecución.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const ROOT = process.cwd();
const DATA_DIR = join(ROOT, "public", "data", "commentaries");
const CACHE_PATH = join(ROOT, "utils", ".cache", "commentaries-es.json");

const BASE_URL = (process.env.TRANSLATE_BASE_URL || "").replace(/\/+$/, "");
const API_KEY = process.env.TRANSLATE_API_KEY || "";
const MODEL = process.env.TRANSLATE_MODEL || "gpt-4o-mini";

const SYSTEM_PROMPT =
  "Eres un traductor experto de comentarios bíblicos históricos al español. " +
  "Traduce el texto del inglés al español de forma fiel y completa, con registro académico y " +
  "terminología teológica habitual en español. Conserva los nombres propios, las referencias " +
  "bíblicas y el orden de los párrafos. No añadas comentarios, notas ni títulos: devuelve solo la traducción.";

/* ---------- Normalización compartida con build-commentaries.py ---------- */

export function normalizeText(raw) {
  return String(raw ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function textHash(raw) {
  return createHash("sha1").update(normalizeText(raw), "utf8").digest("hex").slice(0, 16);
}

/* ---------- Opciones ---------- */

function parseArgs(argv) {
  const opts = { limit: 20, era: null, book: null, chapter: null, dryRun: false, all: false };
  for (const arg of argv) {
    if (arg === "--dry-run") opts.dryRun = true;
    else if (arg === "--all") opts.all = true;
    else if (arg.startsWith("--limit=")) opts.limit = Math.max(1, parseInt(arg.slice(8), 10) || 1);
    else if (arg.startsWith("--era=")) opts.era = arg.slice(6);
    else if (arg.startsWith("--book=")) opts.book = arg.slice(7).padStart(2, "0");
    else if (arg.startsWith("--chapter=")) opts.chapter = parseInt(arg.slice(10), 10);
    else if (arg === "--help" || arg === "-h") opts.help = true;
  }
  return opts;
}

/* ---------- Caché ---------- */

function loadCache() {
  if (!existsSync(CACHE_PATH)) return {};
  try {
    const data = JSON.parse(readFileSync(CACHE_PATH, "utf8"));
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

function saveCache(cache) {
  mkdirSync(dirname(CACHE_PATH), { recursive: true });
  writeFileSync(CACHE_PATH, JSON.stringify(cache, null, 2) + "\n", "utf8");
}

/* ---------- HTML de salida ---------- */

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function plainToHtml(text) {
  return String(text ?? "")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
    .join("\n");
}

/* ---------- Endpoint OpenAI-compatible ---------- */

function splitForTranslation(text, maxChars = 3500) {
  const paragraphs = String(text).split(/\n{2,}/);
  const chunks = [];
  let current = "";
  for (const p of paragraphs) {
    if (current && current.length + p.length + 2 > maxChars) {
      chunks.push(current);
      current = p;
    } else {
      current = current ? `${current}\n\n${p}` : p;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

async function translateChunk(text) {
  const res = await fetch(`${BASE_URL}/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(API_KEY ? { authorization: `Bearer ${API_KEY}` } : {}),
    },
    body: JSON.stringify({
      model: MODEL,
      temperature: 0.2,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: text },
      ],
    }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`HTTP ${res.status}${detail ? `: ${detail.slice(0, 200)}` : ""}`);
  }
  const data = await res.json();
  const out = data?.choices?.[0]?.message?.content;
  if (typeof out !== "string" || !out.trim()) throw new Error("respuesta vacía del endpoint de traducción");
  return out.trim();
}

async function translateText(text) {
  const parts = [];
  for (const chunk of splitForTranslation(text)) {
    parts.push(await translateChunk(chunk));
  }
  return parts.join("\n\n");
}

/* ---------- Recorrido de los JSON ---------- */

function chapterFiles(opts) {
  const files = [];
  if (!existsSync(DATA_DIR)) return files;
  for (const era of readdirSync(DATA_DIR, { withFileTypes: true })) {
    if (!era.isDirectory()) continue;
    if (opts.era && era.name !== opts.era) continue;
    for (const book of readdirSync(join(DATA_DIR, era.name), { withFileTypes: true })) {
      if (!book.isDirectory()) continue;
      if (opts.book && book.name !== opts.book) continue;
      for (const file of readdirSync(join(DATA_DIR, era.name, book.name))) {
        if (!file.endsWith(".json")) continue;
        const chapter = parseInt(file.replace(/\.json$/, ""), 10);
        if (opts.chapter && chapter !== opts.chapter) continue;
        files.push(join(DATA_DIR, era.name, book.name, file));
      }
    }
  }
  return files.sort();
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log("Uso: TRANSLATE_BASE_URL=... TRANSLATE_API_KEY=... node utils/translate-commentaries.mjs [--limit=N] [--era=] [--book=] [--chapter=] [--dry-run]");
    return;
  }
  if (!BASE_URL) {
    console.error("Falta TRANSLATE_BASE_URL (endpoint compatible con OpenAI, p. ej. https://api.openai.com/v1).");
    process.exitCode = 2;
    return;
  }

  const cache = loadCache();
  const files = chapterFiles(opts);
  let translated = 0;
  let reused = 0;
  let failures = 0;

  const run = async () => {
    for (const file of files) {
      if (translated >= opts.limit) break;
      let payload;
      try {
        payload = JSON.parse(readFileSync(file, "utf8"));
      } catch {
        continue;
      }
      const entries = Array.isArray(payload?.entries) ? payload.entries : [];
      let dirty = false;

      for (const entry of entries) {
        if (translated >= opts.limit) break;
        if (entry.text_es || !entry.text_en) continue;
        const key = textHash(entry.text_en);

        if (cache[key]) {
          entry.text_es = cache[key];
          delete entry.html;
          reused += 1;
          dirty = true;
          continue;
        }

        if (opts.dryRun) {
          console.log(`[dry-run] ${entry.author} · ${entry.ref} · ${entry.text_en.length} caracteres`);
          translated += 1;
          continue;
        }

        console.log(`Traduciendo ${entry.author} · ${entry.ref} (${file.split("/data/commentaries/")[1]})…`);
        try {
          const es = await translateText(entry.text_en);
          cache[key] = es;
          saveCache(cache);
          entry.text_es = es;
          delete entry.html;
          entry.key = key;
          translated += 1;
          dirty = true;
        } catch (err) {
          failures += 1;
          console.error(`  AVISO: ${err.message}`);
        }
      }

      if (dirty && !opts.dryRun) {
        writeFileSync(file, JSON.stringify(payload, null, 0) + "\n", "utf8");
      }
    }
  };

  run().then(() => {
    if (!opts.dryRun) saveCache(cache);
    console.log(
      `\nTraducidas: ${translated} · reutilizadas de caché: ${reused} · fallos: ${failures}\nCaché: ${CACHE_PATH}`
    );
  });
}

if (process.argv[1] && process.argv[1].endsWith("translate-commentaries.mjs")) main();
