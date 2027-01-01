// Pruebas unitarias de marcas de capítulo (leído / favorito): almacén, normalización, toggle y persistencia.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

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

const { DB_VERSION, STORE_CHAPTER_MARKS } = await import("../src/core/cache/idb.ts");
const {
  chapterMarkKey,
  ensureChapterMarksLoaded,
  getChapterMark,
  isChapterFavorite,
  isChapterMarksLoaded,
  isChapterRead,
  listFavoriteChapters,
  listReadChapters,
  markChapterRead,
  normalizeChapterMark,
  onChapterMarksChanged,
  reloadChapterMarks,
  toggleChapterFavorite,
} = await import("../src/core/chapterMarksStore.ts");

const root = path.resolve(import.meta.dirname, "..");
const idbSource = readFileSync(path.join(root, "src/core/cache/idb.ts"), "utf8");

test("almacen chapter_marks en bbs-cache v6, fuera de kv y con respaldo", () => {
  assert.equal(DB_VERSION, 6);
  assert.equal(STORE_CHAPTER_MARKS, "chapter_marks");
  assert.match(idbSource, /export const DB_VERSION = 6;/);
  assert.match(idbSource, /export const STORE_CHAPTER_MARKS = "chapter_marks";/);
  assert.match(idbSource, /STORE_CHAPTER_MARKS,[\s\S]*?\] as const;/);
  assert.match(idbSource, /if \(!db\.objectStoreNames\.contains\(STORE_CHAPTER_MARKS\)\)\s*\{\s*db\.createObjectStore\(STORE_CHAPTER_MARKS, \{ keyPath: "key" \}\);/);
  assert.match(idbSource, /if \(store === STORE_CHAPTER_MARKS\) return String\(value\?\.key \?\? ""\);/);
});

test("normalizacion de marcas de capitulo", () => {
  assert.equal(normalizeChapterMark(null), null);
  assert.equal(normalizeChapterMark("x"), null);
  assert.equal(normalizeChapterMark([]), null);
  assert.equal(normalizeChapterMark({ versionId: "", bookFile: "01", chapter: 1, readAt: 10 }), null);
  assert.equal(normalizeChapterMark({ versionId: "rv1909", bookFile: " ", chapter: 1, readAt: 10 }), null);
  assert.equal(normalizeChapterMark({ versionId: "rv1909", bookFile: "01", chapter: 0, readAt: 10 }), null);
  assert.equal(normalizeChapterMark({ versionId: "rv1909", bookFile: "01", chapter: -2, readAt: 10 }), null);
  assert.equal(normalizeChapterMark({ versionId: "rv1909", bookFile: "01", chapter: 1, readAt: null, favoritedAt: null }), null);
  assert.equal(normalizeChapterMark({ versionId: "rv1909", bookFile: "01", chapter: 1, readAt: "x", favoritedAt: null }), null);

  const mark = normalizeChapterMark({
    versionId: " rv1909 ",
    bookFile: " 01 ",
    bookName: " Génesis ",
    chapter: "2.9",
    readAt: "1700000000000",
    favoritedAt: null,
    updatedAt: 1700000000001,
  });
  assert.deepEqual(mark, {
    key: "rv1909|01|2",
    versionId: "rv1909",
    bookFile: "01",
    bookName: "Génesis",
    chapter: 2,
    readAt: 1700000000000,
    favoritedAt: null,
    updatedAt: 1700000000001,
  });

  // Clave explícita como respaldo si faltan campos; sin nombre si viene vacío.
  const fromKey = normalizeChapterMark({ key: "bes|43|3", favoritedAt: 500 });
  assert.equal(fromKey?.key, "bes|43|3");
  assert.equal(fromKey?.versionId, "bes");
  assert.equal(fromKey?.bookFile, "43");
  assert.equal(fromKey?.chapter, 3);
  assert.equal(fromKey?.readAt, null);
  assert.equal(fromKey?.favoritedAt, 500);
  assert.equal("bookName" in (fromKey || {}), false);
  assert.ok((fromKey?.updatedAt ?? 0) > 0);

  assert.equal(chapterMarkKey("rv1909", "01", 1), "rv1909|01|1");
});

