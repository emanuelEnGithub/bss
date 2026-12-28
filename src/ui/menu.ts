/** Lista/menú M3 común: filas completas con icono, label y trailing. */
import { icon } from "./icons.ts";

export interface M3MenuItem {
  label: string;
  iconName?: string;
  /** Atributos data-* / aria-* del botón. */
  attrs?: Record<string, string>;
  selected?: boolean;
  /** Texto corto a la derecha (contador, atajo). */
  trailingText?: string;
  /** `check` si está seleccionado; `chevron` si abre algo. */
  chevron?: boolean;
  role?: "menuitem" | "menuitemradio";
  /** Separador antes de este ítem. */
  separatorBefore?: boolean;
}

export interface M3MenuOptions {
  label: string;
  className?: string;
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function itemHtml(item: M3MenuItem): string {
  const attrs = Object.entries(item.attrs || {})
    .map(([k, v]) => ` ${escapeAttr(k)}="${escapeAttr(v)}"`)
    .join("");
  const role = item.role || (item.selected !== undefined ? "menuitemradio" : "menuitem");
  const checked = role === "menuitemradio" ? ` aria-checked="${item.selected ? "true" : "false"}"` : "";
  const trailing = item.selected
    ? `<span class="m3-menu-trailing">${icon("check", { label: "Seleccionado" })}</span>`
    : item.chevron
      ? `<span class="m3-menu-trailing">${icon("chevron_right")}</span>`
      : item.trailingText
        ? `<span class="m3-menu-trailing m3-menu-count">${escapeAttr(item.trailingText)}</span>`
        : "";
  return `${item.separatorBefore ? '<div class="m3-menu-sep" role="separator"></div>' : ""}
    <button type="button" class="m3-menu-item${item.selected ? " selected" : ""}" role="${role}"${checked}${attrs}>
      ${item.iconName ? `<span class="m3-menu-ico">${icon(item.iconName)}</span>` : ""}
      <span class="m3-menu-label">${escapeAttr(item.label)}</span>
      ${trailing}
    </button>`;
}

export function m3Menu(items: M3MenuItem[], opts: M3MenuOptions): string {
  return `<div class="m3-menu${opts.className ? ` ${opts.className}` : ""}" role="menu" aria-label="${escapeAttr(
    opts.label
  )}">${items.map(itemHtml).join("")}</div>`;
}
