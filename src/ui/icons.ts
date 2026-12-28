/**
 * Iconos Material Symbols Rounded (Apache 2.0).
 * El sprite se importa con Vite (`?raw`) y se inyecta inline de forma síncrona:
 * no hay fetch, no hay 404 y funciona offline y en WebView.
 */
import sprite from "../../public/icons/material-symbols.svg?raw";

let spriteInjected = false;

function escapeAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function injectSprite(): void {
  if (spriteInjected || typeof document === "undefined") return;
  if (!document.body) {
    document.addEventListener("DOMContentLoaded", injectSprite, { once: true });
    return;
  }
  if (document.getElementById("ms-sprite")) {
    spriteInjected = true;
    return;
  }
  spriteInjected = true;
  // El sprite ya trae width/height 0 y position:absolute; nunca display:none
  // (display:none rompe <use> en varios motores WebView).
  document.body.insertAdjacentHTML("afterbegin", `<div id="ms-sprite" aria-hidden="true">${sprite}</div>`);
}

// Inyección al evaluar el módulo: los <use> estáticos del HTML ya resuelven.
injectSprite();

/** Compatibilidad con boot: el sprite ya está inline, no hay nada que esperar. */
export function ensureIconSprite(): Promise<void> {
  injectSprite();
  return Promise.resolve();
}

export interface IconOptions {
  size?: number;
  label?: string;
  className?: string;
}

/** SVG inline con `<use>` al sprite local. */
export function icon(name: string, opts: IconOptions = {}): string {
  const { size = 24, label, className } = opts;
  const safe = escapeAttr(name);
  const a11y = label ? `role="img" aria-label="${escapeAttr(label)}"` : `aria-hidden="true"`;
  const title = label ? `<title>${escapeAttr(label)}</title>` : "";
  // y="-960": el <symbol> tiene viewBox "0 -960 960 960"; sin el desplazamiento
  // el <use> pinta el glifo en y 0..960, fuera del viewBox, y el icono queda vacío.
  return `<svg class="ms${className ? ` ${className}` : ""}" xmlns="http://www.w3.org/2000/svg" viewBox="0 -960 960 960" width="${size}" height="${size}" fill="currentColor" ${a11y} focusable="false"><use href="#ms-${safe}" xlink:href="#ms-${safe}" y="-960"/>${title}</svg>`;
}
