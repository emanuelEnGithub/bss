// Pruebas unitarias de notas de palabra (marcador): modelo, store y subrayado.
import test from "node:test";
import assert from "node:assert/strict";

class MemoryStorage {
  constructor() {
    this.map = new Map();
  }
  getItem(key) {
    return this.map.has(key) ? this.map.get(key) : null;
  }
  setItem(key, value) {
    this.map.set(key, String(value));
  }
  removeItem(key) {
    this.map.delete(key);
  }
  clear() {
    this.map.clear();
  }
  key(index) {
    return [...this.map.keys()][index] ?? null;
  }
  get length() {
    return this.map.size;
  }
}

const storage = new MemoryStorage();
Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true, writable: true });

const {
  buildWordNoteDraft,
  findWordNoteInRange,
  formatWordNoteRef,
  normalizeWordNote,
  normalizeWordRanges,
  parseSegmentLocation,
  sliceVerseText,
  wordNoteExportMarkdown,
  wordNoteRanges,
  wordNoteTitle,
  wordNoteVersionLabel,
} = await import("../src/core/wordNotes.ts");
const {
  deleteWordNote,
  ensureWordNotesLoaded,
  findWordNoteForRange,
  getWordNote,
  listWordNotes,
  loadWordNotesFor,
  reloadWordNotes,
  saveWordNote,
  searchWordNotes,
  wordNotesBacklinkingNote,
  wordNotesForRef,
  wordNotesForVerse,
} = await import("../src/core/wordNoteStore.ts");

const SEGMENT = "10001001001";
const TEXT = "En el principio crió Dios los cielos y la tierra.";
const RANGE = { start: 3, end: 15 };

test("notas de palabra: crear, ubicar y pintar subrayado por rangos", async () => {
  await ensureWordNotesLoaded();
  const note = await saveWordNote({
    versionId: "rv1909",
    segmentId: SEGMENT,
    ...RANGE,
    text: "el principio",
    body: "Nota de prueba",
  });
  assert.ok(note, "la nota se crea");
  assert.equal(note.scope, "word");
  assert.equal(note.versionId, "rv1909");
  assert.equal(note.bookFile, "01");
  assert.equal(note.chapter, 1);
  assert.equal(note.verse, 1);
  assert.equal(note.start, RANGE.start);
  assert.equal(note.end, RANGE.end);
  assert.equal(note.text, "el principio");
  assert.equal(note.body, "Nota de prueba");
  assert.ok(note.id.startsWith("word-"));
  assert.ok(note.createdAt && note.updatedAt);

  const forVerse = loadWordNotesFor("rv1909", SEGMENT);
  assert.deepEqual(forVerse.map((n) => n.id), [note.id]);
  assert.equal(getWordNote(note.id)?.body, "Nota de prueba");
  assert.equal(wordNotesForVerse("01", 1, 1, "rv1909").length, 1);
  assert.equal(wordNotesForRef("Génesis 1:1")[0]?.id, note.id);
  assert.equal(formatWordNoteRef(note), "Génesis 1:1");
  assert.equal(wordNoteVersionLabel("rv1909"), "RV1909");
  // Otra versión no comparte los offsets de RV1909.
  assert.equal(loadWordNotesFor("bes", "bes-01-1-1").length, 0);

  const ranges = wordNoteRanges(forVerse, TEXT.length);
  assert.deepEqual(ranges, [{ id: note.id, start: RANGE.start, end: RANGE.end }]);
  const slices = sliceVerseText(TEXT, [{ start: 0, end: 18, color: "yellow" }], ranges);
  assert.equal(slices.map((s) => s.text).join(""), TEXT);
  const underlined = slices.filter((s) => s.wordNoteIds.includes(note.id));
  assert.equal(underlined.map((s) => s.text).join(""), "el principio");
  assert.ok(underlined.every((s) => s.color === "yellow"), "conserva el color del resaltado solapado");
  assert.ok(slices[0].color === "yellow" && slices[0].wordNoteIds.length === 0);

  // Persistencia en el respaldo del almacén (IndexedDB en navegador, localStorage en Node).
  const fallback = JSON.parse(storage.getItem("bbs-vault-fallback") || "{}");
  assert.equal(fallback.word_notes?.[note.id]?.body, "Nota de prueba");
});

