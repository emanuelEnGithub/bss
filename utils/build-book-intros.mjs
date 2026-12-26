#!/usr/bin/env node
/**
 * Genera las introducciones de los 66 libros desde la API oficial de Wikipedia en español.
 * Salida: public/data/intros/books.json
 *   { "01": { "title": "Génesis", "extract": "...", "url": "...", "license": "CC BY-SA 4.0" }, ... }
 *
 * Uso: node utils/build-book-intros.mjs
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const ROOT = process.cwd();
const INDEX = join(ROOT, "public", "data", "rv1909", "spa", "index.json");
const OUT = join(ROOT, "public", "data", "intros", "books.json");
const API = "https://es.wikipedia.org/w/api.php";
const UA = "StudySuite-BBS-intros/1.0 (https://github.com/emanuelEnGithub/bss)";
const MAX_CHARS = 4500;

/** Títulos candidatos por archivo de libro (01..66). Se prueban en orden. */
const CANDIDATES = {
  "01": ["Libro del Génesis", "Génesis"],
  "02": ["Libro del Éxodo", "Éxodo"],
  "03": ["Levítico"],
  "04": ["Números (Biblia)", "Libro de los Números"],
  "05": ["Deuteronomio"],
  "06": ["Libro de Josué"],
  "07": ["Libro de los Jueces"],
  "08": ["Libro de Rut"],
  "09": ["Primer libro de Samuel", "Libros de Samuel"],
  "10": ["Segundo libro de Samuel", "Libros de Samuel"],
  "11": ["Primer libro de los Reyes", "Libros de los Reyes"],
  "12": ["Segundo libro de los Reyes", "Libros de los Reyes"],
  "13": ["Primer libro de las Crónicas", "Libros de las Crónicas"],
  "14": ["Segundo libro de las Crónicas", "Libros de las Crónicas"],
  "15": ["Libro de Esdras"],
  "16": ["Libro de Nehemías"],
  "17": ["Libro de Ester"],
  "18": ["Libro de Job"],
  "19": ["Salmos"],
  "20": ["Libro de los Proverbios", "Proverbios"],
  "21": ["Eclesiastés"],
  "22": ["Cantar de los Cantares"],
  "23": ["Libro de Isaías"],
  "24": ["Libro de Jeremías"],
  "25": ["Lamentaciones"],
  "26": ["Libro de Ezequiel"],
  "27": ["Libro de Daniel"],
  "28": ["Libro de Oseas"],
  "29": ["Libro de Joel"],
  "30": ["Libro de Amós"],
  "31": ["Libro de Abdías"],
  "32": ["Libro de Jonás"],
  "33": ["Libro de Miqueas"],
  "34": ["Libro de Nahúm"],
  "35": ["Libro de Habacuc"],
  "36": ["Libro de Sofonías"],
  "37": ["Libro de Ageo"],
  "38": ["Libro de Zacarías"],
  "39": ["Libro de Malaquías"],
  "40": ["Evangelio de Mateo"],
  "41": ["Evangelio de Marcos"],
  "42": ["Evangelio de Lucas"],
  "43": ["Evangelio de Juan"],
  "44": ["Hechos de los Apóstoles"],
  "45": ["Epístola a los Romanos"],
  "46": ["Primera epístola a los Corintios"],
  "47": ["Segunda epístola a los Corintios"],
  "48": ["Epístola a los Gálatas"],
  "49": ["Epístola a los Efesios"],
  "50": ["Epístola a los Filipenses"],
  "51": ["Epístola a los Colosenses"],
  "52": ["Primera epístola a los Tesalonicenses"],
  "53": ["Segunda epístola a los Tesalonicenses"],
  "54": ["Primera epístola a Timoteo"],
  "55": ["Segunda epístola a Timoteo"],
  "56": ["Epístola a Tito"],
  "57": ["Epístola a Filemón"],
  "58": ["Epístola a los Hebreos"],
  "59": ["Epístola de Santiago"],
  "60": ["Primera epístola de Pedro"],
  "61": ["Segunda epístola de Pedro"],
  "62": ["Primera epístola de Juan"],
  "63": ["Segunda epístola de Juan"],
  "64": ["Tercera epístola de Juan"],
  "65": ["Epístola de Judas"],
  "66": ["Apocalipsis"],
};

function cleanExtract(raw) {
  const text = String(raw || "")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
  if (!text) return "";
  const paras = text
    .split(/\n{2,}/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  let out = "";
  const kept = [];
  for (const p of paras) {
    if (out && out.length + p.length + 2 > MAX_CHARS) break;
    kept.push(p);
    out = kept.join("\n\n");
  }
  return kept.join("\n\n");
}

async function api(params) {
  const url = `${API}?${new URLSearchParams({ format: "json", origin: "*", ...params })}`;
  const res = await fetch(url, { headers: { "user-agent": UA } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function fetchCandidate(title) {
  const data = await api({
    action: "query",
    prop: "extracts|info",
    inprop: "url",
    explaintext: "1",
    exsectionformat: "plain",
    redirects: "1",
    titles: title,
  });
  const pages = data?.query?.pages || {};
  for (const page of Object.values(pages)) {
    if (page.missing !== undefined || !page.extract) continue;
    const t = String(page.title || "");
    if (/desambiguación/i.test(t) || /puede referirse a|pueden referirse a/i.test(String(page.extract).slice(0, 400))) continue;
    return {
      title: t,
      extract: cleanExtract(page.extract),
      url: page.fullurl || `https://es.wikipedia.org/wiki/${encodeURIComponent(t.replace(/ /g, "_"))}`,
    };
  }
  return null;
}

async function searchFallback(query) {
  const data = await api({ action: "query", list: "search", srlimit: "3", srsearch: query });
  for (const hit of data?.query?.search || []) {
    const found = await fetchCandidate(hit.title);
    if (found) return found;
  }
  return null;
}

async function main() {
  const books = JSON.parse(readFileSync(INDEX, "utf8"));
  const out = {};
  const missing = [];
  for (const book of books) {
    const candidates = CANDIDATES[book.file] || [book.bookName];
    let found = null;
    for (const title of candidates) {
      try {
        found = await fetchCandidate(title);
      } catch (err) {
        console.error(`  error ${book.file} «${title}»: ${err.message}`);
      }
      if (found) break;
    }
    if (!found) {
      try {
        found = await searchFallback(`${candidates[0]} Biblia libro`);
      } catch (err) {
        console.error(`  error búsqueda ${book.file}: ${err.message}`);
      }
    }
    if (!found || !found.extract) {
      missing.push(`${book.file} ${book.bookName}`);
      continue;
    }
    out[book.file] = { ...found, license: "CC BY-SA 4.0" };
    console.log(`OK ${book.file} ${book.bookName} → ${found.title} (${found.extract.length} car.)`);
  }
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(out, null, 2) + "\n", "utf8");
  console.log(`\nGeneradas ${Object.keys(out).length}/66 introducciones. Faltantes: ${missing.length}`);
  if (missing.length) console.log("FALTAN:", missing.join(", "));
  if (missing.length) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
