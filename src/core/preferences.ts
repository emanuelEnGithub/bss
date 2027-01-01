/**
 * Servicio central de preferencias de BSS (fuente única de verdad).
 *
 * - Esquema tipado con nombres por sección: appearance.*, study.*, plans.*,
 *   accessibility.*, app.*, reading.* y stats.*.
 * - Validación de tipos y rangos al leer y al escribir.
 * - Persistencia en localStorage (`bss:preferences.v1`) con migración segura
 *   desde las claves antiguas `study-suite-theme` y `study-suite-fontsize`.
 *   `study-suite-activity`, `study-suite-version` y
 *   `study-suite-immersive-fontsize` no son preferencias de este panel (datos
 *   de la app y preferencia propia del modo inmersivo): no se borran ni se
 *   duplican.
 * - Suscripción por clave y global para que los módulos reaccionen al cambio.
 * - Reset global y por sección.
 *
 * Puro respecto a la UI: no toca el DOM ni importa app/features.
 */

export interface PreferencesShape {
  "appearance.theme": "dark" | "light" | "system";
  "appearance.uiFont": "dmsans" | "serif";
  "appearance.density": "comfortable" | "compact";
  "appearance.animations": boolean;

  "study.textSize": "normal" | "large";
  "study.compactSheets": boolean;
  "study.crossrefsVisible": boolean;

  "plans.firstDayOfWeek": 0 | 1;

  "accessibility.scale": number;
  "accessibility.contrast": "normal" | "high";
  "accessibility.reduceMotion": boolean;
  "accessibility.lineHeight": "normal" | "relaxed";
  "accessibility.readingFontSize": number;

  "app.dateFormat": "short" | "iso";
  "app.startScreen": "home" | "lectura";

  "reading.detectorEnabled": boolean;
  "reading.detectorWindowSec": number;
  "reading.detectorMinExposureMs": number;
  "reading.detectorInactivitySec": number;

  "stats.defaultPeriod": "today" | "7d" | "30d" | "month" | "all";
  "stats.showIndicators": boolean;
  "stats.showDistribution": boolean;
  "stats.showDailyChart": boolean;
  "stats.showCalendar": boolean;
  "stats.showPlans": boolean;
  "stats.showBooks": boolean;
}

export type PrefKey = keyof PreferencesShape;
export type PrefValue<K extends PrefKey = PrefKey> = PreferencesShape[K];
export type PrefSection = PrefKey extends `${infer S}.${string}` ? S : never;

type Spec =
  | { type: "enum"; values: readonly string[] }
  | { type: "boolean" }
  | { type: "number"; min: number; max: number; integer: boolean };

interface PrefSpec<K extends PrefKey = PrefKey> {
  default: PreferencesShape[K];
  spec: Spec;
}

export const DEFAULT_PREFERENCES: Readonly<PreferencesShape> = Object.freeze({
  "appearance.theme": "light",
  "appearance.uiFont": "dmsans",
  "appearance.density": "comfortable",
  "appearance.animations": true,

  "study.textSize": "normal",
  "study.compactSheets": false,
  "study.crossrefsVisible": true,

  "plans.firstDayOfWeek": 1,

  "accessibility.scale": 100,
  "accessibility.contrast": "normal",
  "accessibility.reduceMotion": false,
  "accessibility.lineHeight": "normal",
  "accessibility.readingFontSize": 17,

  "app.dateFormat": "short",
  "app.startScreen": "home",

  "reading.detectorEnabled": true,
  "reading.detectorWindowSec": 30,
  "reading.detectorMinExposureMs": 1500,
  "reading.detectorInactivitySec": 45,

  "stats.defaultPeriod": "7d",
  "stats.showIndicators": true,
  "stats.showDistribution": true,
  "stats.showDailyChart": true,
  "stats.showCalendar": true,
  "stats.showPlans": true,
  "stats.showBooks": true,
});

