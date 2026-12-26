/**
 * Hoja de Comentarios históricos por temporadas.
 * Usa la hoja inferior existente (SheetHost) y los datos de src/core/commentaries.ts.
 *
 * Estructura: por temporada <h1>, por autor <details>/<summary><h2>, y dentro el HTML
 * pre-renderizado de cada comentario. Solo el primer colapsable se abre por defecto.
 *
 * Idioma: el build ya entrega el español cuando la fuente es española o está en la caché
 * del pipeline. Si un bloque solo existe en inglés, se muestra el original con un botón
 * discreto «Traducir» que traduce solo ese bloque y lo guarda en IndexedDB.
 */
import { escapeHtml } from "../core/tools.ts";
import {
  loadCommentaryForVerse,
  loadCommentarySources,
  type CommentaryEntry,
  type CommentaryEraGroup,
} from "../core/commentaries.ts";
import {
  cachedTranslation,
  htmlToText,
  plainToHtml,
  translateConfig,
  translateToSpanish,
} from "../core/translate.ts";

/** HTML visible de la entrada: español si existe, si no el original en inglés. */
function displayHtml(entry: CommentaryEntry): string {
  return entry.text_es ? plainToHtml(entry.text_es) : entry.html || "";
}
import type { SheetHost, VerseContext } from "./interlinearSheet.ts";

function errorText(err: unknown): string {
  return String((err as Error)?.message || err);
}

function countLabel(n: number): string {
  return n === 1 ? "1 comentario" : `${n} comentarios`;
}

function pendingNoteHtml(groups: CommentaryEraGroup[]): string {
  const pending = groups.filter((g) => g.pending && g.authors.length === 0);
  if (pending.length === 0) return "";
  return pending
    .map(
      (g) =>
        `<p class="comm-pending"><span class="comm-pending-name">${escapeHtml(g.name)}</span>: ${escapeHtml(
          g.message || "En preparación"
        )}</p>`
    )
    .join("");
}

function entryKey(entry: CommentaryEntry): string {
  return entry.key || `${entry.era}|${entry.author}|${entry.from}-${entry.to}`;
}

function entryActionsHtml(entry: CommentaryEntry): string {
  const key = entryKey(entry);
  const actions: string[] = [];
  if (!entry.text_es) {
    actions.push(
      `<button type="button" class="action-pill" data-action="translate" data-entry-key="${escapeHtml(
        key
      )}">Traducir</button>`
    );
  } else if (entry.text_en) {
    actions.push(
      `<button type="button" class="action-pill" data-action="toggle-original" data-entry-key="${escapeHtml(
        key
      )}">Ver original</button>`
    );
  }
  return actions.length ? `<div class="comm-entry-actions">${actions.join("")}</div>` : "";
}

function renderEntries(entries: CommentaryEntry[]): string {
  return entries
    .map(
      (entry) => `
              <article class="comm-entry" data-entry-key="${escapeHtml(entryKey(entry))}">
                <div class="comm-entry-meta">
                  <span class="comm-work">${escapeHtml(entry.work)}</span>
                  ${entry.ref ? ` · <span class="comm-entry-ref">${escapeHtml(entry.ref)}</span>` : ""}
                  ${entry.text_es ? "" : ` · <span class="comm-entry-ref">en inglés</span>`}
                </div>
                <div class="comm-html">${displayHtml(entry)}</div>
                ${entryActionsHtml(entry)}
              </article>`
    )
    .join("");
}

function sourcesHtml(sources: { id: string; name: string; license: string }[]): string {
  if (!sources.length) return "";
  return `<details class="comm-sources"><summary>Fuentes y licencias</summary><ul>${sources
    .map((s) => `<li>${escapeHtml(s.name)} · ${escapeHtml(s.license)}</li>`)
    .join("")}</ul><p>Las traducciones automáticas al español son asistidas y pueden contener errores.</p></details>`;
}

function renderGroups(groups: CommentaryEraGroup[], sources: { id: string; name: string; license: string }[] = []): string {
  let firstOpened = false;
  const sections = groups
    .filter((g) => g.authors.length > 0)
    .map((g) => {
      const authors = g.authors
        .map((author) => {
          const open = !firstOpened;
          if (open) firstOpened = true;
          return `
          <details class="comm-author"${open ? " open" : ""}>
            <summary>
              <h2 class="comm-author-name">${escapeHtml(author.name)}</h2>
              <span class="comm-author-count">${countLabel(author.entries.length)}</span>
            </summary>
            <div class="comm-author-body">${renderEntries(author.entries)}</div>
          </details>`;
        })
        .join("");
      return `
      <section class="comm-era" aria-label="${escapeHtml(g.name)}">
        <h1 class="comm-era-title">${escapeHtml(g.name)}</h1>
        ${authors}
      </section>`;
    })
    .join("");

  return `<div class="commentaries">${sections}${pendingNoteHtml(groups)}${sourcesHtml(sources)}</div>`;
}

function collectEntries(groups: CommentaryEraGroup[]): Map<string, CommentaryEntry> {
  const map = new Map<string, CommentaryEntry>();
  for (const group of groups) {
    for (const author of group.authors) {
      for (const entry of author.entries) map.set(entryKey(entry), entry);
    }
  }
  return map;
}

