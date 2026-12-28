/**
 * Capa de presentación pura de los comentarios históricos.
 *
 * - Agrupa por (era, autor resuelto, obra, referencia) en bloques colapsables.
 * - Muestra primero el autor (H2) y después la obra/homilía como subtítulo.
 * - Oculta eras sin entradas para el versículo.
 * - Reconoce títulos de obra en `author` y los mapea al autor canónico (tabla UI).
 * - No modifica los JSON de datos.
 */
import type { CommentaryEntry, CommentaryEraGroup } from "./commentaries.ts";

export interface CommentaryWorkView {
  key: string;
  era: string;
  author: string;
  work: string;
  ref: string;
  entries: CommentaryEntry[];
}

export interface CommentaryAuthorView {
  name: string;
  works: CommentaryWorkView[];
  count: number;
}

export interface CommentaryEraView {
  era: string;
  name: string;
  authors: CommentaryAuthorView[];
}

export interface CommentaryFragmentView {
  entry: CommentaryEntry;
  key: string;
  subtitle: string;
  html: string;
}

export interface RenderWorkOptions {
  open?: boolean;
  showOriginal?: boolean;
}

/* ---------- Escape y utilidades ---------- */

export function escapeCommentHtml(str: string): string {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function normalizeKey(str: string): string {
  return String(str ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Texto plano → HTML simple (párrafos), sin estilos nuevos. */
export function plainTextToHtml(text: string): string {
  return String(text ?? "")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${escapeCommentHtml(p).replace(/\n/g, "<br>")}</p>`)
    .join("\n");
}

/* ---------- Autor canónico (tabla UI, sin tocar datos) ---------- */

const AUTHOR_BY_WORK: Array<[string, string]> = [
  ["the hexaemeron", "Basilio de Cesarea"],
  ["hexaemeron", "Basilio de Cesarea"],
  ["catena aurea", "Tomás de Aquino"],
  ["the great commentary", "Cornelio a Lapide"],
  ["gnomon of the new testament", "Johann Albrecht Bengel"],
  ["expositions on the book of psalms", "Agustín de Hipona"],
  ["lectures or tractates on the gospel according to st. john", "Agustín de Hipona"],
  ["homilies on", "Juan Crisóstomo"],
  ["morals on the book of job", "Gregorio Magno"],
  ["the treasury of david", "C. H. Spurgeon"],
  ["commentary on the gospel according to s. john", "Cirilo de Alejandría"],
  ["commentary upon the gospel according to s. luke", "Cirilo de Alejandría"],
  ["commentary on the gospel of john", "Orígenes"],
  ["commentary on the apocalypse of the blessed john", "Victorino de Pettau"],
  ["sermons on the song of songs", "Bernardo de Claraval"],
  ["a commentary on saint paul's epistle to the galatians", "Martín Lutero"],
  ["a commentary on the book of psalms", "Roberto Belarmino"],
  ["the face of the deep", "Christina G. Rossetti"],
  ["the gospel according to st. john", "B. F. Westcott"],
  ["expository thoughts on the gospels", "J. C. Ryle"],
  ["biblical commentary on the psalms", "Franz Delitzsch"],
  ["biblical commentary on the proverbs of solomon", "Franz Delitzsch"],
  ["an exposition of the book of proverbs", "Charles Bridges"],
  ["an exposition of the book of ecclesiastes", "Charles Bridges"],
  ["a commentary on the epistle to the romans", "Charles Hodge"],
  ["commentary on st. paul's epistle to the romans", "Frédéric Louis Godet"],
  ["notas a los santos evangelios", "Felipe Scío de San Miguel"],
  ["notas de la biblia de ginebra", "Teodoro de Beza"],
  ["comentarios sobre la biblia", "Juan Calvino"],
  ["notas sobre el nuevo testamento", "Albert Barnes"],
];

/** Deriva el autor desde el título de la obra usando la tabla UI. */
export function deriveAuthorFromWork(work: string): string {
  const full = normalizeKey(work);
  const base = normalizeKey(String(work ?? "").split("—")[0]);
  if (!full) return "";
  for (const [needle, author] of AUTHOR_BY_WORK) {
    if (full === needle || base === needle || full.startsWith(`${needle} `) || full.startsWith(`${needle}:`)) {
      return author;
    }
  }
  return "";
}

/** Heurística: el campo `author` parece el título de una obra y no una persona. */
export function looksLikeWorkTitle(author: string, work = ""): boolean {
  const raw = String(author ?? "").trim();
  if (!raw) return false;
  const norm = normalizeKey(raw);
  const workNorm = normalizeKey(String(work ?? "").split("—")[0]);
  if (workNorm && (norm === workNorm || normalizeKey(work).startsWith(norm))) return true;
  if (raw.includes("—")) return true;
  for (const [needle] of AUTHOR_BY_WORK) {
    if (norm === needle) return true;
  }
  return /^(the |a |an )?(commentary|comentario|homil|notes?|notas?|sermons?|catena|expositions?|lectures?|tractates?|biblical commentary|gnomon|morals on|the great commentary|the treasury)/i.test(
    raw
  );
}

/** Autor visible: persona canónica; si `author` es título, lo deriva de la obra. */
export function resolveAuthor(entry: Pick<CommentaryEntry, "author" | "work">): string {
  const raw = String(entry?.author ?? "").trim();
  const work = String(entry?.work ?? "").trim();
  if (looksLikeWorkTitle(raw, work)) {
    const byAuthor = deriveAuthorFromWork(raw);
    if (byAuthor) return byAuthor;
    const byWork = deriveAuthorFromWork(work);
    if (byWork) return byWork;
  }
  return raw || deriveAuthorFromWork(work) || "Autor desconocido";
}

/* ---------- Agrupación ---------- */

export function entryKey(entry: CommentaryEntry): string {
  return entry.key || `${entry.era}|${entry.author}|${entry.from}-${entry.to}`;
}

/**
 * Agrupa por era → autor → (obra, ref). Descarta eras y autores sin entradas.
 */
export function groupCommentaryViews(groups: CommentaryEraGroup[]): CommentaryEraView[] {
  const out: CommentaryEraView[] = [];
  for (const group of groups) {
    if (group.pending) continue;
    const authorMap = new Map<string, { view: CommentaryAuthorView; works: Map<string, CommentaryWorkView> }>();
    for (const authorGroup of group.authors || []) {
      for (const entry of authorGroup.entries || []) {
        if (!entry) continue;
        const authorName = resolveAuthor(entry);
        let bucket = authorMap.get(authorName);
        if (!bucket) {
          bucket = { view: { name: authorName, works: [], count: 0 }, works: new Map() };
          authorMap.set(authorName, bucket);
        }
        const work = String(entry.work ?? "").trim();
        const ref = String(entry.ref ?? "").trim();
        const key = `${group.era}|${authorName}|${work}|${ref}`;
        let workView = bucket.works.get(key);
        if (!workView) {
          workView = { key, era: group.era, author: authorName, work, ref, entries: [] };
          bucket.works.set(key, workView);
        }
        workView.entries.push(entry);
        bucket.view.count += 1;
      }
    }
    const authors = [...authorMap.values()]
      .map((b) => {
        b.view.works = [...b.works.values()].filter((w) => w.entries.length > 0);
        return b.view;
      })
      .filter((a) => a.works.length > 0);
    if (authors.length === 0) continue;
    out.push({ era: group.era, name: group.name, authors });
  }
  return out;
}

/** Todas las entradas agrupadas, para caché de traducción y mapas de la hoja. */
export function collectEntriesFromGroups(groups: CommentaryEraGroup[]): CommentaryEntry[] {
  const entries: CommentaryEntry[] = [];
  for (const group of groups) {
    for (const author of group.authors || []) {
      for (const entry of author.entries || []) if (entry) entries.push(entry);
    }
  }
  return entries;
}

/* ---------- Subtítulos internos de fragmentos ---------- */

function decodeEntities(str: string): string {
  return str
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

function stripTags(html: string): string {
  return html.replace(/<[^>]*>/g, "");
}

/** HTML original en inglés (o el que traiga el build). */
export function originalEntryHtml(entry: CommentaryEntry): string {
  if (entry.text_en) return plainTextToHtml(entry.text_en);
  return entry.html || "";
}

/**
 * Regla de traducción automática: hay original (`text_en`) y hay `text_es`.
 * Los JSON no traen un flag de traducción, así que esta combinación se marca
 * en la UI como traducción automática no revisada.
 */
export function isAutoTranslated(entry: CommentaryEntry): boolean {
  return Boolean(entry.text_en && entry.text_es);
}

/** HTML visible: español si existe; si no, el original. */
export function displayEntryHtml(entry: CommentaryEntry): string {
  if (entry.text_es) return plainTextToHtml(entry.text_es);
  return originalEntryHtml(entry);
}

interface LeadingHeading {
  line: string;
  restHtml: string;
}

function extractLeadingHeading(html: string): LeadingHeading | null {
  const match = html.match(/^\s*<(p|h[1-6]|div)(?:\s[^>]*)?>([\s\S]*?)<\/\1>\s*/i);
  if (!match) return null;
  const inner = match[2];
  if (/<br\s*\/?>|<\/(p|div|ul|ol|blockquote)>/i.test(inner)) return null;
  const line = decodeEntities(stripTags(inner)).replace(/\s+/g, " ").trim();
  if (!line || line.length > 140) return null;
  const restHtml = html.slice(match[0].length).trim();
  if (!restHtml) return null;
  return { line, restHtml };
}

function matchesWorkHeading(line: string, work: string): boolean {
  const normLine = normalizeKey(line);
  if (!normLine) return false;
  const parts = String(work ?? "").split("—");
  const suffix = parts.length > 1 ? parts.slice(1).join("—").trim() : "";
  if (suffix && normLine === normalizeKey(suffix)) return true;
  const base = parts[0].trim();
  if (base && normLine === normalizeKey(base)) return true;
  return (
    line.length <= 120 &&
    /^(homily|homilía|sermón|sermon|book|libro|chapter|capítulo|section|sección|narrative|part|parte|lecture|tractate|discurso|exposición|exposition|notes?|verses?)\b[\s.:0-9IVXLCDM-]/i.test(
      line
    )
  );
}

/**
 * Fragmentos de un bloque con subtítulo discreto ("Fragmento 1/3" + subtítulo
 * interno si existe) y sin repetir la línea de cabecera dentro del cuerpo.
 */
export function workFragments(entries: CommentaryEntry[], showOriginal = false): CommentaryFragmentView[] {
  const htmls = entries.map((e) => (showOriginal ? originalEntryHtml(e) : displayEntryHtml(e)));
  const candidates = htmls.map((h) => extractLeadingHeading(h));
  const lines = candidates.map((c) => (c ? normalizeKey(c.line) : ""));
  const sharedLine =
    entries.length > 1 && lines[0] && lines.every((l) => l === lines[0]) ? candidates[0]!.line : "";

  return entries.map((entry, index) => {
    const candidate = candidates[index];
    let heading = "";
    let html = htmls[index];
    if (candidate) {
      const matchesShared = !!sharedLine && normalizeKey(candidate.line) === normalizeKey(sharedLine);
      if (matchesShared || matchesWorkHeading(candidate.line, entry.work)) {
        heading = candidate.line;
        html = candidate.restHtml;
      }
    }
    const base = entries.length > 1 ? `Fragmento ${index + 1}/${entries.length}` : "";
    const subtitle = base ? (heading ? `${base} · ${heading}` : base) : heading;
    return { entry, key: entryKey(entry), subtitle, html };
  });
}

/* ---------- Render HTML ---------- */

function countLabel(n: number): string {
  return n === 1 ? "1 comentario" : `${n} comentarios`;
}

function workLangLabel(entries: CommentaryEntry[], showOriginal: boolean): string {
  if (showOriginal) return entries.some((e) => e.text_en || !e.text_es) ? "en inglés" : "";
  return entries.some((e) => !e.text_es) ? "en inglés" : "";
}

function workActionsHtml(workKey: string, entries: CommentaryEntry[], showOriginal: boolean): string {
  const missing = entries.some((e) => !e.text_es);
  const actions: string[] = [];
  if (missing && !showOriginal) {
    actions.push(
      `<button type="button" class="action-pill" data-action="translate-block" data-work-key="${escapeCommentHtml(
        workKey
      )}">Traducir todo el bloque</button>`
    );
  } else if (!missing && entries.some((e) => e.text_en)) {
    actions.push(
      `<button type="button" class="action-pill" data-action="toggle-original" data-work-key="${escapeCommentHtml(
        workKey
      )}">${showOriginal ? "Ver español" : "Ver original"}</button>`
    );
  }
  return actions.length ? `<div class="comm-entry-actions">${actions.join("")}</div>` : "";
}

