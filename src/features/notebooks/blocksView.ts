/**
 * Renderizadores de bloques de Notebooks (capa de vista).
 * Cada tipo conocido tiene su HTML editable; los tipos desconocidos se
 * muestran como bloque conservado para no perder datos de versiones futuras.
 */
import {
  bibleRefLabel,
  blockDefinition,
  escapeHtmlAttr,
  isKnownBlockType,
  sanitizeRichHtml,
} from "../../core/notebooks/blocks.ts";
import type {
  BibleRefBlock,
  ChecklistBlock,
  CommentaryBlock,
  ImageBlock,
  KnownBlockType,
  ListBlock,
  NotebookBlock,
  QuoteBlock,
  RichTextBlock,
  StrongWordBlock,
  SubtitleBlock,
  TitleBlock,
} from "../../core/notebooks/types.ts";
import { esc, escAttr } from "./dom.ts";
import { nbIcon } from "./icons.ts";

export function blockIconName(type: string): string {
  if (isKnownBlockType(type)) return blockDefinition(type).icon;
  return "dot";
}

export function blockLabel(type: string): string {
  if (isKnownBlockType(type)) return blockDefinition(type).label;
  return `Bloque ${type}`;
}

function formatBarHtml(): string {
  const btn = (cmd: string, icon: string, label: string) =>
    `<button type="button" class="nb-format-btn" data-nb-format="${cmd}" aria-label="${label}" title="${label}">${nbIcon(icon, 17)}</button>`;
  return `<div class="nb-format-bar" data-nb-format-bar hidden>
    ${btn("bold", "bold", "Negrita")}
    ${btn("italic", "italic", "Cursiva")}
    ${btn("underline", "underline", "Subrayado")}
    ${btn("strikeThrough", "strike", "Tachado")}
    <span class="nb-format-sep" aria-hidden="true"></span>
    ${btn("removeFormat", "clearFormat", "Quitar formato")}
  </div>`;
}

function renderTitle(block: TitleBlock): string {
  return `<textarea class="nb-input nb-title-input" data-nb-field="text" data-block-id="${escAttr(
    block.id
  )}" rows="1" placeholder="Título del cuaderno" aria-label="Título" spellcheck="true">${esc(block.text)}</textarea>`;
}

function renderSubtitle(block: SubtitleBlock): string {
  return `<textarea class="nb-input nb-subtitle-input" data-nb-field="text" data-block-id="${escAttr(
    block.id
  )}" rows="1" placeholder="Subtítulo" aria-label="Subtítulo" spellcheck="true">${esc(block.text)}</textarea>`;
}

function renderRichText(block: RichTextBlock): string {
  return `<div class="nb-rich-wrap">
    <div class="nb-richtext" contenteditable="true" data-nb-field="html" data-block-id="${escAttr(
      block.id
    )}" data-placeholder="Escribe algo…" role="textbox" aria-multiline="true" aria-label="Texto" spellcheck="true"></div>
    ${formatBarHtml()}
  </div>`;
}

function renderBibleRef(block: BibleRefBlock): string {
  const label = block.label || bibleRefLabel(block);
  const hasText = block.text.trim().length > 0;
  const action = (name: string, text: string, icon: string, primary = false) =>
    `<button type="button" class="nb-pill-btn${primary ? " nb-pill-primary" : ""} nb-verse-action" data-nb-verse-action="${name}" data-block-id="${escAttr(
      block.id
    )}">${nbIcon(icon, 15)}<span>${text}</span></button>`;
  return `<div class="nb-verse-card">
    <div class="nb-verse-head">
      <div class="nb-verse-heading">
        <span class="nb-verse-ref">${esc(label)}</span>
        <span class="nb-verse-version">${esc(block.versionId)}</span>
      </div>
      <button type="button" class="nb-verse-edit" data-nb-verse-edit="${escAttr(block.id)}" aria-label="Editar referencia" title="Editar referencia">${nbIcon(
        "edit",
        16
      )}</button>
    </div>
    ${
      hasText
        ? `<p class="nb-verse-text">${esc(block.text)}</p>`
        : `<p class="nb-verse-empty">Referencia sin texto. Abre el pasaje o edítala para añadir la traducción.</p>`
    }
    <div class="nb-verse-actions">
      ${action("open", "Abrir pasaje", "external", true)}
      ${action("xrefs", "Referencias", "link")}
      ${action("dictionary", "Diccionario", "dictionary")}
      ${action("strong", "Strong", "strong")}
      ${action("commentary", "Comentarios", "commentary")}
    </div>
  </div>`;
}

