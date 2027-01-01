import test from "node:test";
import assert from "node:assert/strict";
import {
  BACKUP_FORMAT,
  BACKUP_STORES,
  BACKUP_STORE_KEYS,
  BACKUP_STORE_LABELS,
  BACKUP_VERSION,
  createBackup,
  parseBackupText,
  planRestore,
  previewBackup,
  serializeBackup,
  validateBackup,
} from "../src/core/backup.ts";
import { defaultPreferences } from "../src/core/preferences.ts";
import { storeApplyBatch, storeGetAll } from "../src/core/cache/idb.ts";

function emptyStores() {
  const stores = {};
  for (const store of BACKUP_STORES) stores[store] = [];
  return stores;
}

function sampleStores() {
  return {
    notes: [{ id: "n1", title: "Fe", bodyMd: "Texto", tags: ["fe"], updatedAt: "2026-01-01T10:00:00.000Z" }],
    note_links: [{ id: "n1|ref|Gen 1:1", sourceId: "n1", targetType: "ref", targetKey: "Gen 1:1" }],
    note_tags: [{ tag: "fe", count: 1 }],
    highlights: [{ key: "RV1909|01_1_1", versionId: "RV1909", segmentId: "01_1_1", ranges: [{ id: "r1", start: 0, end: 4, color: "yellow" }], updatedAt: 1000 }],
    word_notes: [{ id: "w1", text: "principio", body: "Nota", updatedAt: "2026-01-01T10:00:00.000Z" }],
    reading_plans: [{ id: "p1", name: "Plan", status: "active", updatedAt: "2026-01-01T10:00:00.000Z" }],
    reading_plan_items: [{ id: "i1", planId: "p1", date: "2026-01-01", status: "pending", updatedAt: "2026-01-01T10:00:00.000Z" }],
    reading_sessions: [{ id: "s1", startedAt: 1000, updatedAt: 2000, open: false }],
    reading_daily_stats: [{ date: "2026-01-01", readingMs: 60000, updatedAt: 2000 }],
    chapter_marks: [{ key: "RV1909|01|1", versionId: "RV1909", bookFile: "01", chapter: 1, updatedAt: 3000 }],
  };
}

test("copia: formato versionado, almacenes esperados y serialización JSON", () => {
  assert.equal(BACKUP_FORMAT, "bss-backup");
  assert.equal(BACKUP_VERSION, 1);
  assert.equal(BACKUP_STORES.length, 10);
  for (const store of BACKUP_STORES) {
    assert.ok(BACKUP_STORE_KEYS[store], `falta clave de ${store}`);
    assert.ok(BACKUP_STORE_LABELS[store], `falta etiqueta de ${store}`);
  }
  const stores = sampleStores();
  const prefs = { ...defaultPreferences(), "appearance.theme": "light" };
  const exportedAt = "2026-12-30T12:00:00.000Z";
  const backup = createBackup({ ...stores, preferences: prefs }, exportedAt);
  assert.equal(backup.format, "bss-backup");
  assert.equal(backup.version, 1);
  assert.equal(backup.exportedAt, exportedAt);
  assert.deepEqual(backup.data.preferences, prefs);
  assert.equal(backup.data.notes.length, 1);
  assert.equal(backup.data.chapter_marks.length, 1);

  const json = serializeBackup({ ...stores, preferences: prefs }, exportedAt);
  const parsed = JSON.parse(json);
  assert.equal(parsed.format, "bss-backup");
  assert.equal(parsed.version, 1);
  assert.equal(parsed.exportedAt, exportedAt);
  assert.ok(parsed.data.preferences);
  for (const store of BACKUP_STORES) assert.ok(Array.isArray(parsed.data[store]), `${store} debe ser lista`);

  const result = parseBackupText(json);
  assert.equal(result.ok, true);
  assert.deepEqual(result.backup, backup);
});