export function renderWorkGroupHtml(work: CommentaryWorkView, options: RenderWorkOptions = {}): string {
  const showOriginal = !!options.showOriginal;
  const fragments = workFragments(work.entries, showOriginal);
  const lang = workLangLabel(work.entries, showOriginal);
  const metaParts: string[] = [];
  if (work.ref) metaParts.push(`<span class="comm-entry-ref">${escapeCommentHtml(work.ref)}</span>`);
  if (lang) metaParts.push(`<span class="comm-lang">${escapeCommentHtml(lang)}</span>`);
  if (work.entries.length > 1) metaParts.push(`${work.entries.length} fragmentos`);

  const body = fragments
    .map(
      (f) => `
              <article class="comm-entry comm-fragment" data-entry-key="${escapeCommentHtml(f.key)}">
                ${
                  f.subtitle
                    ? `<h3 class="comm-fragment-subtitle">${escapeCommentHtml(f.subtitle)}</h3>`
                    : ""
                }
                ${
                  !showOriginal && isAutoTranslated(f.entry)
                    ? `<span class="comm-auto-badge">Traducción automática no revisada</span>`
                    : ""
                }
                <div class="comm-html">${f.html}</div>
              </article>`
    )
    .join("");

  return `
          <details class="comm-work-group" data-work-key="${escapeCommentHtml(work.key)}"${
    options.open ? " open" : ""
  }>
            <summary>
              <span class="comm-work-title">${escapeCommentHtml(work.work || "Obra sin título")}</span>
              ${metaParts.length ? `<span class="comm-work-meta">${metaParts.join(" · ")}</span>` : ""}
            </summary>
            <div class="comm-work-body">
              ${body}
              ${workActionsHtml(work.key, work.entries, showOriginal)}
            </div>
          </details>`;
}