function renderQuote(block: QuoteBlock): string {
  return `<blockquote class="nb-quote">
    <textarea class="nb-input nb-quote-text" data-nb-field="text" data-block-id="${escAttr(
      block.id
    )}" rows="2" placeholder="Escribe una cita…" aria-label="Cita" spellcheck="true">${esc(block.text)}</textarea>
    <input class="nb-input nb-quote-source" type="text" data-nb-field="source" data-block-id="${escAttr(
      block.id
    )}" placeholder="Fuente (opcional)" aria-label="Fuente de la cita" value="${escAttr(block.source)}" spellcheck="false">
  </blockquote>`;
}

function renderImage(block: ImageBlock): string {
  if (!block.src) {
    return `<div class="nb-image-empty">
      <button type="button" class="nb-pill-btn" data-nb-image-pick="${escAttr(block.id)}">${nbIcon("image", 18)}<span>Elegir imagen</span></button>
      <span class="nb-image-hint">Desde este dispositivo</span>
    </div>`;
  }
  return `<figure class="nb-image">
    <img src="${escAttr(block.src)}" alt="${escAttr(block.alt || block.caption || "Imagen del cuaderno")}" loading="lazy" decoding="async">
    <figcaption class="nb-image-caption">
      <input class="nb-input" type="text" data-nb-field="caption" data-block-id="${escAttr(
        block.id
      )}" placeholder="Añadir pie de foto…" aria-label="Pie de foto" value="${escAttr(block.caption)}">
      <div class="nb-image-actions">
        <button type="button" class="nb-text-btn" data-nb-image-pick="${escAttr(block.id)}">Cambiar</button>
        <button type="button" class="nb-text-btn nb-text-danger" data-nb-image-remove="${escAttr(block.id)}">Quitar</button>
      </div>
    </figcaption>
  </figure>`;
}

function renderList(block: ListBlock): string {
  const rows = block.items
    .map(
      (item, index) => `<div class="nb-list-row">
        <span class="nb-list-marker" aria-hidden="true">${block.ordered ? `${index + 1}.` : "•"}</span>
        <input class="nb-input nb-list-item" type="text" data-nb-list-item="${index}" data-block-id="${escAttr(
          block.id
        )}" value="${escAttr(item)}" placeholder="Elemento" aria-label="Elemento ${index + 1}">
        <button type="button" class="nb-row-del" data-nb-list-del="${index}" data-block-id="${escAttr(
          block.id
        )}" aria-label="Quitar elemento" title="Quitar">${nbIcon("close", 15)}</button>
      </div>`
    )
    .join("");
  return `<div class="nb-list" data-ordered="${block.ordered ? "true" : "false"}">
    ${rows}
    <button type="button" class="nb-add-row" data-nb-list-add="${escAttr(block.id)}">${nbIcon("plus", 15)}<span>Añadir elemento</span></button>
  </div>`;
}

