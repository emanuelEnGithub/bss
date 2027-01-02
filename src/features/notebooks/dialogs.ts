/**
 * Capas flotantes de Notebooks: menús contextuales, diálogos y hojas modales.
 * Todo se dibuja dentro de `#nb-layer` (sobre la vista de Notebooks) con
 * scrim para cerrar al tocar fuera y pila para que Escape cierre la última.
 */
import { esc, escAttr } from "./dom.ts";
import { nbIcon } from "./icons.ts";

export interface MenuItem {
  label: string;
  icon?: string;
  hint?: string;
  danger?: boolean;
  disabled?: boolean;
  checked?: boolean;
  section?: string;
  action?: () => void;
}

export interface OpenMenuOptions {
  trigger: HTMLElement;
  items: MenuItem[];
  align?: "left" | "right" | "center";
  placement?: "bottom" | "top";
  className?: string;
  onClose?: () => void;
}

export interface OpenDialogOptions {
  title: string;
  bodyHtml: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  wide?: boolean;
  hideConfirm?: boolean;
  onConfirm?: (dialog: HTMLElement) => boolean | void | Promise<boolean | void>;
  onOpen?: (dialog: HTMLElement) => void;
  onCancel?: () => void;
}

export interface OpenSheetOptions {
  title?: string;
  subtitle?: string;
  html: string;
  size?: "auto" | "tall";
  onMount?: (sheet: HTMLElement) => void;
  onClose?: () => void;
}

interface LayerEntry {
  el: HTMLElement;
  close: () => void;
}

const layers: LayerEntry[] = [];
let toastTimer: ReturnType<typeof setTimeout> | null = null;
let keysBound = false;

function layerRoot(): HTMLElement {
  let root = document.getElementById("nb-layer");
  if (!root) {
    const view = document.getElementById("view-vault") || document.body;
    root = document.createElement("div");
    root.id = "nb-layer";
    root.className = "nb-layer";
    view.appendChild(root);
  }
  return root;
}

export function hasOpenLayer(): boolean {
  return layers.length > 0;
}

export function closeTopLayer(): boolean {
  const top = layers[layers.length - 1];
  if (!top) return false;
  top.close();
  return true;
}

export function closeAllLayers(): void {
  const stack = [...layers];
  for (const entry of stack) entry.close();
  layers.length = 0;
}

function pushLayer(entry: LayerEntry): void {
  layers.push(entry);
  layerRoot().appendChild(entry.el);
}

function removeLayer(entry: LayerEntry): void {
  const idx = layers.indexOf(entry);
  if (idx >= 0) layers.splice(idx, 1);
  entry.el.remove();
}

/** Escape cierra la última capa abierta (captura para no cerrar la vista). */
export function initNotebookLayers(): void {
  if (keysBound) return;
  keysBound = true;
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Escape" || layers.length === 0) return;
      e.preventDefault();
      e.stopPropagation();
      closeTopLayer();
    },
    true
  );
}

/* ---------- Menú contextual / popover ---------- */