test("notas de palabra: recargar persiste la nota", async () => {
  const before = listWordNotes();
  assert.equal(before.length, 1);
  await reloadWordNotes();
  const after = loadWordNotesFor("rv1909", SEGMENT);
  assert.equal(after.length, 1);
  assert.equal(after[0].body, "Nota de prueba");
  assert.equal(after[0].id, before[0].id);
});

test("notas de palabra: abrir tarjeta desde rango (existente o nueva) y autosave sin duplicar", async () => {
  const existing = findWordNoteForRange("rv1909", SEGMENT, RANGE.start, RANGE.end);
  assert.ok(existing);
  assert.equal(existing.id, listWordNotes()[0].id);
  // Un rango que solapa abre la misma nota.
  assert.equal(findWordNoteForRange("rv1909", SEGMENT, 5, 10)?.id, existing.id);
  assert.equal(findWordNoteForRange("rv1909", SEGMENT, 20, 24), undefined);

  // Rango nuevo: borrador de tarjeta vacía con ubicación derivada del segmento.
  const draft = buildWordNoteDraft("10001001002", 0, 4, "Y la", "rv1909");
  assert.equal(draft.segmentId, "10001001002");
  assert.equal(draft.bookFile, "01");
  assert.equal(draft.chapter, 1);
  assert.equal(draft.verse, 2);
  assert.equal(draft.ref, "Génesis 1:2");
  assert.equal(draft.start, 0);
  assert.equal(draft.end, 4);
  assert.equal(draft.text, "Y la");

  const locRv = parseSegmentLocation("10001001001", "rv1909");
  assert.deepEqual(locRv, { versionId: "rv1909", bookFile: "01", chapter: 1, verse: 1, ref: "Génesis 1:1" });
  const locBes = parseSegmentLocation("bes-01-1-1", "bes");
  assert.equal(locBes.bookFile, "01");
  assert.equal(locBes.ref, "Génesis 1:1");
  const locJuan = parseSegmentLocation("rv1865-43-3-16", "");
  assert.equal(locJuan.versionId, "rv1865");
  assert.equal(locJuan.ref, "Juan 3:16");

  // Guardar otra vez el mismo rango sin id reutiliza la nota (no duplica).
  const updated = await saveWordNote({
    versionId: "rv1909",
    segmentId: SEGMENT,
    ...RANGE,
    text: "el principio",
    body: "Nota editada #estudio",
  });
  assert.equal(updated?.id, existing.id);
  assert.equal(updated?.body, "Nota editada #estudio");
  assert.equal(updated?.createdAt, existing.createdAt);
  assert.equal(loadWordNotesFor("rv1909", SEGMENT).length, 1);
});