function renderChecklist(block: ChecklistBlock): string {
  const rows = block.items
    .map(
      (item, index) => `<div class="nb-check-row${item.checked ? " is-checked" : ""}">
        <label class="nb-check-box" title="Marcar">
          <input type="checkbox" data-nb-check="${index}" data-block-id="${escAttr(block.id)}" ${
            item.checked ? "checked" : ""
          } aria-label="Hecho: ${escAttr(item.text || `Tarea ${index + 1}`)}">
          <span class="nb-check-mark" aria-hidden="true">${nbIcon("check", 14)}</span>
        </label>
        <input class="nb-input nb-check-text" type="text" data-nb-check-item="${index}" data-block-id="${escAttr(
          block.id
        )}" value="${escAttr(item.text)}" placeholder="Tarea" aria-label="Tarea ${index + 1}">
        <button type="button" class="nb-row-del" data-nb-check-del="${index}" data-block-id="${escAttr(
          block.id
        )}" aria-label="Quitar tarea" title="Quitar">${nbIcon("close", 15)}</button>
      </div>`
    )
    .join("");
  return `<div class="nb-checklist">
    ${rows}
    <button type="button" class="nb-add-row" data-nb-check-add="${escAttr(block.id)}">${nbIcon("plus", 15)}<span>Añadir tarea</span></button>
  </div>`;
}

function renderSeparator(): string {
  return `<div class="nb-sep-wrap" role="separator"><hr class="nb-separator"></div>`;
}

function renderCommentary(block: CommentaryBlock): string {
  const meta = [block.work.trim(), block.ref.trim()].filter(Boolean).join(" · ");
  const body = sanitizeRichHtml(block.html);
  const action = (name: string, text: string, icon: string, primary = false) =>
    `<button type="button" class="nb-pill-btn${primary ? " nb-pill-primary" : ""} nb-verse-action" data-nb-verse-action="${name}" data-block-id="${escAttr(
      block.id
    )}">${nbIcon(icon, 15)}<span>${text}</span></button>`;
  return `<div class="nb-commentary-card">
    <div class="nb-verse-head">
      <div class="nb-verse-heading">
        <span class="nb-verse-ref">${esc(block.label)}</span>
        <span class="nb-verse-version">${esc(block.eraName || block.era || "Comentario")}</span>
      </div>
      <button type="button" class="nb-verse-edit" data-nb-commentary-edit="${escAttr(block.id)}" aria-label="Cambiar comentario" title="Cambiar comentario">${nbIcon(
        "edit",
        16
      )}</button>
    </div>
    <div class="nb-comm-meta"><strong>${esc(block.author || "Autor desconocido")}</strong>${meta ? `<span>${esc(meta)}</span>` : ""}</div>
    ${
      body
        ? `<div class="nb-comm-text nb-rich">${body}</div>`
        : `<p class="nb-verse-empty">Comentario sin texto.</p>`
    }
    <div class="nb-verse-actions">
      ${action("open", "Abrir pasaje", "external", true)}
      ${action("commentary", "Ver todos", "commentary")}
    </div>
  </div>`;
}

function renderStrongWord(block: StrongWordBlock): string {
  const wordBits = block.word ? `«${block.word}»${block.translitWord ? ` (${block.translitWord})` : ""}` : "";
  const meta = [wordBits, block.refLabel].filter(Boolean).join(" · ");
  const extra = [block.pos, block.morph, block.phonetic, block.origin].filter(Boolean).join(" · ");
  const action = (name: string, text: string, icon: string, primary = false) =>
    `<button type="button" class="nb-pill-btn${primary ? " nb-pill-primary" : ""} nb-verse-action" data-nb-verse-action="${name}" data-block-id="${escAttr(
      block.id
    )}">${nbIcon(icon, 15)}<span>${text}</span></button>`;
  return `<div class="nb-strong-card">
    <div class="nb-verse-head">
      <div class="nb-verse-heading">
        <span class="nb-strong-code">${esc(block.strongs || "Strong")}</span>
        <span class="nb-strong-lemma">${esc(block.lemma)}</span>
        ${block.translit ? `<span class="nb-strong-translit">${esc(block.translit)}</span>` : ""}
      </div>
      <button type="button" class="nb-verse-edit" data-nb-strong-edit="${escAttr(block.id)}" aria-label="Cambiar ficha Strong" title="Cambiar ficha Strong">${nbIcon(
        "edit",
        16
      )}</button>
    </div>
    ${block.gloss ? `<p class="nb-strong-gloss">${esc(block.gloss)}</p>` : ""}
    ${block.definition ? `<div class="nb-strong-def">${esc(block.definition)}</div>` : ""}
    ${extra ? `<p class="nb-strong-meta">${esc(extra)}</p>` : ""}
    ${meta ? `<p class="nb-strong-ref">${esc(meta)}</p>` : ""}
    <div class="nb-verse-actions">
      ${action("open", "Abrir pasaje", "external", true)}
      ${action("strong", "Ver en léxico", "strong")}
    </div>
  </div>`;
}