test("copia: validación rechaza JSON roto, formato, versión y forma inválidos", () => {
  const base = createBackup({ ...sampleStores(), preferences: defaultPreferences() }, "2026-12-30T12:00:00.000Z");

  assert.equal(parseBackupText("{no es json").ok, false);
  assert.match(parseBackupText("{no es json").error, /JSON/);

  const wrongFormat = validateBackup({ ...base, format: "otra-cosa" });
  assert.equal(wrongFormat.ok, false);
  assert.match(wrongFormat.error, /bss-backup/);

  const wrongVersion = validateBackup({ ...base, version: 2 });
  assert.equal(wrongVersion.ok, false);
  assert.match(wrongVersion.error, /Versión/);

  const noData = validateBackup({ ...base, data: null });
  assert.equal(noData.ok, false);
  assert.match(noData.error, /datos/);

  const missingStore = { ...base, data: { ...base.data } };
  delete missingStore.data.highlights;
  const missingResult = validateBackup(missingStore);
  assert.equal(missingResult.ok, false);
  assert.match(missingResult.error, /highlights|Resaltados/);

  const badStore = { ...base, data: { ...base.data, notes: "no-lista" } };
  const badStoreResult = validateBackup(badStore);
  assert.equal(badStoreResult.ok, false);
  assert.match(badStoreResult.error, /lista/);

  const badRecord = { ...base, data: { ...base.data, chapter_marks: [{ versionId: "RV1909" }] } };
  const badRecordResult = validateBackup(badRecord);
  assert.equal(badRecordResult.ok, false);
  assert.match(badRecordResult.error, /key/);

  const badPrefs = { ...base, data: { ...base.data, preferences: "nada" } };
  assert.equal(validateBackup(badPrefs).ok, false);
});

test("copia: preferencias inválidas se normalizan a valores por defecto y claves duplicadas se deduplican", () => {
  const base = createBackup({ ...sampleStores(), preferences: defaultPreferences() }, "2026-12-30T12:00:00.000Z");
  const data = {
    ...base.data,
    notes: [
      { id: "n1", title: "Vieja", updatedAt: "2026-01-01T10:00:00.000Z" },
      { id: "n1", title: "Nueva", updatedAt: "2026-01-02T10:00:00.000Z" },
    ],
    preferences: { ...base.data.preferences, "appearance.theme": "neon", "accessibility.scale": 999, "stats.defaultPeriod": "30d" },
  };
  const result = validateBackup({ ...base, data });
  assert.equal(result.ok, true);
  assert.equal(result.backup.data.notes.length, 1);
  assert.equal(result.backup.data.notes[0].title, "Nueva");
  assert.equal(result.backup.data.preferences["appearance.theme"], "light");
  assert.equal(result.backup.data.preferences["accessibility.scale"], 100);
  assert.equal(result.backup.data.preferences["stats.defaultPeriod"], "30d");
});

test("copia: vista previa con recuentos por almacén", () => {
  const backup = createBackup({ ...sampleStores(), preferences: defaultPreferences() });
  const current = emptyStores();
  current.notes = [{ id: "n1" }, { id: "n2" }];
  const rows = previewBackup(backup, current);
  assert.equal(rows.length, 10);
  const notesRow = rows.find((r) => r.store === "notes");
  assert.equal(notesRow.label, "Notas");
  assert.equal(notesRow.backupCount, 1);
  assert.equal(notesRow.currentCount, 2);
  const marksRow = rows.find((r) => r.store === "chapter_marks");
  assert.equal(marksRow.backupCount, 1);
  assert.equal(marksRow.currentCount, 0);
});

