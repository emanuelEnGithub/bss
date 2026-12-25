/**
 * Hoja de Comentarios históricos por temporadas.
 * Usa la hoja inferior existente (SheetHost) y los datos de src/core/commentaries.ts.
 *
 * Estructura: por temporada <h1>, por autor <details>/<summary><h2>, y dentro el HTML
 * pre-renderizado de cada comentario. Solo el primer colapsable se abre por defecto.
 */
import { escapeHtml } from "../core/tools.ts";
import {
  loadCommentaryForVerse,
  type CommentaryEraGroup,
} from "../core/commentaries.ts";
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

function renderGroups(groups: CommentaryEraGroup[]): string {
  let firstOpened = false;
  const sections = groups
    .filter((g) => g.authors.length > 0)
    .map((g) => {
      const authors = g.authors
        .map((author) => {
          const open = !firstOpened;
          if (open) firstOpened = true;
          const entries = author.entries
            .map(
              (entry) => `
              <article class="comm-entry">
                <div class="comm-entry-meta">
                  <span class="comm-work">${escapeHtml(entry.work)}</span>
                  ${entry.ref ? ` · <span class="comm-entry-ref">${escapeHtml(entry.ref)}</span>` : ""}
                </div>
                <div class="comm-html">${entry.html}</div>
              </article>`
            )
            .join("");
          return `
          <details class="comm-author"${open ? " open" : ""}>
            <summary>
              <h2 class="comm-author-name">${escapeHtml(author.name)}</h2>
              <span class="comm-author-count">${countLabel(author.entries.length)}</span>
            </summary>
            <div class="comm-author-body">${entries}</div>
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

  return `<div class="commentaries">${sections}${pendingNoteHtml(groups)}</div>`;
}

/**
 * Abre la hoja "Comentarios — <ref>" para el versículo dado.
 * El token de la hoja invalida la carga si se cambia de versículo o se cierra la hoja.
 */
export async function openCommentariesSheet(host: SheetHost, ctx: VerseContext): Promise<void> {
  const title = `Comentarios — ${ctx.ref}`;
  const retryHandler = (e: Event) => {
    if ((e.target as Element).closest("[data-action='retry']")) void openCommentariesSheet(host, ctx);
  };
  const token = host.setSheet(title, `<div class="sheet-state">Cargando comentarios…</div>`, retryHandler);

  try {
    const groups = await loadCommentaryForVerse(ctx.bookFile, ctx.chapter, ctx.verse);
    if (host.token() !== token) return;

    const hasComments = groups.some((g) => g.authors.length > 0);
    if (!hasComments) {
      host.setSheet(
        title,
        `<div class="sheet-state"><p class="sheet-placeholder">No hay comentarios disponibles para este pasaje.</p></div>${pendingNoteHtml(
          groups
        )}`,
        retryHandler
      );
      return;
    }
    host.setSheet(title, renderGroups(groups), retryHandler);
  } catch (err) {
    if (host.token() !== token) return;
    host.setSheet(
      title,
      `<div class="sheet-state sheet-error">
        <p>No se pudieron cargar los comentarios: ${escapeHtml(errorText(err))}</p>
        <button type="button" class="action-pill action-primary" data-action="retry">Reintentar</button>
      </div>`,
      retryHandler
    );
  }
}