function renderUnknown(block: NotebookBlock): string {
  return `<div class="nb-unknown">
    <strong>${esc(blockLabel(block.type))}</strong>
    <span>Este bloque se conserva tal cual; su tipo no tiene editor en esta versión.</span>
  </div>`;
}

export function renderBlockBody(block: NotebookBlock): string {
  switch (block.type) {
    case "title":
      return renderTitle(block as TitleBlock);
    case "subtitle":
      return renderSubtitle(block as SubtitleBlock);
    case "richText":
      return renderRichText(block as RichTextBlock);
    case "bibleRef":
      return renderBibleRef(block as BibleRefBlock);
    case "quote":
      return renderQuote(block as QuoteBlock);
    case "image":
      return renderImage(block as ImageBlock);
    case "list":
      return renderList(block as ListBlock);
    case "checklist":
      return renderChecklist(block as ChecklistBlock);
    case "separator":
      return renderSeparator();
    case "commentary":
      return renderCommentary(block as CommentaryBlock);
    case "strongWord":
      return renderStrongWord(block as StrongWordBlock);
    default:
      return renderUnknown(block);
  }
}

export function renderBlockHtml(block: NotebookBlock): string {
  const type = escapeHtmlAttr(block.type);
  const id = escapeHtmlAttr(block.id);
  return `<div class="nb-block nb-block-${type}" data-block-id="${id}" data-block-type="${type}">
    <div class="nb-block-tools">
      <button type="button" class="nb-block-tool" data-nb-block-drag="${id}" aria-label="Reordenar bloque" title="Arrastra para reordenar">${nbIcon(
        "grip",
        18
      )}</button>
      <button type="button" class="nb-block-tool" data-nb-block-menu="${id}" aria-label="Opciones del bloque" title="Opciones">${nbIcon(
        "more",
        18
      )}</button>
    </div>
    <div class="nb-block-body">${renderBlockBody(block)}</div>
  </div>`;
}

/* ==========================================================================
   Modo lectura: bloques estáticos sin controles de edición
   ========================================================================== */

function readTitle(block: TitleBlock): string {
  const text = block.text.trim();
  return text ? `<h1 class="nb-read-title">${esc(block.text)}</h1>` : "";
}

function readSubtitle(block: SubtitleBlock): string {
  const text = block.text.trim();
  return text ? `<h2 class="nb-read-subtitle">${esc(block.text)}</h2>` : "";
}

function readRichText(block: RichTextBlock): string {
  const html = sanitizeRichHtml(block.html);
  return html.trim() ? `<div class="nb-read-richtext nb-rich">${html}</div>` : "";
}

