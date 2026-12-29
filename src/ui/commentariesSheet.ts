/**
 * Hoja de Comentarios históricos por temporadas.
 * Usa la hoja inferior existente (SheetHost) y los datos de src/core/commentaries.ts.
 *
 * Presentación:
 * - Por temporada (solo si tiene entradas para el versículo), autor como H2 y
 *   la obra/homilía como subtítulo dentro de un bloque colapsable por
 *   (era, autor, obra, ref). Cada fragmento se muestra con subtítulo discreto.
 * - Español por defecto; si el bloque solo tiene inglés, un único botón
 *   «Traducir todo el bloque» (caché en IndexedDB).
 */
import { escapeHtml } from "../core/tools.ts";
import { icon } from "./icons.ts";
import { skeletonHtml } from "./skeleton.ts";
import {
  loadCommentaryForVerse,
  loadCommentarySources,
  type CommentaryEraGroup,
} from "../core/commentaries.ts";
import {
  cachedTranslation,
  htmlToText,
  translateConfig,
  translateToSpanish,
} from "../core/translate.ts";
import {
  collectEntriesFromGroups,
  collectWorkViews,
  entryKey,
  renderCommentariesHtml,
  renderPendingNotesHtml,
  renderWorkGroupHtml,
  type CommentaryWorkView,
} from "../core/commentariesView.ts";
import type { SheetHost, VerseContext } from "./interlinearSheet.ts";

/** Aplica las traducciones ya guardadas en IndexedDB a los bloques sin español. */
async function applyCachedTranslations(groups: CommentaryEraGroup[]): Promise<void> {
  const jobs: Promise<void>[] = [];
  for (const entry of collectEntriesFromGroups(groups)) {
    if (entry.text_es) continue;
    jobs.push(
      cachedTranslation(entryKey(entry)).then((text) => {
        if (text) entry.text_es = text;
      })
    );
  }
  await Promise.all(jobs);
}

/** Reemplaza un bloque por su versión actualizada y conserva su estado abierto. */
function refreshWorkGroup(
  details: HTMLElement,
  work: CommentaryWorkView,
  showOriginal: boolean
): HTMLElement {
  const open = (details as HTMLDetailsElement).open;
  const wrapper = document.createElement("div");
  wrapper.innerHTML = renderWorkGroupHtml(work, { open, showOriginal });
  const next = wrapper.firstElementChild as HTMLElement;
  details.replaceWith(next);
  return next;
}

/** Traduce todos los fragmentos sin español de un bloque y actualiza la vista. */
async function handleTranslateBlock(
  button: HTMLElement,
  blocks: Map<string, CommentaryWorkView>
): Promise<void> {
  const workKey = button.getAttribute("data-work-key") || "";
  const work = blocks.get(workKey);
  const details = button.closest(".comm-work-group") as HTMLElement | null;
  if (!work || !details) return;

  if (!translateConfig()) {
    const actions = button.closest(".comm-entry-actions");
    if (actions) {
      actions.innerHTML = `<span class="comm-translate-note">Traducción no configurada.</span>`;
    }
    return;
  }

  button.textContent = "Traduciendo…";
  button.setAttribute("disabled", "disabled");

  let failed = false;
  const missing = work.entries.filter((entry) => !entry.text_es);
  for (const entry of missing) {
    try {
      const source = entry.text_en || htmlToText(entry.html || "");
      if (!source.trim()) continue;
      const key = entryKey(entry);
      const cached = await cachedTranslation(key);
      entry.text_es = cached || (await translateToSpanish(source, key));
    } catch {
      failed = true;
    }
  }

  const next = refreshWorkGroup(details, work, false);
  if (failed) {
    const retry = next.querySelector("[data-action='translate-block']") as HTMLButtonElement | null;
    if (retry) {
      retry.textContent = "No se pudo traducir · reintentar";
      retry.removeAttribute("disabled");
    }
  }
}

/** Alterna el bloque completo entre la traducción española y el original inglés. */
function handleToggleOriginal(details: HTMLElement, work: CommentaryWorkView): void {
  const button = details.querySelector("[data-action='toggle-original']");
  const showOriginal = (button?.textContent || "").trim() !== "Ver español";
  refreshWorkGroup(details, work, showOriginal);
}

/**
 * Abre la hoja "Comentarios — <ref>" para el versículo dado.
 * El token de la hoja invalida la carga si se cambia de versículo o se cierra la hoja.
 */
export async function openCommentariesSheet(host: SheetHost, ctx: VerseContext): Promise<void> {
  const title = `Comentarios — ${ctx.ref}`;
  let groups: CommentaryEraGroup[] = [];
  let blocks = new Map<string, CommentaryWorkView>();

  const backBtn = `<button type="button" class="lex-back" data-action="back">${icon("arrow_back", { size: 18 })}<span>Volver</span></button>`;

  const handler = (e: Event) => {
    const target = e.target as Element;
    if (target.closest("[data-action='back']")) {
      host.close?.();
      return;
    }
    if (target.closest("[data-action='retry']")) {
      void openCommentariesSheet(host, ctx);
      return;
    }
    const translateBtn = target.closest("[data-action='translate-block']");
    if (translateBtn) {
      void handleTranslateBlock(translateBtn as HTMLElement, blocks);
      return;
    }
    const toggleBtn = target.closest("[data-action='toggle-original']");
    if (toggleBtn) {
      const details = toggleBtn.closest(".comm-work-group") as HTMLElement | null;
      const work = blocks.get(toggleBtn.getAttribute("data-work-key") || "");
      if (details && work) handleToggleOriginal(details, work);
    }
  };

  const token = host.setSheet(title, skeletonHtml("list", 4), handler);

  try {
    const loaded = await loadCommentaryForVerse(ctx.bookFile, ctx.chapter, ctx.verse);
    if (host.token() !== token) return;
    const sources = await loadCommentarySources();
    if (host.token() !== token) return;
    groups = loaded;
    await applyCachedTranslations(groups);
    if (host.token() !== token) return;
    blocks = collectWorkViews(groups);

    if (blocks.size === 0) {
      host.setSheet(
        title,
        `${backBtn}<div class="sheet-state"><p class="sheet-placeholder">No hay comentarios disponibles para este pasaje.</p></div>${renderPendingNotesHtml(
          groups
        )}`,
        handler
      );
      return;
    }
    host.setSheet(title, `${backBtn}${renderCommentariesHtml(groups, sources)}`, handler);
  } catch (err) {
    if (host.token() !== token) return;
    host.setSheet(
      title,
      `<div class="sheet-state sheet-error">
        <p>No se pudieron cargar los comentarios.</p>
        <button type="button" class="action-pill action-primary" data-action="retry">Reintentar</button>
      </div>`,
      handler
    );
  }
}