test("copia: fusionar añade lo que falta y conserva el updatedAt más reciente", () => {
  const backup = createBackup({ ...sampleStores(), preferences: defaultPreferences() });
  const current = emptyStores();
  current.notes = [
    { id: "n1", title: "Actual más nueva", updatedAt: "2026-03-01T10:00:00.000Z" },
    { id: "n-old", title: "Solo actual", updatedAt: "2026-01-01T10:00:00.000Z" },
  ];
  current.highlights = [{ key: "RV1909|01_1_1", updatedAt: 500 }];
  current.chapter_marks = [{ key: "RV1909|01|1", updatedAt: 9000 }];
  current.note_links = [{ id: "n1|ref|Gen 1:1", sourceId: "n1", targetType: "ref", targetKey: "otro" }];

  const plan = planRestore(backup, current, defaultPreferences(), "merge");
  assert.equal(plan.mode, "merge");
  assert.equal(plan.resetPreferences, false);
  assert.deepEqual(plan.preferences, backup.data.preferences);

  // notes: n1 actual más nueva se conserva; n-old se conserva; n1 copia no se escribe.
  assert.equal(plan.stores.notes.put.length, 0);
  assert.deepEqual(plan.stores.notes.remove, []);
  // highlights: copia 1000 > actual 500 → se actualiza.
  assert.equal(plan.stores.highlights.put.length, 1);
  // chapter_marks: actual 9000 > copia 3000 → se conserva.
  assert.equal(plan.stores.chapter_marks.put.length, 0);
  // note_links sin updatedAt → se conserva el actual.
  assert.equal(plan.stores.note_links.put.length, 0);
  // word_notes no existe → se añade.
  assert.equal(plan.stores.word_notes.put.length, 1);
  assert.equal(plan.stores.reading_plans.put.length, 1);
  assert.equal(plan.summary.removed, 0);
  assert.equal(plan.summary.kept, 3);
  assert.equal(plan.summary.added, 6);
  assert.equal(plan.summary.updated, 1);
});

test("copia: fusionar actualiza un registro existente si la copia es más reciente", () => {
  const backup = createBackup({ ...sampleStores(), preferences: defaultPreferences() });
  const current = emptyStores();
  current.notes = [{ id: "n1", title: "Vieja", updatedAt: "2025-12-01T10:00:00.000Z" }];
  const plan = planRestore(backup, current, defaultPreferences(), "merge");
  assert.equal(plan.stores.notes.put.length, 1);
  assert.equal(plan.stores.notes.put[0].title, "Fe");
  assert.equal(plan.summary.updated, 1);
});

test("copia: reemplazar sustituye todo y elimina claves ausentes", () => {
  const backup = createBackup({ ...sampleStores(), preferences: { ...defaultPreferences(), "appearance.theme": "light" } });
  const current = emptyStores();
  current.notes = [{ id: "n1", updatedAt: "2026-03-01T10:00:00.000Z" }, { id: "extra", updatedAt: "2026-01-01T10:00:00.000Z" }];
  current.highlights = [{ key: "otra|clave", updatedAt: 1 }];

  const plan = planRestore(backup, current, defaultPreferences(), "replace");
  assert.equal(plan.mode, "replace");
  assert.equal(plan.resetPreferences, true);
  assert.equal(plan.preferences["appearance.theme"], "light");
  assert.equal(plan.stores.notes.put.length, 1);
  assert.equal(plan.stores.notes.put[0].id, "n1");
  assert.deepEqual(plan.stores.notes.remove, ["extra"]);
  assert.deepEqual(plan.stores.highlights.remove, ["otra|clave"]);
  assert.equal(plan.stores.highlights.put.length, 1);
  assert.equal(plan.summary.added, 9);
  assert.equal(plan.summary.updated, 1);
  assert.equal(plan.summary.removed, 2);
});

test("copia: fusionar reemplaza los note_links de una nota cuando gana la copia", () => {
  const stores = emptyStores();
  stores.notes = [{ id: "N", title: "Nueva", bodyMd: "[[Juan 3:16]]", updatedAt: "2026-02-01T00:00:00.000Z" }];
  stores.note_links = [{ id: "N|ref|Juan 3:16", sourceId: "N", targetType: "ref", targetKey: "Juan 3:16" }];
  const backup = createBackup({ ...stores, preferences: defaultPreferences() });

  const current = emptyStores();
  current.notes = [{ id: "N", title: "Vieja", bodyMd: "[[Gen 1:1]]", updatedAt: "2026-01-01T00:00:00.000Z" }];
  current.note_links = [
    { id: "N|ref|Gen 1:1", sourceId: "N", targetType: "ref", targetKey: "Gen 1:1" },
    { id: "N|strong|H0430", sourceId: "N", targetType: "strong", targetKey: "H0430" },
  ];

  const plan = planRestore(backup, current, defaultPreferences(), "merge");
  assert.equal(plan.stores.notes.put.length, 1);
  assert.deepEqual(plan.stores.note_links.put.map((l) => l.id), ["N|ref|Juan 3:16"]);
  assert.deepEqual(plan.stores.note_links.remove.sort(), ["N|ref|Gen 1:1", "N|strong|H0430"]);
  assert.equal(plan.summary.added, 1);
  assert.equal(plan.summary.removed, 2);
});

