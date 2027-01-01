import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PREFERENCES,
  LEGACY_KEYS,
  PREF_KEYS,
  PREFS_STORAGE_KEY,
  PreferenceStore,
  defaultPreferences,
  isValidPrefValue,
  migrateLegacyPreferences,
  normalizePrefValue,
} from "../src/core/preferences.ts";

class FakeStorage {
  constructor(initial = {}) {
    this.map = new Map(Object.entries(initial));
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
}

test("preferencias: valores por defecto y claves esperadas", () => {
  const store = new PreferenceStore(new FakeStorage());
  assert.equal(store.get("appearance.theme"), "light");
  assert.equal(store.get("appearance.uiFont"), "dmsans");
  assert.equal(store.get("appearance.density"), "comfortable");
  assert.equal(store.get("appearance.animations"), true);
  assert.equal(store.get("study.textSize"), "normal");
  assert.equal(store.get("study.crossrefsVisible"), true);
  assert.equal(store.get("plans.firstDayOfWeek"), 1);
  assert.equal(store.get("accessibility.scale"), 100);
  assert.equal(store.get("accessibility.contrast"), "normal");
  assert.equal(store.get("accessibility.reduceMotion"), false);
  assert.equal(store.get("accessibility.readingFontSize"), 17);
  assert.equal(store.get("app.startScreen"), "home");
  assert.equal(store.get("reading.detectorEnabled"), true);
  assert.equal(store.get("reading.detectorWindowSec"), 30);
  assert.equal(store.get("reading.detectorMinExposureMs"), 1500);
  assert.equal(store.get("reading.detectorInactivitySec"), 45);
  assert.equal(store.get("stats.defaultPeriod"), "7d");
  assert.equal(store.get("stats.showIndicators"), true);
  assert.equal(PREF_KEYS.length, Object.keys(DEFAULT_PREFERENCES).length);
  assert.deepEqual(defaultPreferences(), { ...DEFAULT_PREFERENCES });
});

test("preferencias: validación de tipos y rangos", () => {
  assert.equal(isValidPrefValue("appearance.theme", "system"), true);
  assert.equal(isValidPrefValue("appearance.theme", "sepia"), false);
  assert.equal(isValidPrefValue("appearance.animations", "true"), false);
  assert.equal(isValidPrefValue("accessibility.scale", 130), true);
  assert.equal(isValidPrefValue("accessibility.scale", 131), false);
  assert.equal(isValidPrefValue("accessibility.scale", 100.5), false);
  assert.equal(isValidPrefValue("accessibility.readingFontSize", 13), false);
  assert.equal(isValidPrefValue("accessibility.readingFontSize", 26), true);
  assert.equal(isValidPrefValue("plans.firstDayOfWeek", 2), false);
  assert.equal(isValidPrefValue("stats.defaultPeriod", "year"), false);

  assert.equal(normalizePrefValue("accessibility.scale", 200), 100);
  assert.equal(normalizePrefValue("appearance.theme", "claro"), "light");
  assert.equal(normalizePrefValue("stats.defaultPeriod", "30d"), "30d");

  const store = new PreferenceStore(new FakeStorage());
  assert.equal(store.set("appearance.theme", "neon"), "light");
  assert.equal(store.set("reading.detectorWindowSec", 999), 30);
  assert.equal(store.set("reading.detectorWindowSec", 60), 60);
  assert.equal(store.set("reading.detectorWindowSec", 60), 60);
  // Valores corruptos guardados en disco vuelven a los predeterminados.
  const corrupt = new FakeStorage({
    [PREFS_STORAGE_KEY]: JSON.stringify({ v: 1, values: { "appearance.theme": "raro", "accessibility.scale": "mucho" } }),
  });
  const store2 = new PreferenceStore(corrupt);
  assert.equal(store2.get("appearance.theme"), "light");
  assert.equal(store2.get("accessibility.scale"), 100);
});

test("preferencias: migración desde claves antiguas sin tocar datos ajenos", () => {
  const storage = new FakeStorage({
    [LEGACY_KEYS.theme]: "light",
    [LEGACY_KEYS.fontSize]: "20",
    [LEGACY_KEYS.activity]: '{"2026-01-01":3}',
    [LEGACY_KEYS.version]: "RV1909",
    [LEGACY_KEYS.immersiveFontSize]: "32",
  });
  const migrated = migrateLegacyPreferences(storage);
  assert.equal(migrated["appearance.theme"], "light");
  assert.equal(migrated["accessibility.readingFontSize"], 20);

  const store = new PreferenceStore(storage);
  assert.equal(store.get("appearance.theme"), "light");
  assert.equal(store.get("accessibility.readingFontSize"), 20);
  // Las claves antiguas se conservan; actividad/versión/inmersiva no se tocan.
  assert.equal(storage.getItem(LEGACY_KEYS.theme), "light");
  assert.equal(storage.getItem(LEGACY_KEYS.activity), '{"2026-01-01":3}');
  assert.equal(storage.getItem(LEGACY_KEYS.version), "RV1909");
  assert.equal(storage.getItem(LEGACY_KEYS.immersiveFontSize), "32");
  // Nada inválido se migra.
  const bad = migrateLegacyPreferences(new FakeStorage({ [LEGACY_KEYS.theme]: "oscuro", [LEGACY_KEYS.fontSize]: "999" }));
  assert.deepEqual(bad, {});
});

test("preferencias: suscripción por clave y global", () => {
  const store = new PreferenceStore(new FakeStorage());
  const seenTheme = [];
  const seenAll = [];
  const offTheme = store.subscribe("appearance.theme", (v) => seenTheme.push(v));
  const offAll = store.subscribeAll((keys) => seenAll.push(keys));
  store.set("appearance.theme", "dark");
  store.set("appearance.theme", "dark");
  store.set("accessibility.contrast", "high");
  assert.deepEqual(seenTheme, ["dark"]);
  assert.deepEqual(seenAll, [["appearance.theme"], ["accessibility.contrast"]]);
  offTheme();
  offAll();
  store.set("appearance.theme", "light");
  assert.deepEqual(seenTheme, ["dark"]);
});

test("preferencias: reset global y por sección", () => {
  const store = new PreferenceStore(new FakeStorage());
  store.set("appearance.theme", "dark");
  store.set("stats.defaultPeriod", "30d");
  store.set("reading.detectorEnabled", false);
  const changed = [];
  store.subscribeAll((keys) => changed.push(keys));
  store.resetSection("appearance");
  assert.equal(store.get("appearance.theme"), "light");
  assert.equal(store.get("stats.defaultPeriod"), "30d");
  assert.equal(store.get("reading.detectorEnabled"), false);
  assert.deepEqual(changed[0], ["appearance.theme"]);
  store.resetAll();
  assert.equal(store.get("stats.defaultPeriod"), "7d");
  assert.equal(store.get("reading.detectorEnabled"), true);
  assert.equal(changed.at(-1).length, 2);
});

test("preferencias: persistencia tras reinicio simulado", () => {
  const storage = new FakeStorage();
  const first = new PreferenceStore(storage);
  first.set("appearance.theme", "system");
  first.set("accessibility.scale", 120);
  first.set("plans.firstDayOfWeek", 0);
  const raw = JSON.parse(storage.getItem(PREFS_STORAGE_KEY));
  assert.equal(raw.v, 1);
  assert.equal(raw.values["accessibility.scale"], 120);

  const restarted = new PreferenceStore(storage);
  assert.equal(restarted.get("appearance.theme"), "system");
  assert.equal(restarted.get("accessibility.scale"), 120);
  assert.equal(restarted.get("plans.firstDayOfWeek"), 0);
  // Un reset persiste en el siguiente arranque.
  restarted.resetSection("appearance");
  const third = new PreferenceStore(storage);
  assert.equal(third.get("appearance.theme"), "light");
  assert.equal(third.get("accessibility.scale"), 120);
});