function readBibleRef(block: BibleRefBlock): string {
  const label = block.label || bibleRefLabel(block);
  const hasText = block.text.trim().length > 0;
  const action = (name: string, text: string, icon: string, primary = false) =>
    `<button type="button" class="nb-pill-btn${primary ? " nb-pill-primary" : ""} nb-verse-action" data-nb-verse-action="${name}" data-block-id="${escAttr(
      block.id
    )}">${nbIcon(icon, 15)}<span>${text}</span></button>`;
  return `<div class="nb-verse-card nb-read-verse">
    <div class="nb-verse-head">
      <div class="nb-verse-heading">
        <span class="nb-verse-ref">${esc(label)}</span>
        <span class="nb-verse-version">${esc(block.versionId)}</span>
      </div>
    </div>
    ${
      hasText
        ? `<p class="nb-verse-text">${esc(block.text)}</p>`
        : `<p class="nb-verse-empty">Referencia sin texto de traducción.</p>`
    }
    <div class="nb-verse-actions">
      ${action("open", "Abrir pasaje", "external", true)}
      ${action("xrefs", "Referencias", "link")}
      ${action("dictionary", "Diccionario", "dictionary")}
      ${action("strong", "Strong", "strong")}
      ${action("commentary", "Comentarios", "commentary")}
    </div>
  </div>`;
}

function readQuote(block: QuoteBlock): string {
  const text = block.text.trim();
  const source = block.source.trim();
  if (!text && !source) return "";
  return `<blockquote class="nb-read-quote">
    ${text ? `<p class="nb-read-quote-text">${esc(block.text)}</p>` : ""}
    ${source ? `<cite class="nb-read-quote-source">${esc(block.source)}</cite>` : ""}
  </blockquote>`;
}

function readImage(block: ImageBlock): string {
  if (!block.src) return "";
  return `<figure class="nb-read-image">
    <img src="${escAttr(block.src)}" alt="${escAttr(block.alt || block.caption || "Imagen del cuaderno")}" loading="lazy" decoding="async">
    ${block.caption.trim() ? `<figcaption class="nb-read-image-caption">${esc(block.caption)}</figcaption>` : ""}
  </figure>`;
}

function readList(block: ListBlock): string {
  const items = block.items.filter((item) => item.trim().length > 0);
  if (!items.length) return "";
  const tag = block.ordered ? "ol" : "ul";
  return `<${tag} class="nb-read-list">${items.map((item) => `<li>${esc(item)}</li>`).join("")}</${tag}>`;
}

function readChecklist(block: ChecklistBlock): string {
  const items = block.items.filter((item) => item.text.trim().length > 0 || item.checked);
  if (!items.length) return "";
  const rows = items
    .map(
      (item) =>
        `<li class="nb-read-check${item.checked ? " is-checked" : ""}"><span class="nb-read-check-box" aria-hidden="true">${
          item.checked ? nbIcon("check", 13) : ""
        }</span><span class="nb-read-check-text">${esc(item.text)}</span></li>`
    )
    .join("");
  return `<ul class="nb-read-checklist" aria-label="Lista de tareas">${rows}</ul>`;
}

function readSeparator(): string {
  return `<hr class="nb-read-separator">`;
}

function readCommentary(block: CommentaryBlock): string {
  const meta = [block.work.trim(), block.ref.trim()].filter(Boolean).join(" · ");
  const body = sanitizeRichHtml(block.html);
  const action = (name: string, text: string, icon: string, primary = false) =>
    `<button type="button" class="nb-pill-btn${primary ? " nb-pill-primary" : ""} nb-verse-action" data-nb-verse-action="${name}" data-block-id="${escAttr(
      block.id
    )}">${nbIcon(icon, 15)}<span>${text}</span></button>`;
  return `<div class="nb-commentary-card nb-read-commentary">
    <div class="nb-verse-head">
      <div class="nb-verse-heading">
        <span class="nb-verse-ref">${esc(block.label)}</span>
        <span class="nb-verse-version">${esc(block.eraName || block.era || "Comentario")}</span>
      </div>
    </div>
    <div class="nb-comm-meta"><strong>${esc(block.author || "Autor desconocido")}</strong>${meta ? `<span>${esc(meta)}</span>` : ""}</div>
    ${
      body
        ? `<div class="nb-comm-text nb-rich">${body}</div>`
        : `<p class="nb-verse-empty">Comentario sin texto.</p>`
    }
    <div class="nb-verse-actions">
      ${action("open", "Abrir pasaje", "external", true)}
      ${action("commentary", "Ver todos", "commentary")}
    </div>
  </div>`;
}

