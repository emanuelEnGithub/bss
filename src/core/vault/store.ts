/**
 * Vault Obsidian bíblico: notas Markdown persistidas en IndexedDB (bbs-cache)
 * con enlaces salientes (note_links), etiquetas usadas (note_tags), backlinks,
 * búsqueda global con filtros, autoguardado con debounce (~400 ms) y export/import .md.
 *
 * Capas: memoria (lectura síncrona para la UI) → IndexedDB → diario síncrono en
 * localStorage (recupera lo escrito si la app se cierra antes del debounce).
 */
import {
  STORE_LINKS,
  STORE_NOTES,
  STORE_TAGS,
  storeDelete,
  storeGetAll,
  storePut,
} from "../cache/idb.ts";
import { canonicalStrongCode } from "../interlinear.ts";
import { normalizeQuery } from "../search/text.ts";
import {
  deriveTitle,
  extractTags,
  linkDisplayText,
  noteToMarkdown,
  parseFrontmatter,
  parseLinks,
  plainTextFromMarkdown,
  type VaultLinkType,
} from "./markdown.ts";
import {
  formatRefLabel,
  normalizeName,
  parseRefTarget,
  refFromSegmentId,
  refKey,
  resolveVersion,
  type ParsedRef,
} from "./refs.ts";

export interface VaultNote {
  id: string;
  /** Título explícito; "" si se deriva del cuerpo. */
  title: string;
  bodyMd: string;
  ref?: string;
  tags: string[];
  plainText: string;
  createdAt: string;
  updatedAt: string;
}

export interface VaultLink {
  /** `${sourceId}|${targetType}|${targetKey}` */
  id: string;
  sourceId: string;
  targetType: VaultLinkType;
  targetKey: string;
}

export interface VaultTag {
  tag: string;
  count: number;
}

export interface VaultNoteInput {
  id?: string;
  title?: string;
  bodyMd?: string;
  ref?: string;
}

export interface VaultSearchFilters {
  tags: string[];
  refs: string[];
  strongs: string[];
  versions: string[];
  terms: string[];
}

export interface VaultSearchResult {
  results: VaultNote[];
  total: number;
  filters: VaultSearchFilters;
}

const LEGACY_NOTES_KEY = "study-suite-notes";
const LEGACY_MIGRATED_KEY = "study-suite-vault-migrated";
const JOURNAL_KEY = "bbs-vault-journal";
const SAVE_DEBOUNCE_MS = 400;

/* ---------- Estado en memoria ---------- */

const notesCache = new Map<string, VaultNote>();
let linksCache: VaultLink[] = [];
let tagsCache = new Map<string, number>();
/** Índices ya escritos en IndexedDB por nota (para borrar solo lo obsoleto). */
const persistedLinkIds = new Map<string, Set<string>>();
let persistedTags = new Set<string>();
let loaded = false;
let loadPromise: Promise<void> | null = null;
const pendingSaves = new Map<string, { timer: number; note: VaultNote }>();

/* ---------- Utilidades ---------- */

function nowIso(): string {
  return new Date().toISOString();
}

