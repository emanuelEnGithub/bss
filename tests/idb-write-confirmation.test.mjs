// Confirmación real de escrituras en IndexedDB: fallo de transacción, diario y reintento.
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
globalThis.window = globalThis;

/* ---------- Fake IndexedDB con inyección de fallos ---------- */

const fake = {
  stores: new Map(),
  mode: "ok", // ok | abort | error | throw
  failStores: new Set(),
  openCount: 0,
  lastDb: null,
};

function keyOf(value, explicitKey) {
  if (explicitKey !== undefined) return String(explicitKey);
  return String(value?.id ?? value?.key ?? value?.tag ?? value?.date ?? "");
}

function bucket(name) {
  if (!fake.stores.has(name)) fake.stores.set(name, new Map());
  return fake.stores.get(name);
}

function makeFakeDb() {
  const db = {
    objectStoreNames: { contains: () => true },
    onclose: null,
    onversionchange: null,
    transaction(name, mode) {
      if (fake.mode === "throw") throw new DOMException("conexión cerrada", "InvalidStateError");
      const tx = { oncomplete: null, onerror: null, onabort: null };
      let settled = false;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        if (ok) tx.oncomplete?.();
        else {
          tx.onerror?.();
          tx.onabort?.();
        }
      };
      const write = (apply) => {
        const ok = fake.mode === "ok" && !fake.failStores.has(name);
        if (ok) apply();
        queueMicrotask(() => finish(ok));
        return {};
      };
      tx.objectStore = () => ({
        put(value, key) {
          return write(() => bucket(name).set(keyOf(value, key), value));
        },
        delete(key) {
          return write(() => bucket(name).delete(String(key)));
        },
        getAll() {
          const req = {};
          queueMicrotask(() => {
            req.result = [...bucket(name).values()];
            req.onsuccess?.();
          });
          return req;
        },
        get(key) {
          const req = {};
          queueMicrotask(() => {
            req.result = bucket(name).get(String(key));
            req.onsuccess?.();
          });
          return req;
        },
      });
      return tx;
    },
  };
  fake.lastDb = db;
  return db;
}

globalThis.indexedDB = {
  open() {
    fake.openCount += 1;
    const req = {};
    queueMicrotask(() => {
      req.result = makeFakeDb();
      req.onsuccess?.();
    });
    return req;
  },
};

const {
  STORE_HIGHLIGHTS,
  STORE_NOTES,
  idbDelete,
  idbSet,
  storeDelete,
  storePut,
} = await import("../src/core/cache/idb.ts");
const {
  deleteVaultNote,
  ensureVaultLoaded,
  flushVault,
  getVaultNote,
  hasVaultSaveError,
  onVaultSaveResult,
  retryVaultNoteSave,
  saveVaultNoteNow,
  scheduleVaultNoteSave,
} = await import("../src/core/vault/store.ts");
const {
  deleteWordNote,
  ensureWordNotesLoaded,
  getWordNote,
  listWordNotes,
  retryWordNoteSave,
  saveWordNote,
} = await import("../src/core/wordNoteStore.ts");
const {
  ensureHighlightsLoaded,
  hasFailedHighlightWrites,
  retryFailedHighlightWrites,
  saveHighlightRanges,
} = await import("../src/core/highlightStore.ts");

function reset() {
  fake.stores.clear();
  fake.mode = "ok";
  fake.failStores.clear();
  fake.openCount = 0;
  fake.lastDb = null;
  storage.clear();
}