test("notas de palabra: búsqueda global, exportación y apertura en Notas", async () => {
  const byWord = searchWordNotes("principio");
  assert.equal(byWord.total, 1);
  assert.equal(byWord.results[0].body, "Nota editada #estudio");
  assert.equal(searchWordNotes("editada").total, 1);
  assert.equal(searchWordNotes("ref:Gn 1:1").total, 1);
  assert.equal(searchWordNotes("ref:Gn 1:2").total, 0);
  assert.equal(searchWordNotes("version:RV1909").total, 1);
  assert.equal(searchWordNotes("version:BES").total, 0);
  assert.equal(searchWordNotes("tag:#estudio").total, 1);
  assert.equal(searchWordNotes("tag:#otro").total, 0);
  assert.equal(searchWordNotes("principio", { versionId: "RV1909" }).total, 1);
  assert.equal(searchWordNotes("principio", { versionId: "BES" }).total, 0);

  // "Ver en Notas" resuelve el id devuelto por la búsqueda al editor de la nota.
  const id = byWord.results[0].id;
  const note = getWordNote(id);
  assert.ok(note);
  const md = wordNoteExportMarkdown(note);
  assert.match(md, /^---\ntitle: "Palabra: «el principio»"/);
  assert.match(md, /ref: "Génesis 1:1"/);
  assert.match(md, /tags: \[estudio\]/);
  assert.match(md, /> el principio — Génesis 1:1 \(RV1909\)/);
  assert.match(md, /Nota editada #estudio/);
  assert.equal(wordNoteTitle(note), "Palabra: «el principio»");

  // Backlinks: por referencia del versículo y por wikilink [[título]] en el cuerpo.
  assert.equal(wordNotesBacklinkingNote({ id: "n1", title: "Estudio", bodyMd: "", ref: "Gn 1:1" }).length, 1);
  const linked = await saveWordNote({
    versionId: "rv1909",
    segmentId: "10001001002",
    start: 0,
    end: 4,
    text: "Y la",
    body: "Ver [[Estudio]]",
  });
  assert.ok(linked);
  assert.ok(wordNotesBacklinkingNote({ id: "n1", title: "Estudio", bodyMd: "" }).some((n) => n.id === linked.id));
  assert.equal(wordNotesBacklinkingNote({ id: "n1", title: "Otra", bodyMd: "" }).some((n) => n.id === linked.id), false);
  await deleteWordNote(linked.id);
});

test("notas de palabra: eliminar quita la nota y el subrayado", async () => {
  const id = listWordNotes()[0].id;
  await deleteWordNote(id);
  assert.equal(getWordNote(id), undefined);
  assert.equal(loadWordNotesFor("rv1909", SEGMENT).length, 0);
  assert.equal(findWordNoteForRange("rv1909", SEGMENT, RANGE.start, RANGE.end), undefined);
  assert.equal(listWordNotes().length, 0);
  const slices = sliceVerseText(TEXT, [], wordNoteRanges([], TEXT.length));
  assert.ok(slices.every((s) => s.wordNoteIds.length === 0));
  const fallback = JSON.parse(storage.getItem("bbs-vault-fallback") || "{}");
  assert.equal(fallback.word_notes?.[id], undefined);
  await reloadWordNotes();
  assert.equal(loadWordNotesFor("rv1909", SEGMENT).length, 0);
});

test("notas de palabra: normalización descarta vacías, rangos inválidos y solapes", () => {
  assert.equal(normalizeWordNote({ id: "x", versionId: "rv1909", start: 0, end: 2, body: "  " }), null);
  assert.equal(normalizeWordNote({ id: "x", versionId: "rv1909", start: 5, end: 5, body: "texto" }), null);
  assert.equal(normalizeWordNote({ id: "x", versionId: "rv1909", start: 0, end: 2, body: "texto", scope: "verse" }), null);
  const ok = normalizeWordNote({
    id: "wn1",
    versionId: "rv1909",
    bookFile: "01",
    chapter: 1,
    verse: 1,
    start: 0,
    end: 3,
    text: "En ",
    body: "cuerpo",
  });
  assert.equal(ok?.scope, "word");
  assert.equal(ok?.createdAt, ok?.updatedAt);
  assert.equal(findWordNoteInRange([ok], 2, 5)?.id, "wn1");
  assert.equal(findWordNoteInRange([ok], 4, 6), undefined);
  assert.deepEqual(
    normalizeWordRanges(
      [
        { id: "a", start: 0, end: 4 },
        { id: "b", start: 2, end: 6 },
        { id: "c", start: 5, end: 99 },
        { id: "d", start: 7, end: 7 },
      ],
      10
    ),
    [
      { id: "a", start: 0, end: 4 },
      { id: "c", start: 5, end: 10 },
    ]
  );
  assert.deepEqual(sliceVerseText("", [], []), []);
});
