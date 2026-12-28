/**
 * Iconos Material Symbols Rounded (Apache 2.0) desde el sprite local
 * `/icons/material-symbols.svg`. El sprite se inyecta una sola vez.
 */

const SPRITE_URL = "/icons/material-symbols.svg";
let spritePromise: Promise<void> | null = null;
let spriteInjected = false;

function escapeAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Inyecta el sprite (idempotente). No bloquea el render: si falla, no hay icono. */
export function ensureIconSprite(): Promise<void> {
  if (spritePromise) return spritePromise;
  spritePromise = fetch(SPRITE_URL)
    .then((res) => (res.ok ? res.text() : ""))
    .then((text) => {
      if (!text || spriteInjected) return;
      spriteInjected = true;
      document.body.insertAdjacentHTML(
        "afterbegin",
        `<div id="ms-sprite" aria-hidden="true" style="display:none">${text}</div>`
      );
    })
    .catch(() => {});
  return spritePromise;
}

export interface IconOptions {
  size?: number;
  fill?: number;
  weight?: number;
  opticalSize?: number;
  /** Si se pasa, el icono lleva aria-label y title (icono solo). */
  label?: string;
  className?: string;
}

/** SVG inline con `<use>` al sprite. `aria-hidden` si hay texto visible cerca. */
export function icon(name: string, opts: IconOptions = {}): string {
  const { size = 24, fill = 0, weight = 400, opticalSize = 24, label, className } = opts;
  const a11y = label ? `role="img" aria-label="${escapeAttr(label)}"` : `aria-hidden="true"`;
  const title = label ? `<title>${escapeAttr(label)}</title>` : "";
  return `<svg class="ms${className ? ` ${className}` : ""}" viewBox="0 -960 960 960" width="${size}" height="${size}" fill="currentColor" style="font-variation-settings:'FILL' ${fill},'wght' ${weight},'GRAD' 0,'opsz' ${opticalSize}" ${a11y} focusable="false"><use href="#ms-${escapeAttr(
    name
  )}"/>${title}</svg>`;
}