export function openMenu(opts: OpenMenuOptions): void {
  const { trigger, items } = opts;
  const scrim = document.createElement("div");
  scrim.className = "nb-scrim";
  scrim.setAttribute("data-nb-layer-close", "1");
  const menu = document.createElement("div");
  menu.className = `nb-menu${opts.className ? ` ${opts.className}` : ""}`;
  menu.setAttribute("role", "menu");
  let lastSection = "";
  const parts: string[] = [];
  items.forEach((item, index) => {
    if (item.section && item.section !== lastSection) {
      lastSection = item.section;
      parts.push(`<div class="nb-menu-label">${esc(item.section)}</div>`);
    }
    parts.push(
      `<button type="button" class="nb-menu-item${item.danger ? " is-danger" : ""}${item.checked ? " is-checked" : ""}" role="menuitem" data-nb-menu-index="${index}" ${
        item.disabled ? "disabled" : ""
      }>${item.icon ? `<span class="nb-menu-ico">${nbIcon(item.icon, 18)}</span>` : ""}<span class="nb-menu-text">${esc(item.label)}${
        item.hint ? `<span class="nb-menu-hint">${esc(item.hint)}</span>` : ""
      }</span>${item.checked ? `<span class="nb-menu-check">${nbIcon("check", 16)}</span>` : ""}</button>`
    );
  });
  menu.innerHTML = parts.join("");

  const wrap = document.createElement("div");
  wrap.className = "nb-layer-wrap";
  wrap.appendChild(scrim);
  wrap.appendChild(menu);

  const close = () => {
    removeLayer(entry);
    opts.onClose?.();
  };
  const entry: LayerEntry = { el: wrap, close };

  wrap.addEventListener("click", (e) => {
    const target = e.target as Element;
    if (target.closest("[data-nb-layer-close]")) {
      close();
      return;
    }
    const btn = target.closest<HTMLElement>("[data-nb-menu-index]");
    if (!btn) return;
    const index = parseInt(btn.getAttribute("data-nb-menu-index") || "-1", 10);
    const item = items[index];
    if (!item || item.disabled) return;
    e.preventDefault();
    close();
    item.action?.();
  });

  pushLayer(entry);
  positionMenu(menu, trigger, opts);
}