function newNoteId(): string {
  return `n-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function verseNoteId(segmentId: string): string {
  return `verse-${segmentId}`;
}

export function displayTitle(note: Pick<VaultNote, "title" | "bodyMd" | "ref">): string {
  const explicit = String(note.title ?? "").trim();
  if (explicit) return explicit;
  const derived = deriveTitle(note.bodyMd || "");
  if (derived) return derived;
  const ref = String(note.ref ?? "").trim();
  return ref || "Sin título";
}

function linkRecordId(sourceId: string, type: string, key: string): string {
  return `${sourceId}|${type}|${key}`;
}

function buildLinks(note: VaultNote): VaultLink[] {
  const seen = new Set<string>();
  const out: VaultLink[] = [];
  for (const link of parseLinks(note.bodyMd)) {
    const key = link.key.trim();
    if (!key) continue;
    const id = linkRecordId(note.id, link.type, key);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, sourceId: note.id, targetType: link.type, targetKey: key });
  }
  return out;
}

function buildNote(input: VaultNoteInput, prev?: VaultNote): VaultNote {
  const id = input.id || prev?.id || newNoteId();
  const existing = prev || notesCache.get(id);
  const bodyMd = input.bodyMd !== undefined ? String(input.bodyMd).replace(/\r\n?/g, "\n") : existing?.bodyMd ?? "";
  const title = input.title !== undefined ? String(input.title).trim() : existing?.title ?? "";
  const refRaw = input.ref !== undefined ? String(input.ref).trim() : existing?.ref ?? "";
  const createdAt = existing?.createdAt || nowIso();
  const tags = extractTags(bodyMd);
  const ref = refRaw || undefined;
  // Texto plano solo del cuerpo (la búsqueda añade título y referencia aparte).
  const plainText = plainTextFromMarkdown(bodyMd);
  return {
    id,
    title,
    bodyMd,
    ...(ref ? { ref } : {}),
    tags,
    plainText,
    createdAt,
    updatedAt: nowIso(),
  };
}

function recomputeTags(): Map<string, number> {
  const counts = new Map<string, number>();
  for (const note of notesCache.values()) {
    for (const tag of note.tags) counts.set(tag, (counts.get(tag) || 0) + 1);
  }
  return counts;
}

/** Actualiza los índices en memoria (enlaces salientes y tags) al cambiar una nota. */
function applyDerivedCaches(note: VaultNote): void {
  linksCache = linksCache.filter((l) => l.sourceId !== note.id).concat(buildLinks(note));
  tagsCache = recomputeTags();
}

/* ---------- Diario síncrono (recuperación tras cierre) ---------- */

function readJournal(): Record<string, VaultNote> {
  try {
    const raw = localStorage.getItem(JOURNAL_KEY);
    if (!raw) return {};
    const data = JSON.parse(raw);
    return data && typeof data === "object" ? (data as Record<string, VaultNote>) : {};
  } catch {
    return {};
  }
}

function writeJournalEntry(note: VaultNote): void {
  try {
    const journal = readJournal();
    journal[note.id] = note;
    localStorage.setItem(JOURNAL_KEY, JSON.stringify(journal));
  } catch {}
}

function removeJournalEntry(id: string): void {
  try {
    const journal = readJournal();
    if (!(id in journal)) return;
    delete journal[id];
    if (Object.keys(journal).length === 0) localStorage.removeItem(JOURNAL_KEY);
    else localStorage.setItem(JOURNAL_KEY, JSON.stringify(journal));
  } catch {}
}

/* ---------- Persistencia ---------- */

async function persistNote(note: VaultNote): Promise<void> {
  const newLinks = buildLinks(note);
  const newIds = new Set(newLinks.map((l) => l.id));
  const oldIds = persistedLinkIds.get(note.id) || new Set<string>();
  const removed = [...oldIds].filter((id) => !newIds.has(id));
  const added = newLinks.filter((l) => !oldIds.has(l.id));

  const prevTags = persistedTags;
  const nextTags = recomputeTags();
  tagsCache = nextTags;
  const tagsToPut: VaultTag[] = [...nextTags.entries()].map(([tag, count]) => ({ tag, count }));
  const tagsToDelete = [...prevTags].filter((tag) => !nextTags.has(tag));
  persistedTags = new Set(nextTags.keys());
  persistedLinkIds.set(note.id, newIds);

  await Promise.all([
    storePut(STORE_NOTES, note),
    storePut(STORE_LINKS, added),
    storeDelete(STORE_LINKS, removed),
    storePut(STORE_TAGS, tagsToPut),
    storeDelete(STORE_TAGS, tagsToDelete),
  ]);
  removeJournalEntry(note.id);
}

/** Guarda una nota de inmediato (crea si no existe) y devuelve la nota almacenada. */
export async function saveVaultNoteNow(input: VaultNoteInput): Promise<VaultNote> {
  const id = input.id || newNoteId();
  const pending = pendingSaves.get(id);
  if (pending) {
    clearTimeout(pending.timer);
    pendingSaves.delete(id);
  }
  const note = buildNote({ ...input, id });
  notesCache.set(note.id, note);
  applyDerivedCaches(note);
  await persistNote(note);
  return note;
}

/**
 * Actualiza la nota en memoria ya y programa el guardado en IndexedDB (~400 ms).
 * Varias llamadas seguidas reinician el temporizador.
 */
export function scheduleVaultNoteSave(input: VaultNoteInput): VaultNote {
  const id = input.id || newNoteId();
  const prevPending = pendingSaves.get(id);
  if (prevPending) clearTimeout(prevPending.timer);
  const note = buildNote({ ...input, id });
  notesCache.set(note.id, note);
  applyDerivedCaches(note);
  writeJournalEntry(note);
  const timer = window.setTimeout(() => {
    const pending = pendingSaves.get(id);
    if (!pending) return;
    pendingSaves.delete(id);
    void persistNote(pending.note);
  }, SAVE_DEBOUNCE_MS);
  pendingSaves.set(id, { timer, note });
  return note;
}

/** Escribe ya todas las notas pendientes del debounce. */
export async function flushVault(): Promise<void> {
  const pending = [...pendingSaves.values()];
  pendingSaves.clear();
  for (const p of pending) clearTimeout(p.timer);
  await Promise.all(pending.map((p) => persistNote(p.note)));
}

/** Guarda el texto de la nota de un versículo (id determinista `verse-<segmentId>`). */
export function scheduleVerseNoteSave(segmentId: string, bodyMd: string): VaultNote {
  const id = verseNoteId(segmentId);
  const existing = notesCache.get(id);
  const ref = refFromSegmentId(segmentId);
  return scheduleVaultNoteSave({
    id,
    title: existing?.title || ref || segmentId,
    ref: existing?.ref || ref || undefined,
    bodyMd,
  });
}

/** Texto actual de la nota de un versículo (lectura síncrona desde memoria). */
export function getVerseNoteText(segmentId: string): string {
  return notesCache.get(verseNoteId(segmentId))?.bodyMd ?? "";
}

export async function deleteVaultNote(id: string): Promise<void> {
  const pending = pendingSaves.get(id);
  if (pending) {
    clearTimeout(pending.timer);
    pendingSaves.delete(id);
  }
  if (!notesCache.has(id)) return;
  notesCache.delete(id);
  const oldLinks = linksCache.filter((l) => l.sourceId === id);
  linksCache = linksCache.filter((l) => l.sourceId !== id);
  const oldIds = persistedLinkIds.get(id) || new Set(oldLinks.map((l) => l.id));
  persistedLinkIds.delete(id);
  const prevTags = persistedTags;
  const nextTags = recomputeTags();
  tagsCache = nextTags;
  const tagsToPut: VaultTag[] = [...nextTags.entries()].map(([tag, count]) => ({ tag, count }));
  const tagsToDelete = [...prevTags].filter((tag) => !nextTags.has(tag));
  persistedTags = new Set(nextTags.keys());
  await Promise.all([
    storeDelete(STORE_NOTES, id),
    storeDelete(STORE_LINKS, [...oldIds]),
    storePut(STORE_TAGS, tagsToPut),
    storeDelete(STORE_TAGS, tagsToDelete),
  ]);
  removeJournalEntry(id);
}

/* ---------- Carga e inmigración ---------- */

function migrateLegacyNotes(): VaultNote[] {
  const created: VaultNote[] = [];
  try {
    if (localStorage.getItem(LEGACY_MIGRATED_KEY) === "1") return created;
    const raw = localStorage.getItem(LEGACY_NOTES_KEY);
    const data = raw ? JSON.parse(raw) : {};
    if (data && typeof data === "object") {
      for (const [segmentId, text] of Object.entries(data as Record<string, unknown>)) {
        if (typeof text !== "string" || !text.trim()) continue;
        const id = verseNoteId(segmentId);
        if (notesCache.has(id)) continue;
        const ref = refFromSegmentId(segmentId);
        const note = buildNote({ id, title: ref || segmentId, ref: ref || undefined, bodyMd: text });
        notesCache.set(note.id, note);
        applyDerivedCaches(note);
        created.push(note);
      }
    }
    localStorage.setItem(LEGACY_MIGRATED_KEY, "1");
  } catch {}
  return created;
}

/** Carga el vault (memoria → IndexedDB) una sola vez. */
export function ensureVaultLoaded(): Promise<void> {
  if (loaded) return Promise.resolve();
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    try {
      const [storedNotes, storedLinks] = await Promise.all([
        storeGetAll<VaultNote>(STORE_NOTES),
        storeGetAll<VaultLink>(STORE_LINKS),
      ]);
      for (const note of storedNotes) {
        if (!note || typeof note.id !== "string") continue;
        notesCache.set(note.id, {
          ...note,
          tags: Array.isArray(note.tags) ? note.tags : extractTags(note.bodyMd || ""),
          plainText: plainTextFromMarkdown(note.bodyMd || ""),
        });
      }
      linksCache = storedLinks.filter((l) => l && typeof l.sourceId === "string");
      persistedLinkIds.clear();
      for (const l of linksCache) {
        const set = persistedLinkIds.get(l.sourceId) || new Set<string>();
        set.add(l.id);
        persistedLinkIds.set(l.sourceId, set);
      }
      if (linksCache.length === 0 && notesCache.size > 0) {
        linksCache = [...notesCache.values()].flatMap(buildLinks);
        for (const n of notesCache.values()) {
          persistedLinkIds.set(n.id, new Set(buildLinks(n).map((l) => l.id)));
        }
        await storePut(STORE_LINKS, linksCache);
      }

      // Recupera lo que quedó en el diario sin volcar a IndexedDB.
      const pendingWrites: VaultNote[] = [];
      const journal = readJournal();
      for (const note of Object.values(journal)) {
        if (!note || typeof note.id !== "string") continue;
        const stored = notesCache.get(note.id);
        if (!stored || String(note.updatedAt || "") > String(stored.updatedAt || "")) {
          notesCache.set(note.id, note);
          applyDerivedCaches(note);
          pendingWrites.push(note);
        }
      }

      const storedTags = await storeGetAll<VaultTag>(STORE_TAGS);
      persistedTags = new Set(storedTags.map((t) => t.tag));
      pendingWrites.push(...migrateLegacyNotes());
      tagsCache = recomputeTags();

      // Índices derivados (tags y enlaces si faltan) + notas recuperadas.
      await Promise.all(pendingWrites.map((n) => persistNote(n)));
    } catch {
      // Sin IndexedDB ni localStorage: el vault sigue en memoria.
    } finally {
      loaded = true;
      loadPromise = null;
    }
  })();
  return loadPromise;
}

export function isVaultLoaded(): boolean {
  return loaded;
}

/* ---------- Lecturas ---------- */

export function listVaultNotes(): VaultNote[] {
  return [...notesCache.values()]
    // Las notas de versículo vacías (creadas por versiones anteriores al cerrar la hoja sin escribir) no se listan.
    .filter((n) => !(n.id.startsWith("verse-") && !String(n.bodyMd || "").trim()))
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
}

export function getVaultNote(id: string): VaultNote | undefined {
  return notesCache.get(id);
}

/** Busca una nota por título visible o id (sin distinguir acentos ni mayúsculas). */
export function findNoteByTitle(title: string, excludeId?: string): VaultNote | undefined {
  const key = normalizeName(title);
  if (!key) return undefined;
  const notes = listVaultNotes().filter((n) => n.id !== excludeId);
  return (
    notes.find((n) => n.id === title) ||
    notes.find((n) => normalizeName(displayTitle(n)) === key) ||
    notes.find((n) => normalizeName(n.title) === key)
  );
}

export function listVaultTags(): VaultTag[] {
  return [...tagsCache.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, "es"));
}

export function getVaultLinks(sourceId: string): VaultLink[] {
  return linksCache.filter((l) => l.sourceId === sourceId);
}

function refsOverlap(a: ParsedRef, b: ParsedRef): boolean {
  if (a.book.file !== b.book.file || a.chapter !== b.chapter) return false;
  if (a.verse === undefined || b.verse === undefined) return true;
  return a.verse === b.verse;
}

/**
 * Backlinks de una nota: notas que enlazan a su título/id o a su referencia bíblica.
 */
export function getBacklinks(note: VaultNote): VaultNote[] {
  const titleKey = normalizeName(displayTitle(note));
  const noteRef = note.ref ? parseRefTarget(note.ref) : null;
  const sourceIds = new Set<string>();
  for (const link of linksCache) {
    if (link.sourceId === note.id) continue;
    if (link.targetType === "note") {
      if (link.targetKey === note.id || normalizeName(link.targetKey) === titleKey) sourceIds.add(link.sourceId);
    } else if (link.targetType === "ref" && noteRef) {
      const target = parseRefTarget(link.targetKey);
      if (target && refsOverlap(target, noteRef)) sourceIds.add(link.sourceId);
    }
  }
  return [...sourceIds]
    .map((id) => notesCache.get(id))
    .filter((n): n is VaultNote => Boolean(n))
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
}

/* ---------- Búsqueda global con filtros ---------- */

const FILTER_RE = /\b(tag|ref|strong|version):(?:("[^"]*")|(\S+(?:\s+\d+(?::\d+)?)?))/gi;

/** Parsea "tag:#estudio ref:Gn 1:1 strong:H0430 texto libre" en filtros + términos. */
export function parseVaultSearch(query: string): { filters: VaultSearchFilters; terms: string } {
  const filters: VaultSearchFilters = { tags: [], refs: [], strongs: [], versions: [], terms: [] };
  let rest = String(query ?? "");
  FILTER_RE.lastIndex = 0;
  rest = rest.replace(FILTER_RE, (_all, name: string, quoted?: string, bare?: string) => {
    const raw = (quoted !== undefined ? quoted.slice(1, -1) : bare || "").trim();
    const kind = name.toLowerCase();
    if (kind === "tag") {
      const tag = raw.replace(/^#/, "").toLowerCase();
      if (tag) filters.tags.push(tag);
    } else if (kind === "ref") {
      if (raw) filters.refs.push(raw);
    } else if (kind === "strong") {
      const code = canonicalStrongCode(raw);
      if (code) filters.strongs.push(code.toUpperCase());
    } else if (kind === "version") {
      const v = resolveVersion(raw);
      if (v) filters.versions.push(v.code);
      else if (raw) filters.versions.push(raw.replace(/^@/, "").toUpperCase());
    }
    return " ";
  });
  const terms: string[] = [];
  for (const tok of rest.split(/\s+/)) {
    if (!tok) continue;
    if (tok.startsWith("#") && tok.length > 1) {
      filters.tags.push(tok.slice(1).toLowerCase());
      continue;
    }
    terms.push(normalizeQuery(tok));
  }
  filters.terms = terms.filter(Boolean);
  // Ref con espacios sin comillas: "ref:Gn 1:1" ya lo captura FILTER_RE.
  return { filters, terms: normalizeQuery(rest) };
}

function noteMatchesSearch(note: VaultNote, filters: VaultSearchFilters, links: VaultLink[]): boolean {
  for (const tag of filters.tags) {
    if (!note.tags.includes(tag)) return false;
  }
  if (filters.refs.length > 0) {
    const noteRef = note.ref ? parseRefTarget(note.ref) : null;
    const linkRefs = links
      .filter((l) => l.targetType === "ref")
      .map((l) => parseRefTarget(l.targetKey))
      .filter((r): r is ParsedRef => r !== null);
    for (const refFilter of filters.refs) {
      const wanted = parseRefTarget(refFilter);
      if (!wanted) {
        // Referencia no reconocida: trata el texto como término.
        if (!normalizeQuery(note.plainText).includes(normalizeQuery(refFilter))) return false;
        continue;
      }
      const exact = Boolean(noteRef && refsOverlap(noteRef, wanted));
      const linked = linkRefs.some((r) => refsOverlap(r, wanted));
      if (!exact && !linked) return false;
    }
  }
  for (const code of filters.strongs) {
    if (!links.some((l) => l.targetType === "strong" && l.targetKey.toUpperCase() === code)) return false;
  }
  for (const version of filters.versions) {
    if (!links.some((l) => l.targetType === "version" && l.targetKey.toUpperCase() === version)) return false;
  }
  if (filters.terms.length > 0) {
    const haystack = normalizeQuery(`${displayTitle(note)} ${note.ref || ""} ${note.plainText}`);
    for (const term of filters.terms) {
      if (!haystack.includes(term)) return false;
    }
  }
  return true;
}

/**
 * Busca notas del vault. Devuelve las primeras `limit` y el total para "Ver más".
 */
export function searchVaultNotes(query: string, limit = 20): VaultSearchResult {
  const { filters } = parseVaultSearch(query);
  const q = normalizeQuery(query);
  if (!q) {
    const all = listVaultNotes();
    return { results: all.slice(0, limit), total: all.length, filters };
  }
  const linksBySource = new Map<string, VaultLink[]>();
  for (const l of linksCache) {
    const list = linksBySource.get(l.sourceId);
    if (list) list.push(l);
    else linksBySource.set(l.sourceId, [l]);
  }
  const matched = listVaultNotes().filter((note) =>
    noteMatchesSearch(note, filters, linksBySource.get(note.id) || [])
  );
  return { results: matched.slice(0, limit), total: matched.length, filters };
}

/* ---------- Export / import .md ---------- */

/** Markdown exportable de una nota con frontmatter YAML (title, ref, tags). */
export function exportNoteMarkdown(note: VaultNote): string {
  return noteToMarkdown({
    title: displayTitle(note),
    bodyMd: note.bodyMd,
    ref: note.ref,
    tags: note.tags,
  });
}

/** Importa un .md (con o sin frontmatter) como nota nueva del vault. */
export async function importMarkdown(raw: string, fallbackTitle?: string): Promise<VaultNote> {
  const { frontmatter, body } = parseFrontmatter(raw);
  const title = (frontmatter.title || fallbackTitle || deriveTitle(body) || "Sin título").trim();
  const ref = (frontmatter.ref || "").trim();
  return saveVaultNoteNow({ title, ref: ref || undefined, bodyMd: body });
}

/** Crea una nota vacía y la guarda. */
export async function createVaultNote(init: VaultNoteInput = {}): Promise<VaultNote> {
  return saveVaultNoteNow({ title: init.title || "", ref: init.ref, bodyMd: init.bodyMd || "" });
}

/** Texto visible de un enlace (para depuración/etiquetas). */
export function linkLabel(linkType: VaultLinkType, key: string): string {
  return linkDisplayText({ raw: "", inner: key, embed: false, type: linkType, key });
}

export { formatRefLabel, refKey };
