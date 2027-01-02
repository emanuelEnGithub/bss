// Pruebas unitarias de Notebooks: bloques, Markdown/HTML, store local y backup extendido.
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

const { KNOWN_BLOCK_TYPES } = await import("../src/core/notebooks/types.ts");
const {
  blockPlainText,
  blockToMarkdown,
  blocksToMarkdown,
  createBlock,
  duplicateBlock,
  htmlToMarkdown,
  htmlToPlainText,
  normalizeBlocks,
  normalizeNotebook,
  notebookDisplayTitle,
  notebookExcerpt,
  notebookSearchText,
  sanitizeRichHtml,
  setNotebookTitle,
  syncNotebookTitle,
} = await import("../src/core/notebooks/blocks.ts");
const {
  createFolder,
  createNotebook,
  deleteFolder,
  deleteNotebook,
  duplicateNotebook,
  ensureNotebooksLoaded,
  flushNotebooks,
  getFolder,
  getNotebook,
  listFolders,
  listNotebooks,
  moveNotebook,
  reloadNotebooks,
  renameFolder,
  saveNotebookNow,
  searchNotebooks,
  updateNotebookMeta,
} = await import("../src/core/notebooks/store.ts");
const {
  BACKUP_NOTEBOOK_STORES,
  BACKUP_STORES,
  backupTotalRecords,
  createBackup,
  parseBackupText,
  planRestore,
  previewBackup,
  previewNotebookBackup,
  serializeBackup,
  validateBackup,
} = await import("../src/core/backup.ts");
const { defaultPreferences } = await import("../src/core/preferences.ts");

function emptyLegacyStores() {
  const stores = {};
  for (const store of BACKUP_STORES) stores[store] = [];
  return stores;
}