test("idb: storePut/storeDelete/idbSet solo confirman con oncomplete", async () => {
  reset();
  assert.equal(await storePut(STORE_NOTES, { id: "n1", title: "uno" }), true);
  assert.equal(bucket(STORE_NOTES).get("n1")?.title, "uno");

  fake.mode = "abort";
  assert.equal(await storePut(STORE_NOTES, { id: "n2", title: "dos" }), false);
  assert.equal(bucket(STORE_NOTES).has("n2"), false);
  assert.equal(await storeDelete(STORE_NOTES, "n1"), false);
  assert.equal(bucket(STORE_NOTES).has("n1"), true, "el borrado abortado no elimina el dato");

  fake.mode = "error";
  assert.equal(await storePut(STORE_NOTES, { id: "n3" }), false);
  assert.equal(await storeDelete(STORE_NOTES, "n1"), false);

  fake.mode = "throw";
  assert.equal(await storePut(STORE_NOTES, { id: "n4" }), false);
  assert.equal(await storeDelete(STORE_NOTES, "n1"), false);

  fake.mode = "ok";
  assert.equal(await storeDelete(STORE_NOTES, "n1"), true);
  assert.equal(bucket(STORE_NOTES).has("n1"), false);

  assert.equal(await idbSet("clave", { a: 1 }), true);
  assert.equal(bucket("kv").has("clave"), true);
  fake.mode = "abort";
  assert.equal(await idbSet("clave2", { a: 2 }), false);
  assert.equal(await idbDelete("clave"), false);
  fake.mode = "ok";
  assert.equal(await idbDelete("clave"), true);
});

test("vault: un fallo conserva el diario y el reintento confirma y lo limpia", async () => {
  reset();
  await ensureVaultLoaded();
  const events = [];
  const off = onVaultSaveResult((r) => events.push(r));

  fake.mode = "abort";
  const note = scheduleVaultNoteSave({ id: "n-fallo", title: "Fallo", bodyMd: "texto", ref: "" });
  assert.equal(note.id, "n-fallo");
  assert.match(storage.getItem("bbs-vault-journal") || "", /n-fallo/);
  await flushVault();
  assert.equal(hasVaultSaveError("n-fallo"), true);
  assert.match(storage.getItem("bbs-vault-journal") || "", /n-fallo/, "el diario se conserva hasta confirmar");
  assert.equal(bucket(STORE_NOTES).has("n-fallo"), false);
  assert.deepEqual(events.at(-1), { id: "n-fallo", ok: false });

  fake.mode = "ok";
  assert.equal(await retryVaultNoteSave("n-fallo"), true);
  assert.equal(hasVaultSaveError("n-fallo"), false);
  assert.equal(storage.getItem("bbs-vault-journal"), null, "el diario se limpia tras confirmar");
  assert.equal(bucket(STORE_NOTES).get("n-fallo")?.bodyMd, "texto");
  assert.deepEqual(events.at(-1), { id: "n-fallo", ok: true });

  // Guardado inmediato con fallo: también conserva el diario hasta confirmar.
  fake.mode = "abort";
  await saveVaultNoteNow({ id: "n-now", title: "Ahora", bodyMd: "ya" });
  assert.equal(hasVaultSaveError("n-now"), true);
  assert.match(storage.getItem("bbs-vault-journal") || "", /n-now/);
  fake.mode = "ok";
  assert.equal(await retryVaultNoteSave("n-now"), true);
  assert.equal(bucket(STORE_NOTES).get("n-now")?.bodyMd, "ya");

  // Debounce: «Guardado» solo llega con la confirmación real.
  const saved = [];
  const off2 = onVaultSaveResult((r) => saved.push(r));
  scheduleVaultNoteSave({ id: "n-debounce", title: "Debounce", bodyMd: "tras 400ms", ref: "" });
  assert.equal(getVaultNote("n-debounce")?.bodyMd, "tras 400ms");
  assert.equal(hasVaultSaveError("n-debounce"), false);
  await new Promise((resolve) => setTimeout(resolve, 520));
  assert.equal(bucket(STORE_NOTES).get("n-debounce")?.bodyMd, "tras 400ms");
  assert.equal(storage.getItem("bbs-vault-journal"), null);
  assert.deepEqual(saved.at(-1), { id: "n-debounce", ok: true });
  off();
  off2();
});

