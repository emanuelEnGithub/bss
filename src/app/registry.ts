import { escapeHtml } from "./data.ts";
import { icon } from "../ui/icons.ts";

/** Registro central de vistas, herramientas, acciones e inicializadores. */

export interface ViewDef {
  id: string;
  onShow?: () => void;
  onHide?: () => void;
}

export interface GlobalToolDef {
  key: string;
  label: string;
  short: string;
  ico: string;
  open: () => void;
}

export interface VerseToolDef {
  id: string;
  label: string;
  ico: string;
}

export type ActionFn = (...args: any[]) => any;

const views = new Map<string, ViewDef>();
const globalTools: GlobalToolDef[] = [];
const verseTools: VerseToolDef[] = [];
const actions = new Map<string, ActionFn>();
const inits: (() => void)[] = [];

function assertUnique(list: { key?: string; id?: string }[], value: string, kind: string): void {
  if (list.some((item) => (item.key ?? item.id) === value)) {
    throw new Error(`${kind} duplicado: ${value}`);
  }
}

export function registerView(view: ViewDef): void {
  if (views.has(view.id)) throw new Error(`Vista duplicada: ${view.id}`);
  views.set(view.id, view);
}

export function getView(id: string): ViewDef | undefined {
  return views.get(id);
}

export function registerGlobalTool(tool: GlobalToolDef): void {
  assertUnique(globalTools, tool.key, "Global tool");
  globalTools.push(tool);
}

export function getGlobalTools(): GlobalToolDef[] {
  return globalTools.slice();
}

export function registerVerseTool(tool: VerseToolDef): void {
  assertUnique(verseTools, tool.id, "Herramienta de versículo");
  verseTools.push(tool);
}

export function getVerseTools(): VerseToolDef[] {
  return verseTools.slice();
}

/** Fila de herramientas del versículo: botones redondos solo con icono M3 (sin texto). */
export function renderVerseToolbar(segmentId: string): string {
  const sid = escapeHtml(segmentId);
  const items = verseTools
    .map(
      (t) =>
        `<button type="button" class="verse-tool-btn" data-action="tool" data-tool="${escapeHtml(
          t.id
        )}" data-segment-id="${sid}" aria-label="${escapeHtml(t.label)}" title="${escapeHtml(
          t.label
        )}">${icon(t.ico, { label: t.label })}</button>`
    )
    .join("");
  return `<div class="verse-tools" role="group" aria-label="Herramientas del versículo">${items}</div>`;
}

export function registerAction(name: string, fn: ActionFn): void {
  if (actions.has(name)) throw new Error(`Acción duplicada: ${name}`);
  actions.set(name, fn);
}

export function hasAction(name: string): boolean {
  return actions.has(name);
}

export function runAction<T = unknown>(name: string, ...args: any[]): T {
  const fn = actions.get(name);
  if (!fn) {
    console.error(`Acción no registrada: ${name}`);
    return undefined as T;
  }
  return fn(...args) as T;
}

export function registerInit(fn: () => void): void {
  inits.push(fn);
}

export function runInits(): void {
  for (const fn of inits) fn();
}