test("marcar leido, favorito, toggle y claves independientes por version", async () => {
  await ensureChapterMarksLoaded();
  assert.equal(isChapterMarksLoaded(), true);
  assert.equal(isChapterRead("rv1909", "01", 1), false);
  assert.equal(isChapterFavorite("rv1909", "01", 1), false);
  assert.equal(getChapterMark("rv1909", "01", 1), undefined);

  const read = await markChapterRead("rv1909", "01", 1, true, "Génesis");
  assert.ok(read);
  assert.equal(read.key, "rv1909|01|1");
  assert.equal(read.versionId, "rv1909");
  assert.equal(read.bookFile, "01");
  assert.equal(read.bookName, "Génesis");
  assert.equal(read.chapter, 1);
  assert.ok(read.readAt > 0);
  assert.equal(read.favoritedAt, null);
  assert.ok(read.updatedAt >= read.readAt);
  assert.equal(isChapterRead("rv1909", "01", 1), true);
  assert.equal(isChapterFavorite("rv1909", "01", 1), false);

  // Otra version no comparte la marca del mismo libro/capítulo.
  assert.equal(isChapterRead("bes", "01", 1), false);
  assert.equal(getChapterMark("bes", "01", 1), undefined);
  const favBes = await toggleChapterFavorite("bes", "01", 1, "Génesis");
  assert.equal(favBes?.key, "bes|01|1");
  assert.ok((favBes?.favoritedAt ?? 0) > 0);
  assert.equal(favBes?.readAt, null);
  assert.equal(isChapterFavorite("bes", "01", 1), true);
  assert.equal(isChapterRead("bes", "01", 1), false);

  // Favorito en la misma version conserva leido.
  const favRv = await toggleChapterFavorite("rv1909", "01", 1);
  assert.equal(favRv?.readAt, read.readAt);
  assert.ok((favRv?.favoritedAt ?? 0) > 0);
  assert.equal(favRv?.bookName, "Génesis");
  assert.equal(isChapterFavorite("rv1909", "01", 1), true);

  // Desmarcar leido conserva favorito.
  const unread = await markChapterRead("rv1909", "01", 1, false);
  assert.ok(unread);
  assert.equal(unread.readAt, null);
  assert.equal(unread.favoritedAt, favRv?.favoritedAt);
  assert.equal(isChapterRead("rv1909", "01", 1), false);
  assert.equal(isChapterFavorite("rv1909", "01", 1), true);

  // Desmarcar favorito sin leido elimina el registro.
  const cleared = await toggleChapterFavorite("rv1909", "01", 1);
  assert.equal(cleared, null);
  assert.equal(getChapterMark("rv1909", "01", 1), undefined);
  assert.equal(isChapterFavorite("rv1909", "01", 1), false);

  // Listados de leidos y favoritos.
  await markChapterRead("rv1909", "02", 1, true, "Éxodo");
  await toggleChapterFavorite("rv1909", "02", 1, "Éxodo");
  const readList = listReadChapters();
  assert.ok(readList.some((m) => m.key === "rv1909|02|1"));
  assert.ok(!readList.some((m) => m.key === "rv1909|01|1"));
  const favList = listFavoriteChapters();
  assert.ok(favList.some((m) => m.key === "rv1909|02|1"));
  assert.ok(favList.some((m) => m.key === "bes|01|1"));
});

test("evento de cambio al mutar y no al desuscribir", async () => {
  const changes = [];
  const off = onChapterMarksChanged((change) => changes.push(change));
  await markChapterRead("rv1909", "04", 1, true, "Números");
  assert.equal(changes.length, 1);
  assert.deepEqual(changes[0], {
    key: "rv1909|04|1",
    versionId: "rv1909",
    bookFile: "04",
    chapter: 1,
  });
  // Marcar leido otra vez no duplica el aviso.
  await markChapterRead("rv1909", "04", 1, true, "Números");
  assert.equal(changes.length, 1);
  await toggleChapterFavorite("rv1909", "04", 1, "Números");
  assert.equal(changes.length, 2);
  off();
  await markChapterRead("rv1909", "04", 1, false);
  assert.equal(changes.length, 2);
  await toggleChapterFavorite("rv1909", "04", 1);
  assert.equal(getChapterMark("rv1909", "04", 1), undefined);
});

test("persistencia en el respaldo del almacen y tras recarga simulada", async () => {
  const mark = await markChapterRead("rv1909", "03", 1, true, "Levítico");
  await toggleChapterFavorite("rv1909", "03", 1, "Levítico");
  assert.ok(mark);
  const fallback = JSON.parse(storage.getItem("bbs-vault-fallback") || "{}");
  assert.ok(fallback.chapter_marks, "usa el almacen chapter_marks");
  assert.equal(fallback.chapter_marks["rv1909|03|1"]?.readAt > 0, true);
  assert.equal(fallback.chapter_marks["rv1909|03|1"]?.favoritedAt > 0, true);
  assert.equal(fallback.chapter_marks["rv1909|03|1"]?.bookName, "Levítico");
  assert.equal(fallback.kv, undefined, "no usa el almacen kv");

  await reloadChapterMarks();
  assert.equal(isChapterRead("rv1909", "03", 1), true);
  assert.equal(isChapterFavorite("rv1909", "03", 1), true);
  const reloaded = getChapterMark("rv1909", "03", 1);
  assert.equal(reloaded?.bookName, "Levítico");
  assert.ok((reloaded?.readAt ?? 0) > 0);
  assert.ok((reloaded?.favoritedAt ?? 0) > 0);
  // Las marcas de otros capitulos/versiones siguen ahi.
  assert.equal(isChapterRead("rv1909", "02", 1), true);
  assert.equal(isChapterFavorite("bes", "01", 1), true);
});

test("marcar capitulo leido completa una lectura pendiente de hoy del plan activo solo si existe la accion", async () => {
  const plansSource = readFileSync(path.join(root, "src/core/readingPlanStore.ts"), "utf8");
  assert.match(plansSource, /export function listTodayItems/);
  assert.match(plansSource, /export async function togglePlanItem/);
  const readingSource = readFileSync(path.join(root, "src/features/reading/index.ts"), "utf8");
  assert.match(readingSource, /hasAction\("plans:open"\)/);
  assert.match(readingSource, /listTodayItems\(\)\.filter/);
  assert.match(readingSource, /togglePlanItem\(item\.id, true\)/);
  assert.match(readingSource, /emit\("chaptermarks:changed", change\)/);
});
