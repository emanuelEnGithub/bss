// Aserciones permanentes sobre la integridad de los comentarios históricos.
// Ejecutar: node --test tests/commentaries.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import {
  loadCommentaries,
  normalizeText,
  hashText,
  detectMixedText,
  isAuthorTitle,
  VALID_ERAS,
} from "../utils/audit-commentaries.mjs";

const { entries } = loadCommentaries(process.cwd());

test("comentarios: no hay DUP_EXACT dentro de (era, author, work, ref)", () => {
  const seen = new Map();
  const dups = [];
  for (const { file, entry: e } of entries) {
    if (!e) continue;
    const text = e.text_es ?? e.text_en ?? "";
    const key = [e.era, e.author, e.work, e.ref, hashText(normalizeText(text))].join("|");
    if (seen.has(key)) dups.push(`${file} :: ${e.ref} :: ${e.author} :: ${e.work}`);
    else seen.set(key, file);
  }
  assert.equal(dups.length, 0, `DUP_EXACT encontrados:\n${dups.slice(0, 10).join("\n")}`);
});

test("comentarios: no hay MIXED_AUTHORS con ≥2 marcadores de sección de obra", () => {
  // Los casos aprobados para revisión manual no se tocan y quedan excluidos aquí.
  const manual = new Set();
  const manualPath = path.join(process.cwd(), "utils/reports/comments-needs-manual-review.json");
  if (existsSync(manualPath)) {
    const data = JSON.parse(readFileSync(manualPath, "utf8"));
    for (const c of data.cases || []) manual.add(`${c.file}|${c.ref}|${c.author}|${c.work}`);
  }
  const bad = [];
  for (const { file, entry: e } of entries) {
    if (!e) continue;
    for (const t of [e.text_es, e.text_en]) {
      if (typeof t !== "string" || !t) continue;
      const mixed = detectMixedText(t);
      if (mixed.section.count >= 2) {
        if (manual.has(`${file}|${e.ref}|${e.author}|${e.work}`)) break;
        bad.push(`${file} :: ${e.ref} :: ${e.author} :: ${mixed.reasons.join(" ; ")}`);
        break;
      }
    }
  }
  assert.equal(bad.length, 0, `MIXED_AUTHORS (marcadores de sección) encontrados:\n${bad.slice(0, 10).join("\n")}`);
});

test("comentarios: author no es título de obra", () => {
  const bad = [];
  for (const { file, entry: e } of entries) {
    if (!e) continue;
    if (isAuthorTitle(e.author)) bad.push(`${file} :: ${e.ref} :: author="${e.author}"`);
  }
  assert.equal(bad.length, 0, `AUTHOR_IS_TITLE encontrados:\n${bad.slice(0, 10).join("\n")}`);
});

test("comentarios: era está en el enum válido", () => {
  const bad = [];
  for (const { file, entry: e } of entries) {
    if (!e) continue;
    if (!VALID_ERAS.has(e.era)) bad.push(`${file} :: ${e.ref} :: era="${e.era}"`);
  }
  assert.equal(bad.length, 0, `Eras inválidas:\n${bad.slice(0, 10).join("\n")}`);
});