test("wordNoteStore: el fallo lanza error, conserva diario y el reintento confirma", async () => {
  reset();
  await ensureWordNotesLoaded();
  fake.mode = "abort";
  await assert.rejects(
    () =>
      saveWordNote({
        versionId: "rv1909",
        segmentId: "10001001001",
        start: 0,
        end: 4,
        text: "En el",
        body: "Nota de palabra",
      }),
    /No se pudo guardar/
  );
  const note = listWordNotes().find((n) => n.body === "Nota de palabra");
  assert.ok(note, "la nota sigue en memoria");
  assert.match(storage.getItem("bbs-word-notes-journal") || "", new RegExp(note.id));
  assert.equal(bucket("word_notes").has(note.id), false);

  fake.mode = "ok";
  assert.equal(await retryWordNoteSave(note.id), true);
  assert.equal(storage.getItem("bbs-word-notes-journal"), null);
  assert.equal(bucket("word_notes").get(note.id)?.body, "Nota de palabra");

  fake.mode = "abort";
  assert.equal(await deleteWordNote(note.id), false);
  assert.equal(getWordNote(note.id)?.id, note.id, "un borrado fallido no oculta la nota");
  fake.mode = "ok";
  assert.equal(await deleteWordNote(note.id), true);
  assert.equal(getWordNote(note.id), undefined);
  assert.equal(bucket("word_notes").has(note.id), false);
});

test("highlightStore: registra el fallo y el reintento confirma la escritura", async () => {
  reset();
  await ensureHighlightsLoaded();
  fake.mode = "abort";
  saveHighlightRanges("rv1909", "seg-hl", [{ start: 0, end: 3, color: "yellow" }], { bookFile: "01", chapter: 1 });
  assert.equal(await retryFailedHighlightWrites(), false);
  assert.equal(hasFailedHighlightWrites(), true);
  assert.equal(bucket(STORE_HIGHLIGHTS).has("rv1909|seg-hl"), false);

  fake.mode = "ok";
  assert.equal(await retryFailedHighlightWrites(), true);
  assert.equal(hasFailedHighlightWrites(), false);
  assert.equal(bucket(STORE_HIGHLIGHTS).get("rv1909|seg-hl")?.segmentId, "seg-hl");
});

test("idb: reabre la conexión tras error de transacción o cierre del IDBDatabase", async () => {
  reset();
  assert.equal(await storePut(STORE_NOTES, { id: "n-conn", title: "conexión" }), true);
  const opens = fake.openCount;

  fake.mode = "throw";
  assert.equal(await storePut(STORE_NOTES, { id: "n-conn2" }), false);
  fake.mode = "ok";
  assert.equal(await storePut(STORE_NOTES, { id: "n-conn2" }), true);
  assert.equal(fake.openCount, opens + 1, "reabre tras InvalidStateError");
  assert.equal(bucket(STORE_NOTES).get("n-conn2")?.id, "n-conn2");

  assert.ok(fake.lastDb, "hay una conexión abierta");
  fake.lastDb.onclose?.();
  assert.equal(await storePut(STORE_NOTES, { id: "n-conn3" }), true);
  assert.equal(fake.openCount, opens + 2, "reabre tras onclose");
  assert.equal(bucket(STORE_NOTES).get("n-conn3")?.id, "n-conn3");
});

test("vault: un borrado parcialmente fallido restaura la nota y la conserva en el diario", async () => {
  reset();
  await ensureVaultLoaded();
  await saveVaultNoteNow({ id: "n-del", title: "Borrar", bodyMd: "contenido #estudio" });
  assert.equal(storage.getItem("bbs-vault-journal"), null);

  fake.failStores.add("note_tags");
  assert.equal(await deleteVaultNote("n-del"), false);
  assert.equal(getVaultNote("n-del")?.bodyMd, "contenido #estudio", "la nota vuelve a memoria");
  assert.equal(bucket(STORE_NOTES).has("n-del"), false, "la nota sí llegó a borrarse de IndexedDB");
  assert.match(
    storage.getItem("bbs-vault-journal") || "",
    /n-del/,
    "el diario conserva la nota para sobrevivir a una recarga"
  );

  fake.failStores.clear();
  assert.equal(await deleteVaultNote("n-del"), true);
  assert.equal(getVaultNote("n-del"), undefined);
  assert.equal(storage.getItem("bbs-vault-journal"), null);
});