function readStrongWord(block: StrongWordBlock): string {
  const wordBits = block.word ? `«${block.word}»${block.translitWord ? ` (${block.translitWord})` : ""}` : "";
  const meta = [wordBits, block.refLabel].filter(Boolean).join(" · ");
  const extra = [block.pos, block.morph, block.phonetic, block.origin].filter(Boolean).join(" · ");
  const action = (name: string, text: string, icon: string, primary = false) =>
    `<button type="button" class="nb-pill-btn${primary ? " nb-pill-primary" : ""} nb-verse-action" data-nb-verse-action="${name}" data-block-id="${escAttr(
      block.id
    )}">${nbIcon(icon, 15)}<span>${text}</span></button>`;
  return `<div class="nb-strong-card nb-read-strong">
    <div class="nb-verse-head">
      <div class="nb-verse-heading">
        <span class="nb-strong-code">${esc(block.strongs || "Strong")}</span>
        <span class="nb-strong-lemma">${esc(block.lemma)}</span>
        ${block.translit ? `<span class="nb-strong-translit">${esc(block.translit)}</span>` : ""}
      </div>
    </div>
    ${block.gloss ? `<p class="nb-strong-gloss">${esc(block.gloss)}</p>` : ""}
    ${block.definition ? `<div class="nb-strong-def">${esc(block.definition)}</div>` : ""}
    ${extra ? `<p class="nb-strong-meta">${esc(extra)}</p>` : ""}
    ${meta ? `<p class="nb-strong-ref">${esc(meta)}</p>` : ""}
    <div class="nb-verse-actions">
      ${action("open", "Abrir pasaje", "external", true)}
      ${action("strong", "Ver en léxico", "strong")}
    </div>
  </div>`;
}

function readUnknown(block: NotebookBlock): string {
  return `<div class="nb-unknown">
    <strong>${esc(blockLabel(block.type))}</strong>
    <span>Este bloque se conserva tal cual; su tipo no tiene visor en esta versión.</span>
  </div>`;
}

export function renderReadOnlyBlockBody(block: NotebookBlock): string {
  switch (block.type) {
    case "title":
      return readTitle(block as TitleBlock);
    case "subtitle":
      return readSubtitle(block as SubtitleBlock);
    case "richText":
      return readRichText(block as RichTextBlock);
    case "bibleRef":
      return readBibleRef(block as BibleRefBlock);
    case "quote":
      return readQuote(block as QuoteBlock);
    case "image":
      return readImage(block as ImageBlock);
    case "list":
      return readList(block as ListBlock);
    case "checklist":
      return readChecklist(block as ChecklistBlock);
    case "separator":
      return readSeparator();
    case "commentary":
      return readCommentary(block as CommentaryBlock);
    case "strongWord":
      return readStrongWord(block as StrongWordBlock);
    default:
      return readUnknown(block);
  }
}

/** Bloque en modo lectura: sin controles de edición ni barra de herramientas. */
export function renderReadOnlyBlockHtml(block: NotebookBlock): string {
  const body = renderReadOnlyBlockBody(block);
  if (!body) return "";
  const type = escapeHtmlAttr(block.type);
  const id = escapeHtmlAttr(block.id);
  return `<div class="nb-block nb-block-${type} nb-read-block" data-block-id="${id}" data-block-type="${type}">
    <div class="nb-block-body">${body}</div>
  </div>`;
}

/**
 * Bloques que no tienen botón propio en la barra inferior: solo estos se
 * ofrecen en «Otros bloques» para no duplicar accesos.
 */
export const OTHER_BLOCK_GROUPS: { title: string; types: KnownBlockType[] }[] = [
  { title: "Biblia", types: ["commentary", "strongWord"] },
];
