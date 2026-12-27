// Corrección acotada de comentarios:
// 1) Cortar SOLO entradas con >=2 marcadores de sección fuertes en líneas de encabezado.
// 2) Eliminar SOLO empty/tiny que no parezcan remisiones válidas.
// Casos dudosos van a utils/reports/comments-needs-manual-review.json sin tocar.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {
  DEFAULT_ROOT,
  COMMENTARIES_DIR,
  listCommentaryFiles,
  normalizeText,
  countSectionMarkers,
} from "./audit-commentaries.mjs";

const MANUAL_REVIEW_PATH = "utils/reports/comments-needs-manual-review.json";

// Patrones de remisión válida (se preservan aunque sean cortos).
const REMISSION_RE = /(\bSee |cf\.|v\.|ch\.|[0-9]+:[0-9]+|\bVer |Véase |\b\d+\b)/i;

// Regex combinada de marcadores/separadores de corte.
const CUT_RE =
  /(The Hexaemeron · |Commentary · |\bHomily [IVX]+\b|\bBook [IVX]+\b|\bChapter [0-9]+\b|\bSection [0-9]+\b|\bNarrative [0-9]+\b|^#{1,3} )/gm;

function sha1Short(s) {
  return crypto.createHash("sha1").update(s).digest("hex").slice(0, 16);
}

function escapeHtml(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function htmlFromText(t) {
  return escapeHtml(t)
    .split(/\n{2,}/)
    .map((p) => `<p>${p.replace(/\n/g, "<br>")}</p>`)
    .join("\n");
}

function lineStartMarkerPositions(text) {
  const positions = [];
  CUT_RE.lastIndex = 0;
  let m;
  while ((m = CUT_RE.exec(text)) !== null) {
    const pos = m.index;
    const prevLine = text.slice(text.lastIndexOf("\n", pos - 1) + 1, pos);
    if (/^\s*$/.test(prevLine)) positions.push(pos);
  }
  // Separadores de línea --- / ***
  const sepRe = /(^|\n)\s*(?:---|\*\*\*)\s*(?=\n|$)/g;
  let sm;
  while ((sm = sepRe.exec(text)) !== null) {
    const pos = text.indexOf("---", sm.index) >= 0 && sm[0].includes("---") ? sm.index + sm[0].indexOf("---") : sm.index + sm[0].indexOf("***");
    if (pos > 0 && !positions.includes(pos)) positions.push(pos);
  }
  return [...new Set(positions)].sort((a, b) => a - b);
}

function extendWork(baseWork, fragment) {
  const firstLine = fragment.split("\n")[0].trim();
  if (!/^(?:Homily [IVX]+|Book [IVX]+|Chapter [0-9]+|Section [0-9]+|Narrative [0-9]+|The Hexaemeron · |Commentary · )/.test(firstLine)) {
    return baseWork;
  }
  const suffix = firstLine.length > 100 ? firstLine.slice(0, 100).trimEnd() + "…" : firstLine;
  return baseWork.includes(suffix) ? baseWork : `${baseWork} — ${suffix}`;
}

function splitBilingualEs(esText, ratios) {
  const breaks = [];
  for (let i = 0; i < esText.length - 1; i++) {
    if (esText[i] === "\n" && esText[i + 1] === "\n") breaks.push(i);
  }
  if (!breaks.length) return null;
  const cuts = [];
  for (const r of ratios) {
    const target = r * esText.length;
    let best = breaks[0];
    for (const b of breaks) if (Math.abs(b - target) < Math.abs(best - target)) best = b;
    cuts.push(best);
  }
  const uniq = [...new Set(cuts)].sort((a, b) => a - b);
  if (uniq.length !== cuts.length) return null;
  const parts = [];
  let prev = 0;
  for (const c of uniq) {
    parts.push(esText.slice(prev, c).trim());
    prev = c + 2;
  }
  parts.push(esText.slice(prev).trim());
  return parts;
}

function isTiny(entry) {
  const es = normalizeText(entry.text_es);
  const en = normalizeText(entry.text_en);
  return es.length < 40 && en.length < 40;
}

function isRemission(entry) {
  const es = typeof entry.text_es === "string" ? entry.text_es : "";
  const en = typeof entry.text_en === "string" ? entry.text_en : "";
  return REMISSION_RE.test(es) || REMISSION_RE.test(en);
}

function fixEntry(entry, ctx) {
  const texts = [entry.text_es, entry.text_en].filter((t) => typeof t === "string" && t.length > 0);
  const strong = texts.some((t) => countSectionMarkers(t).count >= 2);

  if (strong) {
    const strongField = entry.text_en && countSectionMarkers(entry.text_en).count >= 2 ? "text_en" : "text_es";
    const baseText = entry[strongField];
    const positions = lineStartMarkerPositions(baseText);
    const canSplit = positions.length >= 2;
    if (!canSplit) {
      ctx.manual.push({
        file: ctx.file,
        ref: entry.ref,
        author: entry.author,
        work: entry.work,
        lang: entry.lang,
        reason: "MIXED_AUTHORS: >=2 marcadores fuertes pero sin cortes claros en encabezados de línea",
        markers: countSectionMarkers(baseText).matched,
        snippet: baseText.slice(0, 160),
      });
      return [entry];
    }
    // Segmentos reales: si hay texto antes del primer encabezado, es un fragmento previo.
    const enParts = [];
    let prev = 0;
    for (const p of positions) {
      if (p > prev) {
        enParts.push({ start: prev, text: baseText.slice(prev, p).trim() });
        prev = p;
      } else if (p <= prev) {
        prev = p;
      }
    }
    enParts.push({ start: prev, text: baseText.slice(prev).trim() });
    const enFragments = enParts.map((p) => p.text);

    let esFragments = null;
    if (entry.text_es && entry.text_es.trim()) {
      const ratios = enParts.slice(1).map((p) => p.start / baseText.length);
      esFragments = splitBilingualEs(entry.text_es, ratios);
      if (!esFragments || esFragments.length !== enFragments.length) {
        ctx.manual.push({
          file: ctx.file,
          ref: entry.ref,
          author: entry.author,
          work: entry.work,
          lang: entry.lang,
          reason: "MIXED_AUTHORS: entrada bilingüe sin cortes alineados en text_es",
          markers: countSectionMarkers(baseText).matched,
          snippet: baseText.slice(0, 160),
        });
        return [entry];
      }
    }

    const out = [];
    for (let i = 0; i < enFragments.length; i++) {
      const enFrag = enFragments[i];
      const esFrag = esFragments ? esFragments[i] : undefined;
      const fragPrimary = esFrag || enFrag;
      if (normalizeText(fragPrimary).length < 40) {
        ctx.discardedFragments++;
        continue;
      }
      // Seguridad: un fragmento no debe conservar >=2 marcadores fuertes.
      if (countSectionMarkers(fragPrimary).count >= 2 || countSectionMarkers(enFrag).count >= 2) {
        ctx.manual.push({
          file: ctx.file,
          ref: entry.ref,
          author: entry.author,
          work: entry.work,
          lang: entry.lang,
          reason: "MIXED_AUTHORS: el fragmento conserva >=2 marcadores tras cortar",
          snippet: fragPrimary.slice(0, 160),
        });
        return [entry];
      }
      const newEntry = {
        era: entry.era,
        author: entry.author,
        work: extendWork(entry.work, fragPrimary),
        ref: entry.ref,
        scope: entry.scope,
        from: entry.from,
        to: entry.to,
        key: sha1Short(normalizeText(fragPrimary)),
      };
      if (esFrag) newEntry.text_es = esFrag;
      if (enFrag) {
        newEntry.text_en = enFrag;
        if (!esFrag) newEntry.html = htmlFromText(enFrag);
      }
      if (!esFrag && entry.html && !enFrag) newEntry.html = entry.html;
      newEntry.lang = esFrag ? "es" : entry.lang || "en";
      out.push(newEntry);
    }
    if (out.length === 0) {
      ctx.manual.push({
        file: ctx.file,
        ref: entry.ref,
        author: entry.author,
        work: entry.work,
        lang: entry.lang,
        reason: "MIXED_AUTHORS: todos los fragmentos quedaron <40 chars",
        snippet: baseText.slice(0, 160),
      });
      return [entry];
    }
    ctx.splitEntries += out.length;
    ctx.splitInputs++;
    return out;
  }

  // EMPTY_OR_TINY
  if (isTiny(entry)) {
    if (isRemission(entry)) {
      ctx.tinyPreserved++;
      return [entry];
    }
    ctx.tinyDeleted++;
    return [];
  }
  return [entry];
}

export function fixCommentaries({ root = DEFAULT_ROOT } = {}) {
  const files = listCommentaryFiles(root);
  const ctx = {
    manual: [],
    splitEntries: 0,
    splitInputs: 0,
    discardedFragments: 0,
    tinyDeleted: 0,
    tinyPreserved: 0,
    filesTouched: 0,
  };
  const eraEntries = {};
  const indexAbs = path.join(root, COMMENTARIES_DIR, "index.json");
  const index = JSON.parse(readFileSync(indexAbs, "utf8"));
  const indexEraBook = new Map();
  for (const era of index.eras) indexEraBook.set(era.id, era);

  for (const abs of files) {
    ctx.file = path.relative(root, abs);
    let data;
    try {
      data = JSON.parse(readFileSync(abs, "utf8"));
    } catch {
      continue;
    }
    if (!data || !Array.isArray(data.entries)) continue;
    const before = data.entries.length;
    const next = [];
    let changed = false;
    for (const entry of data.entries) {
      const res = fixEntry(entry, ctx);
      if (res.length !== 1 || res[0] !== entry) changed = true;
      next.push(...res);
    }
    if (changed) {
      ctx.filesTouched++;
      data.entries = next;
      writeFileSync(abs, JSON.stringify(data));
    }
    const eraId = data.era || data.entries[0]?.era;
    if (eraId) eraEntries[eraId] = (eraEntries[eraId] || 0) + next.length;
    if (changed && before !== next.length) {
      // nada extra: el conteo de entradas del índice se recalcula abajo
    }
  }

  // Actualizar conteo de entradas por era en index.json (si cambió).
  for (const era of index.eras) {
    if (eraEntries[era.id] !== undefined) era.entries = eraEntries[era.id];
  }
  writeFileSync(indexAbs, JSON.stringify(index));

  const manualAbs = path.join(root, MANUAL_REVIEW_PATH);
  mkdirSync(path.dirname(manualAbs), { recursive: true });
  writeFileSync(
    manualAbs,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        count: ctx.manual.length,
        cases: ctx.manual,
      },
      null,
      2
    )
  );

  return {
    filesTouched: ctx.filesTouched,
    splitInputs: ctx.splitInputs,
    splitEntries: ctx.splitEntries,
    discardedFragments: ctx.discardedFragments,
    tinyDeleted: ctx.tinyDeleted,
    tinyPreserved: ctx.tinyPreserved,
    manualReview: ctx.manual.length,
    eraEntries,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.join(DEFAULT_ROOT, "utils/fix-commentaries.mjs");
if (isMain) {
  const res = fixCommentaries();
  console.log("=== Corrección de comentarios ===");
  console.log(JSON.stringify(res, null, 2));
  console.log(`Manual review: ${MANUAL_REVIEW_PATH}`);
}
