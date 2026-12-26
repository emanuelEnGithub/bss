#!/usr/bin/env node
/**
 * Genera las introducciones de los 66 libros desde la API oficial de Wikipedia en español.
 * Salida: public/data/intros/books.json
 *   { "01": { "title": "Génesis", "extract": "...", "markdown": "...", "url": "...",
 *             "license": "CC BY-SA 4.0", "images": [{ "src", "alt", "caption", "credit" }] }, ... }
 *
 * Las imágenes de los libros prioritarios se descargan a public/data/intros/images/
 * para funcionar sin red en el APK. Si una descarga falla, se usa un placeholder local.
 *
 * Uso: node utils/build-book-intros.mjs
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const ROOT = process.cwd();
const INDEX = join(ROOT, "public", "data", "rv1909", "spa", "index.json");
const OUT = join(ROOT, "public", "data", "intros", "books.json");
const IMAGE_DIR = join(ROOT, "public", "data", "intros", "images");
const CREDITS = join(ROOT, "CREDITS.md");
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

/** Imágenes relevantes (Wikimedia Commons) por libro prioritario. */
const IMAGE_PLAN = {
  "01": [
    { file: "Archivo:Adam-und-Eva-1513.jpg", caption: "La caída del hombre, por Lucas Cranach el Viejo" },
    { file: "Archivo:Andrea del Sarto 006.jpg", caption: "El sacrificio de Isaac, por Andrea del Sarto" },
  ],
  "02": [
    { file: "Archivo:David Roberts-IsraelitesLeavingEgypt 1828.jpg", caption: "Los israelitas saliendo de Egipto, por David Roberts" },
    { file: "Archivo:Decalogue parchment by Jekuthiel Sofer 1768.jpg", caption: "Decálogo de Jekuthiel Sofer (1768)" },
  ],
  "19": [
    { file: "Archivo:Psałterz florianski1.jpg", caption: "Salterio de San Floriano" },
    { file: "Archivo:Utrecht Psalter (cropped).jpg", caption: "Salterio de Utrecht" },
  ],
  "40": [
    { file: "Archivo:Meister der Ada-Gruppe 002.jpg", caption: "Evangelio de Mateo, códice de la escuela de Ada" },
    { file: "Archivo:KellsFol034rChiRhoMonogram.jpg", caption: "Monograma Chi-Rho del Libro de Kells" },
  ],
  "43": [
    { file: "Archivo:Codexaureus 25.jpg", caption: "Evangelio de Juan, Codex Aureus de Echternach" },
    { file: "Archivo:P52 recto.jpg", caption: "Papiro P52 (recto), fragmento del Evangelio de Juan" },
  ],
  "66": [
    { file: "Archivo:Apokalipsis XVI.jpg", caption: "El Apocalipsis, icono bizantino" },
    { file: "Archivo:Durer Revelation Four Riders.jpg", caption: "Los cuatro jinetes del Apocalipsis, por Alberto Durero" },
  ],
};

const PLACEHOLDER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360" role="img" aria-label="Imagen no disponible">
  <rect width="640" height="360" rx="24" fill="#272a33"/>
  <text x="320" y="180" fill="#c4c6d4" font-family="sans-serif" font-size="20" text-anchor="middle">Imagen no disponible</text>
