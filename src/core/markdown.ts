/**
 * Renderer Markdown mínimo y seguro para las introducciones de libros.
 * Soporta títulos, párrafos, listas, negritas, cursivas, código, enlaces, citas,
 * separadores e imágenes. Escapa todo el HTML de entrada antes de renderizar.
 */

export interface IntroImage {
  src: string;
  alt: string;
  caption?: string;
  credit?: string;
}

const ESC: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function esc(value: string): string {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ESC[ch]);
}

function safeUrl(raw: string): string {
  const url = String(raw || "").trim();
  if (!url) return "";
  if (/^(https?:)?\/\//i.test(url)) return url;
  if (/^\/(?!\/)/.test(url)) return url;
  if (/^\.{1,2}\//.test(url)) return url;
  if (/^[a-zA-Z0-9._-]+(\/|$)/.test(url) && !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url)) return url;
  return "";
}

function parseLink(raw: string, start: number): { text: string; url: string; end: number } | null {
  if (raw[start] !== "[") return null;
  const close = raw.indexOf("]", start + 1);
  if (close < 0 || raw[close + 1] !== "(") return null;
  const end = raw.indexOf(")", close + 2);
  if (end < 0) return null;
  const inside = raw.slice(close + 2, end).trim();
  const match = inside.match(/^(\S+)(?:\s+["'].*["'])?$/);
  if (!match) return null;
  return { text: raw.slice(start + 1, close), url: match[1], end: end + 1 };
}

function renderImage(src: string, alt: string, block: boolean): string {
  const safe = safeUrl(src);
  const cleanAlt = alt.trim() || "Imagen de introducción";
  if (!safe) {
    return `<div class="intro-img-placeholder" role="img" aria-label="${esc(cleanAlt)}">Imagen no disponible</div>`;
  }
  const img = `<img class="intro-img" src="${esc(safe)}" alt="${esc(cleanAlt)}" loading="lazy" decoding="async">`;
  if (!block) return img;
  return `<figure class="intro-figure">${img}<figcaption>${esc(cleanAlt)}</figcaption></figure>`;
}

function renderInline(raw: string): string {
  let out = "";
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i];

    if (ch === "!" && raw[i + 1] === "[") {
      const link = parseLink(raw, i + 1);
      if (link) {
        out += renderImage(link.url, link.text, false);
        i = link.end;
        continue;
      }
    }

    if (ch === "[") {
      const link = parseLink(raw, i);
      if (link) {
        const href = safeUrl(link.url);
        const label = renderInline(link.text);
        if (href) {
          out += `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
        } else {
          out += label;
        }
        i = link.end;
        continue;
      }
    }

    if (ch === "*" || ch === "_") {
      const double = raw[i + 1] === ch;
      const marker = double ? ch + ch : ch;
      const find = raw.indexOf(marker, i + marker.length);
      if (find > i + marker.length - 1) {
        const content = raw.slice(i + marker.length, find);
        if (content.trim()) {
          if (double) {
            out += `<strong>${renderInline(content)}</strong>`;
          } else if (!(ch === "_" && /\w/.test(raw[i - 1] || "") && /\w/.test(raw[i + 1] || ""))) {
            out += `<em>${renderInline(content)}</em>`;
          } else {
            out += esc(ch);
            i += 1;
            continue;
          }
          i = find + marker.length;
          continue;
        }
      }
    }

    if (ch === "`") {
      const end = raw.indexOf("`", i + 1);
      if (end > i + 1) {
        out += `<code>${esc(raw.slice(i + 1, end))}</code>`;
        i = end + 1;
        continue;
      }
    }

    out += esc(ch);
    i += 1;
  }
  return out;
}

function isBlockStart(text: string): boolean {
  return (
    /^#{1,6}\s+/.test(text) ||
    /^(-{3,}|\*{3,}|_{3,})$/.test(text) ||
    text.startsWith(">") ||
    /^[-*+]\s+/.test(text) ||
    /^\d+[.)]\s+/.test(text) ||
    /^!\[[^\]]*\]\([^)\s]+(?:\s+["'][^"']*["'])?\)$/.test(text)
  );
}

export function renderMarkdown(src: string): string {
  const lines = String(src || "").replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const text = lines[i].trim();
    if (!text) {
      i += 1;
      continue;
    }

    const heading = text.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      const level = heading[1].length;
      out.push(`<h${level} class="intro-h">${renderInline(heading[2])}</h${level}>`);
      i += 1;
      continue;
    }

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(text)) {
      out.push("<hr>");
      i += 1;
      continue;
    }

    if (text.startsWith(">")) {
      const quote: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quote.push(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      out.push(`<blockquote>${renderMarkdown(quote.join("\n"))}</blockquote>`);
      continue;
    }

    if (/^[-*+]\s+/.test(text)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*+]\s+/, ""));
        i += 1;
      }
      out.push(`<ul>${items.map((item) => `<li>${renderInline(item)}</li>`).join("")}</ul>`);
      continue;
    }

    if (/^\d+[.)]\s+/.test(text)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+[.)]\s+/, ""));
        i += 1;
      }
      out.push(`<ol>${items.map((item) => `<li>${renderInline(item)}</li>`).join("")}</ol>`);
      continue;
    }

    const imageOnly = text.match(/^!\[([^\]]*)\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)$/);
    if (imageOnly) {
      out.push(renderImage(imageOnly[2], imageOnly[1], true));
      i += 1;
      continue;
    }

    const paragraph: string[] = [];
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i].trim())) {
      paragraph.push(lines[i].trim());
      i += 1;
    }
    if (paragraph.length) {
      out.push(`<p>${paragraph.map(renderInline).join(" ")}</p>`);
    } else {
      i += 1;
    }
  }

  return out.join("\n");
}

export function renderIntroImages(images?: IntroImage[]): string {
  if (!Array.isArray(images) || images.length === 0) return "";
  return images
    .map((image) => {
      const src = safeUrl(image?.src || "");
      const alt = String(image?.alt || "").trim() || "Imagen de introducción";
      const caption = String(image?.caption || "").trim();
      const credit = String(image?.credit || "").trim();
      if (!src) {
        return `<div class="intro-img-placeholder" role="img" aria-label="${esc(alt)}">Imagen no disponible</div>`;
      }
      const figcaption = caption || credit
        ? `<figcaption>${esc(caption)}${caption && credit ? " · " : ""}<span class="intro-credit">${esc(credit)}</span></figcaption>`
        : "";
      return `<figure class="intro-figure">
        <img class="intro-img" src="${esc(src)}" alt="${esc(alt)}" loading="lazy" decoding="async">
        ${figcaption}
      </figure>`;
    })
    .join("\n");
}