test("copia: fusionar no añade note_links de la copia si la nota actual se conserva", () => {
  const stores = emptyStores();
  stores.notes = [{ id: "N", title: "Vieja", bodyMd: "[[Juan 3:16]]", updatedAt: "2026-01-01T00:00:00.000Z" }];
  stores.note_links = [{ id: "N|ref|Juan 3:16", sourceId: "N", targetType: "ref", targetKey: "Juan 3:16" }];
  const backup = createBackup({ ...stores, preferences: defaultPreferences() });

  const current = emptyStores();
  current.notes = [{ id: "N", title: "Nueva", bodyMd: "[[Gen 1:1]]", updatedAt: "2026-02-01T00:00:00.000Z" }];
  current.note_links = [{ id: "N|ref|Gen 1:1", sourceId: "N", targetType: "ref", targetKey: "Gen 1:1" }];

  const plan = planRestore(backup, current, defaultPreferences(), "merge");
  assert.equal(plan.stores.notes.put.length, 0);
  assert.deepEqual(plan.stores.note_links.put, []);
  assert.deepEqual(plan.stores.note_links.remove, []);
  assert.equal(plan.summary.kept, 2);
});

test("copia: fusionar añade note_links de notas nuevas y limpia los de la copia sin enlaces", () => {
  const stores = emptyStores();
  stores.notes = [
    { id: "M", title: "Nueva", bodyMd: "[[Gen 1:1]]", updatedAt: "2026-02-01T00:00:00.000Z" },
    { id: "K", title: "Sin enlaces", bodyMd: "texto", updatedAt: "2026-02-01T00:00:00.000Z" },
  ];
  stores.note_links = [{ id: "M|ref|Gen 1:1", sourceId: "M", targetType: "ref", targetKey: "Gen 1:1" }];
  const backup = createBackup({ ...stores, preferences: defaultPreferences() });

  const current = emptyStores();
  current.note_links = [{ id: "K|ref|Gen 2:1", sourceId: "K", targetType: "ref", targetKey: "Gen 2:1" }];

  const plan = planRestore(backup, current, defaultPreferences(), "merge");
  assert.deepEqual(plan.stores.note_links.put.map((l) => l.id), ["M|ref|Gen 1:1"]);
  assert.deepEqual(plan.stores.note_links.remove, ["K|ref|Gen 2:1"]);
});

test("idb: storeApplyBatch aplica altas y borrados en lote y devuelve true", async () => {
  const ok = await storeApplyBatch([
    { store: "notes", put: [{ id: "batch-1", title: "Uno" }] },
    { store: "note_links", put: [{ id: "batch-1|ref|Gen 1:1", sourceId: "batch-1", targetType: "ref", targetKey: "Gen 1:1" }] },
  ]);
  assert.equal(ok, true);
  const notes = await storeGetAll("notes");
  assert.ok(notes.some((n) => n.id === "batch-1"));
  const links = await storeGetAll("note_links");
  assert.ok(links.some((l) => l.id === "batch-1|ref|Gen 1:1"));

  const okRemove = await storeApplyBatch([
    { store: "notes", put: [{ id: "batch-1", title: "Dos" }], remove: ["no-existe"] },
    { store: "note_links", remove: ["batch-1|ref|Gen 1:1"] },
  ]);
  assert.equal(okRemove, true);
  const notesAfter = await storeGetAll("notes");
  assert.equal(notesAfter.find((n) => n.id === "batch-1")?.title, "Dos");
  const linksAfter = await storeGetAll("note_links");
  assert.ok(!linksAfter.some((l) => l.id === "batch-1|ref|Gen 1:1"));
  await storeApplyBatch([{ store: "notes", remove: ["batch-1"] }]);
});
