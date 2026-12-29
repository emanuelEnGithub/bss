import { m3Menu } from "../ui/menu.ts";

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
  ico?: string;
}

export type ActionFn = (...args: any[]) => any;

const views = new Map<string, ViewDef>();
const globalTools: GlobalToolDef[] = [];
const verseActions: VerseToolDef[] = [];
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

export function registerVerseAction(action: VerseToolDef): void {
  assertUnique(verseActions, action.id, "Acción de versículo");
  verseActions.push(action);
}

export function getVerseActions(): VerseToolDef[] {
  return verseActions.slice();
}

export function registerVerseTool(tool: VerseToolDef): void {
  assertUnique(verseTools, tool.id, "Herramienta de versículo");
  verseTools.push(tool);
}

export function getVerseTools(): VerseToolDef[] {
  return verseTools.slice();
}

function verseMenuItems(segmentId: string, includeActions: boolean) {
  const actions = includeActions
    ? verseActions.map((t) => ({
        label: t.label,
        iconName: t.ico || "chat_bubble",
        attrs: { "data-tool": t.id, "data-segment-id": segmentId },
      }))
    : [];
  const tools = verseTools.map((t, index) => ({
    label: t.label,
    iconName: t.ico || "tune",
    attrs: { "data-tool": t.id, "data-segment-id": segmentId },
    separatorBefore: index === 0 && actions.length > 0,
  }));
  return [...actions, ...tools];
}

/** Menú `+` del versículo seleccionado: solo las herramientas que no están como chips. */
export function renderVerseMenu(segmentId: string): string {
  return m3Menu(verseMenuItems(segmentId, false), { label: "Opciones del versículo" });
}

/** Herramientas del versículo para la hoja «Herramientas»: chips y menú `+` en orden de registro. */
export function renderVerseSheetMenu(segmentId: string): string {
  return m3Menu(verseMenuItems(segmentId, true), { label: "Herramientas del versículo" });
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