function positionMenu(menu: HTMLElement, trigger: HTMLElement, opts: OpenMenuOptions): void {
  const margin = 8;
  const rect = trigger.getBoundingClientRect();
  const mw = menu.offsetWidth;
  const mh = menu.offsetHeight;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let top: number;
  if (opts.placement === "top") {
    top = rect.top - mh - 8;
    if (top < margin) top = Math.min(vh - mh - margin, rect.bottom + 8);
  } else {
    top = rect.bottom + 6;
    if (top + mh > vh - margin) {
      const above = rect.top - mh - 6;
      top = above >= margin ? above : Math.max(margin, vh - mh - margin);
    }
  }
  let left: number;
  if (opts.align === "right") left = rect.right - mw;
  else if (opts.align === "center") left = rect.left + rect.width / 2 - mw / 2;
  else left = rect.left;
  left = Math.max(margin, Math.min(vw - mw - margin, left));
  top = Math.max(margin, Math.min(vh - mh - margin, top));
  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(top)}px`;
}

/* ---------- Diálogo ---------- */

export function openDialog(opts: OpenDialogOptions): void {
  const scrim = document.createElement("div");
  scrim.className = "nb-scrim nb-scrim-dim";
  scrim.setAttribute("data-nb-layer-close", "1");
  const wrap = document.createElement("div");
  wrap.className = "nb-layer-wrap nb-dialog-wrap";
  wrap.innerHTML = `<div class="nb-dialog${opts.wide ? " nb-dialog-wide" : ""}" role="dialog" aria-modal="true" aria-label="${escAttr(
    opts.title
  )}">
    <h2 class="nb-dialog-title">${esc(opts.title)}</h2>
    <div class="nb-dialog-body">${opts.bodyHtml}</div>
    <div class="nb-dialog-error" hidden role="alert"></div>
    <div class="nb-dialog-actions">
      <button type="button" class="nb-pill-btn" data-nb-dialog-cancel>${esc(opts.cancelLabel || "Cancelar")}</button>
      ${
        opts.hideConfirm
          ? ""
          : `<button type="button" class="nb-pill-btn ${opts.danger ? "nb-pill-danger" : "nb-pill-primary"}" data-nb-dialog-confirm>${esc(
              opts.confirmLabel || "Aceptar"
            )}</button>`
      }
    </div>
  </div>`;
  wrap.appendChild(scrim);
  wrap.insertBefore(scrim, wrap.firstChild);
  const dialog = wrap.querySelector<HTMLElement>(".nb-dialog")!;
  const confirmBtn = wrap.querySelector<HTMLButtonElement>("[data-nb-dialog-confirm]");
  const cancelBtn = wrap.querySelector<HTMLButtonElement>("[data-nb-dialog-cancel]")!;
  const errorEl = wrap.querySelector<HTMLElement>(".nb-dialog-error")!;
  let busy = false;
  let closed = false;

  const close = () => {
    if (closed) return;
    closed = true;
    removeLayer(entry);
    opts.onCancel?.();
  };
  const entry: LayerEntry = { el: wrap, close };

  const submit = async () => {
    if (busy || !confirmBtn) return;
    busy = true;
    confirmBtn.disabled = true;
    errorEl.hidden = true;
    try {
      const result = await opts.onConfirm?.(dialog);
      if (result === false) {
        busy = false;
        confirmBtn.disabled = false;
        return;
      }
      if (!closed) {
        closed = true;
        removeLayer(entry);
      }
    } catch (err) {
      busy = false;
      confirmBtn.disabled = false;
      errorEl.textContent = err instanceof Error ? err.message : "No se pudo completar la acción.";
      errorEl.hidden = false;
    }
  };

  cancelBtn.addEventListener("click", () => close());
  confirmBtn?.addEventListener("click", () => void submit());
  wrap.addEventListener("click", (e) => {
    const target = e.target as Element;
    if (target.closest("[data-nb-dialog-cancel]") || target === scrim) close();
  });
  wrap.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !(e.target instanceof HTMLTextAreaElement) && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault();
      void submit();
    }
  });

  pushLayer(entry);
  opts.onOpen?.(dialog);
  const focusTarget =
    dialog.querySelector<HTMLElement>("input:not([type='hidden']), textarea, select") || confirmBtn || cancelBtn;
  window.setTimeout(() => {
    try {
      focusTarget.focus();
      if (focusTarget instanceof HTMLInputElement && focusTarget.type !== "checkbox" && focusTarget.type !== "radio") {
        focusTarget.select();
      }
    } catch {
      /* ignora */
    }
  }, 20);
}

/* ---------- Hoja modal (selector de versículo, referencias, etc.) ---------- */

export interface SheetHandle {
  el: HTMLElement;
  close: () => void;
}

export function openSheet(opts: OpenSheetOptions): SheetHandle {
  const scrim = document.createElement("div");
  scrim.className = "nb-scrim nb-scrim-dim";
  scrim.setAttribute("data-nb-layer-close", "1");
  const wrap = document.createElement("div");
  wrap.className = "nb-layer-wrap nb-sheet-wrap";
  wrap.innerHTML = `<div class="nb-sheet${opts.size === "tall" ? " nb-sheet-tall" : ""}" role="dialog" aria-modal="true" aria-label="${escAttr(
    opts.title || "Panel"
  )}">
    <div class="nb-sheet-head">
      <div class="nb-sheet-head-text">
        <h2 class="nb-sheet-title">${esc(opts.title || "")}</h2>
        ${opts.subtitle ? `<p class="nb-sheet-sub">${esc(opts.subtitle)}</p>` : ""}
      </div>
      <button type="button" class="nb-iconbtn" data-nb-sheet-close aria-label="Cerrar" title="Cerrar">${nbIcon("close", 20)}</button>
    </div>
    <div class="nb-sheet-body">${opts.html}</div>
  </div>`;
  wrap.insertBefore(scrim, wrap.firstChild);
  const sheet = wrap.querySelector<HTMLElement>(".nb-sheet")!;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    removeLayer(entry);
    opts.onClose?.();
  };
  const entry: LayerEntry = { el: wrap, close };
  wrap.addEventListener("click", (e) => {
    const target = e.target as Element;
    if (target.closest("[data-nb-sheet-close]") || target === scrim) close();
  });
  pushLayer(entry);
  opts.onMount?.(sheet);
  return { el: sheet, close };
}

/* ---------- Toast ---------- */

export function showToast(message: string, isError = false): void {
  let el = document.getElementById("vault-toast");
  if (!el) {
    const view = document.getElementById("view-vault") || document.body;
    el = document.createElement("div");
    el.id = "vault-toast";
    el.className = "vault-toast nb-toast";
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    el.hidden = true;
    view.appendChild(el);
  }
  el.textContent = message;
  el.classList.toggle("is-error", isError);
  el.hidden = false;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(
    () => {
      el!.hidden = true;
    },
    isError ? 4200 : 2400
  );
}