function pendingNoteHtml(groups: CommentaryEraGroup[]): string {
  const pending = groups.filter((g) => g.pending && g.authors.length === 0);
  if (pending.length === 0) return "";
  return pending
    .map(
      (g) =>
        `<p class="comm-pending"><span class="comm-pending-name">${escapeCommentHtml(g.name)}</span>: ${escapeCommentHtml(
          g.message || "En preparación"
        )}</p>`
    )
    .join("");
}

function sourcesHtml(sources: { id: string; name: string; license: string }[]): string {
  if (!sources.length) return "";
  return `<details class="comm-sources"><summary>Fuentes y licencias</summary><ul>${sources
    .map((s) => `<li>${escapeCommentHtml(s.name)} · ${escapeCommentHtml(s.license)}</li>`)
    .join("")}</ul><p>Las traducciones automáticas al español son asistidas y pueden contener errores.</p></details>`;
}

function renderEraViews(views: CommentaryEraView[]): string {
  let firstOpened = false;
  return views
    .map((era) => {
      const authors = era.authors
        .map((author) => {
          const works = author.works
            .map((work) => {
              const open = !firstOpened;
              if (open) firstOpened = true;
              return renderWorkGroupHtml(work, { open });
            })
            .join("");
          return `
        <section class="comm-author-block" data-author="${escapeCommentHtml(author.name)}">
          <div class="comm-author-head">
            <h2 class="comm-author-name">${escapeCommentHtml(author.name)}</h2>
            <span class="comm-author-count">${countLabel(author.count)}</span>
          </div>
          ${works}
        </section>`;
        })
        .join("");
      return `
      <section class="comm-era" aria-label="${escapeCommentHtml(era.name)}">
        <h1 class="comm-era-title">${escapeCommentHtml(era.name)}</h1>
        ${authors}
      </section>`;
    })
    .join("");
}

/** Renderiza la hoja completa: solo eras con entradas + aviso de pendientes + fuentes. */
export function renderCommentariesHtml(
  groups: CommentaryEraGroup[],
  sources: { id: string; name: string; license: string }[] = []
): string {
  const views = groupCommentaryViews(groups);
  const sections = renderEraViews(views);
  return `<div class="commentaries">${sections}${pendingNoteHtml(groups)}${sourcesHtml(sources)}</div>`;
}

/** Solo el aviso de temporadas pendientes (para estados vacíos). */
export function renderPendingNotesHtml(groups: CommentaryEraGroup[]): string {
  return pendingNoteHtml(groups);
}

/** Mapa clave de bloque → bloque, para traducir/alternar en la hoja. */
export function collectWorkViews(groups: CommentaryEraGroup[]): Map<string, CommentaryWorkView> {
  const map = new Map<string, CommentaryWorkView>();
  for (const era of groupCommentaryViews(groups)) {
    for (const author of era.authors) {
      for (const work of author.works) map.set(work.key, work);
    }
  }
  return map;
}