const SPECS: { [K in PrefKey]: PrefSpec<K> } = {
  "appearance.theme": { default: "light", spec: { type: "enum", values: ["dark", "light", "system"] } },
  "appearance.uiFont": { default: "dmsans", spec: { type: "enum", values: ["dmsans", "serif"] } },
  "appearance.density": { default: "comfortable", spec: { type: "enum", values: ["comfortable", "compact"] } },
  "appearance.animations": { default: true, spec: { type: "boolean" } },

  "study.textSize": { default: "normal", spec: { type: "enum", values: ["normal", "large"] } },
  "study.compactSheets": { default: false, spec: { type: "boolean" } },
  "study.crossrefsVisible": { default: true, spec: { type: "boolean" } },

  "plans.firstDayOfWeek": { default: 1, spec: { type: "number", min: 0, max: 1, integer: true } },

  "accessibility.scale": { default: 100, spec: { type: "number", min: 90, max: 130, integer: true } },
  "accessibility.contrast": { default: "normal", spec: { type: "enum", values: ["normal", "high"] } },
  "accessibility.reduceMotion": { default: false, spec: { type: "boolean" } },
  "accessibility.lineHeight": { default: "normal", spec: { type: "enum", values: ["normal", "relaxed"] } },
  "accessibility.readingFontSize": { default: 17, spec: { type: "number", min: 14, max: 26, integer: true } },

  "app.dateFormat": { default: "short", spec: { type: "enum", values: ["short", "iso"] } },
  "app.startScreen": { default: "home", spec: { type: "enum", values: ["home", "lectura"] } },

  "reading.detectorEnabled": { default: true, spec: { type: "boolean" } },
  "reading.detectorWindowSec": { default: 30, spec: { type: "number", min: 10, max: 120, integer: true } },
  "reading.detectorMinExposureMs": { default: 1500, spec: { type: "number", min: 500, max: 5000, integer: true } },
  "reading.detectorInactivitySec": { default: 45, spec: { type: "number", min: 15, max: 180, integer: true } },

  "stats.defaultPeriod": { default: "7d", spec: { type: "enum", values: ["today", "7d", "30d", "month", "all"] } },
  "stats.showIndicators": { default: true, spec: { type: "boolean" } },
  "stats.showDistribution": { default: true, spec: { type: "boolean" } },
  "stats.showDailyChart": { default: true, spec: { type: "boolean" } },
  "stats.showCalendar": { default: true, spec: { type: "boolean" } },
  "stats.showPlans": { default: true, spec: { type: "boolean" } },
  "stats.showBooks": { default: true, spec: { type: "boolean" } },
};

export const PREF_KEYS = Object.keys(SPECS) as PrefKey[];

export const PREFS_STORAGE_KEY = "bss:preferences.v1";
export const PREFS_SCHEMA_VERSION = 1;

export const LEGACY_KEYS = {
  theme: "study-suite-theme",
  fontSize: "study-suite-fontsize",
  immersiveFontSize: "study-suite-immersive-fontsize",
  activity: "study-suite-activity",
  version: "study-suite-version",
} as const;

export interface PrefStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export function isValidPrefValue<K extends PrefKey>(key: K, value: unknown): value is PreferencesShape[K] {
  const { spec } = SPECS[key];
  if (spec.type === "boolean") return typeof value === "boolean";
  if (spec.type === "enum") return typeof value === "string" && spec.values.includes(value);
  if (typeof value !== "number" || !Number.isFinite(value)) return false;
  if (value < spec.min || value > spec.max) return false;
  return !spec.integer || Number.isInteger(value);
}

/** Devuelve el valor normalizado o el valor por defecto si no es válido. */
export function normalizePrefValue<K extends PrefKey>(key: K, value: unknown): PreferencesShape[K] {
  if (isValidPrefValue(key, value)) return value;
  return DEFAULT_PREFERENCES[key];
}

export function sectionOfPref(key: PrefKey): PrefSection {
  return key.slice(0, key.indexOf(".")) as PrefSection;
}

export function isPrefKey(value: string): value is PrefKey {
  return Object.prototype.hasOwnProperty.call(SPECS, value);
}

export function defaultPreferences(): PreferencesShape {
  return { ...DEFAULT_PREFERENCES };
}

/** Lee las claves antiguas y las traduce a preferencias nuevas. No borra las claves antiguas. */
export function migrateLegacyPreferences(storage: PrefStorage | null | undefined): Partial<PreferencesShape> {
  const out: Partial<PreferencesShape> = {};
  if (!storage) return out;
  try {
    const theme = storage.getItem(LEGACY_KEYS.theme);
    if (theme === "light" || theme === "dark") out["appearance.theme"] = theme;
    const fontSize = parseInt(storage.getItem(LEGACY_KEYS.fontSize) || "", 10);
    if (Number.isFinite(fontSize) && isValidPrefValue("accessibility.readingFontSize", fontSize)) {
      out["accessibility.readingFontSize"] = fontSize;
    }
  } catch {
    /* almacenamiento bloqueado: se usan los valores por defecto */
  }
  return out;
}

function sanitizeValues(raw: unknown): PreferencesShape {
  const out = defaultPreferences();
  if (!raw || typeof raw !== "object") return out;
  const source = raw as Record<string, unknown>;
  for (const key of PREF_KEYS) {
    if (Object.prototype.hasOwnProperty.call(source, key)) {
      (out as unknown as Record<string, unknown>)[key] = normalizePrefValue(key, source[key]);
    }
  }
  return out;
}