</svg>
`;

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

function stripHtml(raw) {
  return String(raw || "")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();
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

async function fetchImageInfo(fileTitle) {
  const data = await api({
    action: "query",
    prop: "imageinfo",
    iiprop: "url|size|mime|extmetadata",
    iiurlwidth: "720",
    titles: fileTitle,
  });
  const page = Object.values(data?.query?.pages || {})[0];
  if (!page || !page.imageinfo?.[0]) return null;
  return page.imageinfo[0];
}

function extFromMime(mime) {
  if (mime === "image/png") return "png";
  if (mime === "image/webp") return "webp";
  return "jpg";
}

async function downloadImage(ii, filename) {
  const urls = [ii.thumburl, ii.url]
    .filter(Boolean)
    .map((url) => String(url).replace(/^https:\/\/thumb\.wikimedia\.org\//, "https://upload.wikimedia.org/").replace(/\?.*$/, ""));
  for (const url of urls) {
    try {
      const res = await fetch(url, { headers: { "user-agent": UA } });
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (!buf.length) continue;
      writeFileSync(join(IMAGE_DIR, filename), buf);
      return true;
    } catch (err) {
      console.warn(`  aviso: falló la descarga de ${filename} (${err.message})`);
    }
  }
  return false;
}

async function buildImages(book, bookName, out, creditRows) {
  const plan = IMAGE_PLAN[book.file];
  if (!plan) return;
  const images = [];
  for (let idx = 0; idx < plan.length; idx += 1) {
    const { file: fileTitle, caption } = plan[idx];
    try {
      const ii = await fetchImageInfo(fileTitle);
      if (!ii) {
        console.warn(`  aviso: imagen no encontrada en Commons: ${fileTitle}`);
        images.push({
          src: "/data/intros/images/placeholder.svg",
          alt: `Imagen no disponible: ${bookName}`,
          caption: "Imagen no disponible",
          credit: "Wikipedia (CC BY-SA 4.0)",
        });
        continue;
      }
      const meta = ii.extmetadata || {};
      const author = stripHtml(meta.Artist?.value) || "Wikimedia Commons";
      const license = stripHtml(meta.LicenseShortName?.value) || "CC BY-SA 4.0";
      const filename = `${book.file}-${idx + 1}.${extFromMime(ii.mime)}`;
      const ok = await downloadImage(ii, filename);
      if (!ok) {
        console.warn(`  aviso: usando placeholder para ${filename}`);
        images.push({
          src: "/data/intros/images/placeholder.svg",
          alt: `Imagen no disponible: ${caption}`,
          caption: "Imagen no disponible",
          credit: "Wikipedia (CC BY-SA 4.0)",
        });
        continue;
      }
      const src = `/data/intros/images/${filename}`;
      const alt = caption || bookName;
      const credit = `${author} · ${license} · Wikimedia Commons`;
      images.push({ src, alt, caption, credit });
      creditRows.push({
        filename,
        caption,
        author,
        license,
        commonsTitle: fileTitle.replace(/^Archivo:/, ""),
      });
      console.log(`  IMG ${book.file} ${filename} (${author}, ${license})`);
    } catch (err) {
      console.warn(`  aviso: imagen ${fileTitle}: ${err.message}`);
      images.push({
        src: "/data/intros/images/placeholder.svg",
        alt: `Imagen no disponible: ${caption}`,
        caption: "Imagen no disponible",
        credit: "Wikipedia (CC BY-SA 4.0)",
      });
    }
  }
  out[book.file].images = images;
}

function updateCredits(creditRows) {
  if (!existsSync(CREDITS)) return;
  const lines = creditRows.map((row) => {
    const commonsUrl = `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(row.commonsTitle.replace(/ /g, "_"))}`;
    return `- \`public/data/intros/images/${row.filename}\` — «${row.caption}». Autor: ${row.author}. Licencia: ${row.license}. [Archivo original](${commonsUrl}).`;
  });
  const block = `<!-- INTRO-IMAGES:START -->
## Imágenes de las introducciones

Las imágenes de \`public/data/intros/images/\` se descargan en el build (\`utils/build-book-intros.mjs\`)
desde la API de Wikipedia en español / **Wikimedia Commons** y se guardan en local para funcionar sin red.
Si una descarga falla, la app muestra un placeholder local (\`placeholder.svg\`).

${lines.join("\n")}
<!-- INTRO-IMAGES:END -->`;
  const current = readFileSync(CREDITS, "utf8").replace(/\r\n/g, "\n");
  const updated = /<!-- INTRO-IMAGES:START -->[\s\S]*?<!-- INTRO-IMAGES:END -->/.test(current)
    ? current.replace(/<!-- INTRO-IMAGES:START -->[\s\S]*?<!-- INTRO-IMAGES:END -->/, block)
    : `${current.trimEnd()}\n\n${block}\n`;
  writeFileSync(CREDITS, updated, "utf8");
}

async function main() {
  const books = JSON.parse(readFileSync(INDEX, "utf8"));
  const existing = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : {};
  const out = {};
  const missing = [];
  const creditRows = [];

  mkdirSync(IMAGE_DIR, { recursive: true });
  writeFileSync(join(IMAGE_DIR, "placeholder.svg"), PLACEHOLDER_SVG, "utf8");

  for (const book of books) {
    let found = existing[book.file];
    if (!found || !found.extract) {
      const candidates = CANDIDATES[book.file] || [book.bookName];
      found = null;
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
    }
    if (!found || !found.extract) {
      missing.push(`${book.file} ${book.bookName}`);
      continue;
    }
    const extract = cleanExtract(found.extract);
    out[book.file] = {
      title: found.title,
      extract,
      markdown: extract,
      url: found.url,
      license: found.license || "CC BY-SA 4.0",
    };
    await buildImages(book, book.bookName, out, creditRows);
    console.log(`OK ${book.file} ${book.bookName} → ${found.title} (${extract.length} car., ${out[book.file].images?.length || 0} img)`);
  }

  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(out, null, 2) + "\n", "utf8");
  updateCredits(creditRows);
  console.log(`\nGeneradas ${Object.keys(out).length}/66 introducciones. Faltantes: ${missing.length}`);
  if (missing.length) console.log("FALTAN:", missing.join(", "));
  if (missing.length) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