test("bloques: registro extensible incluye comentario y ficha Strong", () => {
  assert.ok(KNOWN_BLOCK_TYPES.includes("commentary"));
  assert.ok(KNOWN_BLOCK_TYPES.includes("strongWord"));
  for (const type of KNOWN_BLOCK_TYPES) {
    const block = createBlock(type, { text: "x" });
    assert.equal(block.type, type);
    assert.ok(block.id);
  }
  const cm = createBlock("commentary", {
    bookFile: "45",
    bookName: "Romanos",
    chapter: 3,
    verse: 23,
    author: "Juan Calvino",
    work: "Comentarios sobre la Biblia",
    era: "reformation",
    eraName: "Reforma",
    key: "k1",
    html: "<p>La gracia de Dios.</p><script>alert(1)</script>",
  });
  assert.equal(cm.type, "commentary");
  assert.equal(cm.label, "Romanos 3:23");
  assert.equal(cm.html, "<p>La gracia de Dios.</p>");
  assert.match(blockPlainText(cm), /Romanos 3:23.*Juan Calvino.*gracia de Dios/);
  assert.match(blockToMarkdown(cm), /^> \*\*Romanos 3:23 · Reforma\*\*/);
  assert.match(blockToMarkdown(cm), /Juan Calvino/);

  const sw = createBlock("strongWord", {
    strongs: "G2316",
    lemma: "θεός",
    translit: "theos",
    gloss: "Dios",
    definition: "Ser supremo.",
    word: "θεοῦ",
    translitWord: "theou",
    bookFile: "45",
    bookName: "Romanos",
    chapter: 3,
    verse: 23,
  });
  assert.equal(sw.type, "strongWord");
  assert.equal(sw.refLabel, "Romanos 3:23");
  assert.match(blockPlainText(sw), /G2316 θεός theos Dios/);
  assert.match(blockToMarkdown(sw), /### G2316 θεός \(theos\)/);
  assert.match(blockToMarkdown(sw), /«θεοῦ» · Romanos 3:23/);
});

test("bloques: normalización defensiva conserva desconocidos y duplica con ids nuevos", () => {
  const normalized = normalizeBlocks([
    { type: "commentary", id: "c1", bookFile: "45", chapter: "3", verse: "23", html: "<h1>Hola</h1><img src=x onerror=alert(1)>" },
    { type: "strongWord", id: "s1", strongs: "G2316", lemma: "θεός", bookFile: "45", chapter: 3, verse: 23 },
    { type: "futureBlock", id: "f1", payload: { nested: true } },
    { type: "title", id: "t1", text: "Título" },
    { type: "title", id: "t1", text: "Duplicado" },
  ]);
  assert.equal(normalized.length, 5);
  assert.equal(normalized[0].type, "commentary");
  assert.equal(normalized[0].label, "Romanos 3:23");
  assert.ok(!normalized[0].html.includes("<img"));
  assert.equal(normalized[1].refLabel, "Romanos 3:23");
  assert.deepEqual(normalized[2].payload, { nested: true });
  assert.notEqual(normalized[3].id, normalized[4].id, "ids duplicados se regeneran");

  const checklist = createBlock("checklist", { items: [{ id: "a", text: "Uno", checked: false }] });
  const copy = duplicateBlock(checklist);
  assert.notEqual(copy.id, checklist.id);
  assert.notEqual(copy.items[0].id, checklist.items[0].id);
  assert.equal(copy.items[0].text, "Uno");

  const doc = normalizeNotebook({
    id: "nb_1",
    title: "",
    blocks: [{ type: "title", id: "t", text: "Romanos" }, { type: "richText", id: "r", html: "<p>Fe</p>" }],
  });
  assert.equal(doc.title, "Romanos");
  assert.equal(notebookDisplayTitle(doc), "Romanos");
  assert.match(notebookExcerpt(doc), /Fe/);
  assert.match(notebookSearchText(doc), /Romanos Fe/);
  setNotebookTitle(doc, "Gálatas");
  assert.equal(doc.blocks[0].text, "Gálatas");
  doc.blocks[0].text = "Efesios";
  syncNotebookTitle(doc);
  assert.equal(doc.title, "Efesios");
});

test("texto enriquecido: HTML seguro con títulos, listas y Markdown coherente", () => {
  const clean = sanitizeRichHtml(
    '<h1>Título</h1><h2>Sub</h2><p><strong>negrita</strong> y <em>cursiva</em></p><ul><li>Uno</li></ul><script>x</script><a href="javascript:alert(1)">mal</a>'
  );
  assert.match(clean, /<h1>Título<\/h1>/);
  assert.match(clean, /<h2>Sub<\/h2>/);
  assert.match(clean, /<strong>negrita<\/strong>/);
  assert.match(clean, /<em>cursiva<\/em>/);
  assert.match(clean, /<ul><li>Uno<\/li><\/ul>/);
  assert.ok(!clean.includes("<script"));
  assert.ok(!clean.includes("javascript:"));

  const md = htmlToMarkdown("<h1>Título</h1><h2>Sub</h2><p><strong>negrita</strong> y <em>cursiva</em></p><ul><li>Uno</li></ul>");
  assert.match(md, /# Título/);
  assert.match(md, /## Sub/);
  assert.match(md, /\*\*negrita\*\*/);
  assert.match(md, /\*cursiva\*/);
  assert.match(md, /- Uno/);
  assert.match(htmlToPlainText("<h1>Título</h1><p>Texto</p>"), /Título\nTexto/);
});

test("store: CRUD, búsqueda, duplicado, carpetas y persistencia local", async () => {
  storage.clear();
  await ensureNotebooksLoaded();
  const folder = createFolder("Sermones");
  assert.ok(getFolder(folder.id));
  const doc = createNotebook({ title: "Estudio de Romanos", folderId: folder.id });
  assert.equal(getNotebook(doc.id).folderId, folder.id);
  const editable = getNotebook(doc.id);
  editable.blocks[1].html = "<h1>Título Markdown</h1><p>La gracia de Dios</p>";
  editable.blocks.push(createBlock("commentary", { bookFile: "45", bookName: "Romanos", chapter: 3, verse: 23, author: "Juan Calvino", html: "<p>Comentario</p>" }));
  editable.blocks.push(createBlock("strongWord", { strongs: "G2316", lemma: "θεός", gloss: "Dios", bookFile: "45", bookName: "Romanos", chapter: 3, verse: 23 }));
  await saveNotebookNow(editable);
  updateNotebookMeta(doc.id, { description: "Estudio de la gracia" });
  await flushNotebooks();

  assert.equal(listNotebooks().length, 1);
  assert.equal(listFolders().length, 1);
  assert.equal(searchNotebooks("gracia").length, 1);
  assert.equal(searchNotebooks("inexistente").length, 0);

  const copy = duplicateNotebook(doc.id);
  assert.notEqual(copy.id, doc.id);
  assert.match(notebookDisplayTitle(copy), /\(copia\)$/);
  assert.equal(copy.blocks.find((b) => b.type === "commentary").author, "Juan Calvino");
  assert.equal(copy.blocks.find((b) => b.type === "strongWord").strongs, "G2316");
  assert.equal(listNotebooks().length, 2);

  moveNotebook(copy.id, null);
  assert.equal(getNotebook(copy.id).folderId, null);
  renameFolder(folder.id, "Sermones y estudios");
  assert.equal(getFolder(folder.id).name, "Sermones y estudios");

  await flushNotebooks();
  await reloadNotebooks();
  assert.equal(listNotebooks().length, 2);
  assert.equal(getFolder(folder.id).name, "Sermones y estudios");
  const reloaded = getNotebook(doc.id);
  assert.ok(reloaded.blocks.some((b) => b.type === "commentary"));
  assert.ok(reloaded.blocks.some((b) => b.type === "strongWord"));

  const res = await deleteFolder(folder.id);
  assert.equal(res.deleted, true);
  assert.equal(res.movedNotebooks, 1);
  assert.equal(getNotebook(doc.id).folderId, null, "el cuaderno pasa a la raíz al borrar la carpeta");
  assert.equal(getFolder(folder.id), undefined);
  await deleteNotebook(copy.id);
  assert.equal(listNotebooks().length, 1);
  await deleteNotebook(doc.id);
  assert.equal(listNotebooks().length, 0);
});

test("backup: secciones opcionales de cuadernos y carpetas compatibles con copias antiguas", () => {
  assert.equal(BACKUP_STORES.length, 10, "los almacenes legacy no cambian");
  assert.deepEqual([...BACKUP_NOTEBOOK_STORES], ["notebooks", "notebook_folders"]);
  const legacyStores = emptyLegacyStores();
  const prefs = { ...defaultPreferences(), "appearance.theme": "light" };
  const oldBackup = createBackup({ ...legacyStores, preferences: prefs }, "2026-12-30T12:00:00.000Z");
  assert.equal(backupTotalRecords(oldBackup), 0);
  assert.equal(previewBackup(oldBackup, legacyStores).length, 10);
  const parsedOld = parseBackupText(serializeBackup({ ...legacyStores, preferences: prefs }, "2026-12-30T12:00:00.000Z"));
  assert.equal(parsedOld.ok, true);
  assert.deepEqual(parsedOld.backup.data.notebooks, []);
  assert.deepEqual(parsedOld.backup.data.notebook_folders, []);

  const notebook = {
    id: "nb_1",
    schemaVersion: 1,
    title: "Romanos",
    blocks: [
      { id: "b1", type: "richText", html: "<h1>Título</h1>" },
      { id: "b2", type: "commentary", bookFile: "45", chapter: 3, verse: 23, author: "Juan Calvino", html: "<p>Comentario</p>" },
      { id: "b3", type: "strongWord", strongs: "G2316", lemma: "θεός", definition: "Dios" },
    ],
    createdAt: "2026-12-30T10:00:00.000Z",
    updatedAt: "2026-12-30T10:00:00.000Z",
  };
  const folder = { id: "fold_1", name: "Sermones", createdAt: "2026-12-30T10:00:00.000Z", updatedAt: "2026-12-30T10:00:00.000Z" };
  const fullData = { ...legacyStores, notebooks: [notebook], notebook_folders: [folder], preferences: prefs };
  const full = createBackup(fullData, "2026-12-30T12:00:00.000Z");
  assert.equal(full.data.notebooks.length, 1);
  assert.equal(full.data.notebook_folders.length, 1);
  assert.equal(backupTotalRecords(full), 2);
  assert.equal(previewNotebookBackup(full, { notebooks: [], notebook_folders: [] })[0].backupCount, 1);

  const parsed = validateBackup(JSON.parse(serializeBackup(fullData, "2026-12-30T12:00:00.000Z")));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.backup.data.notebooks[0].blocks.length, 3);

  const bad = validateBackup({ ...full, data: { ...full.data, notebooks: "no-lista" } });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /notebooks|Cuadernos/);
  const badKey = validateBackup({ ...full, data: { ...full.data, notebook_folders: [{ name: "sin id" }] } });
  assert.equal(badKey.ok, false);

  const planMerge = planRestore(full, { ...emptyLegacyStores(), notebooks: [], notebook_folders: [] }, prefs, "merge");
  assert.equal(planMerge.notebooks.put.length, 1);
  assert.equal(planMerge.notebook_folders.put.length, 1);
  assert.equal(planMerge.summary.added, 2);

  const planReplace = planRestore(full, { ...emptyLegacyStores(), notebooks: [notebook], notebook_folders: [folder] }, prefs, "replace");
  assert.equal(planReplace.notebooks.put.length, 1);
  assert.equal(planReplace.notebooks.remove.length, 0);
  assert.equal(planReplace.notebook_folders.put.length, 1);
  assert.equal(planReplace.summary.updated, 2);

  const extraNotebook = { ...notebook, id: "nb_old", updatedAt: "2026-12-29T10:00:00.000Z" };
  const planReplaceExtra = planRestore(
    full,
    { ...emptyLegacyStores(), notebooks: [notebook, extraNotebook], notebook_folders: [folder] },
    prefs,
    "replace"
  );
  assert.deepEqual(planReplaceExtra.notebooks.remove, ["nb_old"]);
  assert.equal(planReplaceExtra.summary.removed, 1);
});