type Listener<T> = (value: T) => void;

export class PreferenceStore {
  private storageProvider: () => PrefStorage | null;
  private values: PreferencesShape = defaultPreferences();
  private loaded = false;
  private listeners = new Map<PrefKey, Set<Listener<unknown>>>();
  private allListeners = new Set<Listener<PrefKey[]>>();

  constructor(storage?: PrefStorage | null | (() => PrefStorage | null)) {
    if (typeof storage === "function") this.storageProvider = storage;
    else if (storage) this.storageProvider = () => storage;
    else this.storageProvider = resolveDefaultStorage;
  }

  private storage(): PrefStorage | null {
    try {
      return this.storageProvider();
    } catch {
      return null;
    }
  }

  init(): PreferencesShape {
    if (this.loaded) return { ...this.values };
    this.loaded = true;
    const st = this.storage();
    if (!st) return { ...this.values };
    let rawText: string | null = null;
    try {
      rawText = st.getItem(PREFS_STORAGE_KEY);
    } catch {
      rawText = null;
    }
    if (rawText) {
      try {
        const parsed = JSON.parse(rawText);
        const payload = parsed && typeof parsed === "object" && "values" in parsed ? (parsed as { values: unknown }).values : parsed;
        this.values = sanitizeValues(payload);
        return { ...this.values };
      } catch {
        // Datos corruptos: se intenta migrar y, si no, se usan los valores por defecto.
      }
    }
    const migrated = migrateLegacyPreferences(st);
    this.values = sanitizeValues(migrated);
    if (Object.keys(migrated).length > 0) this.persist();
    return { ...this.values };
  }

  private persist(): void {
    const st = this.storage();
    if (!st) return;
    try {
      st.setItem(PREFS_STORAGE_KEY, JSON.stringify({ v: PREFS_SCHEMA_VERSION, values: this.values }));
    } catch {
      /* cuota llena o almacenamiento bloqueado: los valores siguen en memoria */
    }
  }

  private emit(keys: PrefKey[]): void {
    for (const key of keys) {
      const set = this.listeners.get(key);
      if (!set) continue;
      const value = this.values[key];
      for (const cb of [...set]) {
        try {
          cb(value);
        } catch {
          /* un suscriptor roto no rompe a los demás */
        }
      }
    }
    for (const cb of [...this.allListeners]) {
      try {
        cb(keys);
      } catch {
        /* idem */
      }
    }
  }

  get<K extends PrefKey>(key: K): PreferencesShape[K] {
    this.init();
    return this.values[key];
  }

  all(): PreferencesShape {
    this.init();
    return { ...this.values };
  }

  set<K extends PrefKey>(key: K, value: unknown): PreferencesShape[K] {
    this.init();
    const next = normalizePrefValue(key, value);
    if (this.values[key] === next) return next;
    this.values[key] = next;
    this.persist();
    this.emit([key]);
    return next;
  }

  resetAll(): PreferencesShape {
    this.init();
    const changed = PREF_KEYS.filter((key) => this.values[key] !== DEFAULT_PREFERENCES[key]);
    this.values = defaultPreferences();
    this.persist();
    if (changed.length > 0) this.emit(changed);
    return { ...this.values };
  }

  resetSection(section: PrefSection): PreferencesShape {
    this.init();
    const changed: PrefKey[] = [];
    for (const key of PREF_KEYS) {
      if (sectionOfPref(key) !== section) continue;
      if (this.values[key] === DEFAULT_PREFERENCES[key]) continue;
      (this.values as unknown as Record<string, unknown>)[key] = DEFAULT_PREFERENCES[key];
      changed.push(key);
    }
    if (changed.length > 0) {
      this.persist();
      this.emit(changed);
    }
    return { ...this.values };
  }

  subscribe<K extends PrefKey>(key: K, cb: Listener<PreferencesShape[K]>): () => void {
    this.init();
    let set = this.listeners.get(key);
    if (!set) {
      set = new Set();
      this.listeners.set(key, set);
    }
    const listener = cb as Listener<unknown>;
    set.add(listener);
    return () => {
      set?.delete(listener);
    };
  }

  subscribeAll(cb: Listener<PrefKey[]>): () => void {
    this.init();
    this.allListeners.add(cb);
    return () => {
      this.allListeners.delete(cb);
    };
  }
}

function resolveDefaultStorage(): PrefStorage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

/** Instancia compartida por la app. */
export const preferences = new PreferenceStore(resolveDefaultStorage);