/** Aplica las traducciones ya guardadas en IndexedDB a los bloques sin español. */
async function applyCachedTranslations(groups: CommentaryEraGroup[]): Promise<void> {
  const jobs: Promise<void>[] = [];
  for (const entry of collectEntries(groups).values()) {
    if (entry.text_es || !entry.key) continue;
    jobs.push(
      cachedTranslation(entry.key).then((text) => {
        if (!text) return;
        entry.text_es = text;
      })
    );
  }
  await Promise.all(jobs);
}

/**
 * Abre la hoja "Comentarios — <ref>" para el versículo dado.
 * El token de la hoja invalida la carga si se cambia de versículo o se cierra la hoja.
 */
export async function openCommentariesSheet(host: SheetHost, ctx: VerseContext): Promise<void> {
  const title = `Comentarios — ${ctx.ref}`;
  let groups: CommentaryEraGroup[] = [];
  let entriesByKey = new Map<string, CommentaryEntry>();

  const handler = (e: Event) => {
    const target = e.target as Element;
    if (target.closest("[data-action='retry']")) {
      void openCommentariesSheet(host, ctx);
      return;
    }
    const translateBtn = target.closest("[data-action='translate']");
    if (translateBtn) {
      void handleTranslate(translateBtn as HTMLElement, entriesByKey);
      return;
    }
    const toggleBtn = target.closest("[data-action='toggle-original']");
    if (toggleBtn) {
      handleToggleOriginal(toggleBtn as HTMLElement, entriesByKey);
    }
  };

  const token = host.setSheet(title, `<div class="sheet-state">Cargando comentarios…</div>`, handler);

  try {
    const loaded = await loadCommentaryForVerse(ctx.bookFile, ctx.chapter, ctx.verse);
    if (host.token() !== token) return;
    const sources = await loadCommentarySources();
    if (host.token() !== token) return;
    groups = loaded;
    await applyCachedTranslations(groups);
    if (host.token() !== token) return;
    entriesByKey = collectEntries(groups);

    const hasComments = groups.some((g) => g.authors.length > 0);
    if (!hasComments) {
      host.setSheet(
        title,
        `<div class="sheet-state"><p class="sheet-placeholder">No hay comentarios disponibles para este pasaje.</p></div>${pendingNoteHtml(
          groups
        )}`,
        handler
      );
      return;
    }
    host.setSheet(title, renderGroups(groups, sources), handler);
  } catch (err) {
    if (host.token() !== token) return;
    host.setSheet(
      title,
      `<div class="sheet-state sheet-error">
        <p>No se pudieron cargar los comentarios: ${escapeHtml(errorText(err))}</p>
        <button type="button" class="action-pill action-primary" data-action="retry">Reintentar</button>
      </div>`,
      handler
    );
  }
}

/** Traduce un solo bloque visible y lo cachea en IndexedDB. */
async function handleTranslate(button: HTMLElement, entriesByKey: Map<string, CommentaryEntry>): Promise<void> {
  const key = button.getAttribute("data-entry-key") || "";
  const entry = entriesByKey.get(key);
  const article = button.closest(".comm-entry") as HTMLElement | null;
  const htmlBox = article?.querySelector(".comm-html") as HTMLElement | null;
  if (!entry || !article || !htmlBox) return;

  if (!translateConfig()) {
    button.replaceWith(
      document.createTextNode("Traducción no configurada (BBS_TRANSLATE.baseUrl).")
    );
    return;
  }

  const source = entry.text_en || htmlToText(entry.html || "");
  button.textContent = "Traduciendo…";
  button.setAttribute("disabled", "disabled");

  try {
    const spanish = await translateToSpanish(source, entryKey(entry));
    entry.text_es = spanish;
    htmlBox.innerHTML = displayHtml(entry);
    const actions = article.querySelector(".comm-entry-actions");
    if (actions) actions.innerHTML = entryActionsHtml(entry).replace(/^<div class="comm-entry-actions">|<\/div>$/g, "");
    else button.remove();
    const langNote = article.querySelector(".comm-entry-meta span:last-child");
    if (langNote?.textContent === "en inglés") langNote.remove();
  } catch {
    button.textContent = "No se pudo traducir · reintentar";
    button.removeAttribute("disabled");
  }
}

/** Alterna entre la traducción española y el texto original inglés del bloque. */
function handleToggleOriginal(button: HTMLElement, entriesByKey: Map<string, CommentaryEntry>): void {
  const key = button.getAttribute("data-entry-key") || "";
  const entry = entriesByKey.get(key);
  const article = button.closest(".comm-entry") as HTMLElement | null;
  const htmlBox = article?.querySelector(".comm-html") as HTMLElement | null;
  if (!entry || !article || !htmlBox) return;

  const showOriginal = button.textContent !== "Ver español";
  htmlBox.innerHTML = showOriginal
    ? entry.text_en
      ? plainToHtml(entry.text_en)
      : entry.html || ""
    : displayHtml(entry);
  button.textContent = showOriginal ? "Ver español" : "Ver original";
}
