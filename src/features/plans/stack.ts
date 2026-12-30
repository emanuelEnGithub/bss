/**
 * Pila interna de la vista Planes (lista → detalle) sincronizada con la pila
 * de capas de la app: cada sub-estado apila una capa "plans" para que el botón
 * atrás cierre primero el detalle y después vuelva a la vista anterior.
 */
import { closeLayerFromUi, layerStack, pushLayer } from "../../app/history.ts";

export type PlanSection = "readings" | "calendar";

export type PlansRoute =
  | { name: "list" }
  | { name: "detail"; planId: string; section: PlanSection };

const routeStack: PlansRoute[] = [{ name: "list" }];

export function currentRoute(): PlansRoute {
  return routeStack[routeStack.length - 1];
}

export function routeDepth(): number {
  return routeStack.length;
}

export function pushRoute(route: PlansRoute): void {
  routeStack.push(route);
  pushLayer("plans", route.name === "detail" ? `detail:${route.planId}` : "list");
}

export function popRoute(): void {
  if (routeStack.length > 1) routeStack.pop();
}

export function replaceTopRoute(route: PlansRoute): void {
  routeStack[routeStack.length - 1] = route;
}

export function resetRoutes(): void {
  routeStack.length = 0;
  routeStack.push({ name: "list" });
}

/** Cierra las capas internas de Planes que sigan en la pila (antes de cambiar de vista). */
export function unwindPlansLayers(): void {
  while (layerStack.peek()?.layer === "plans") {
    closeLayerFromUi("plans");
    if (routeStack.length > 1) routeStack.pop();
  }
}

/* ---------- Puente entre hojas y vista (sin imports circulares) ---------- */

export interface PlansViewHandlers {
  refresh: () => void;
  openDetail: (planId: string, section?: PlanSection) => void;
}

let viewHandlers: PlansViewHandlers | null = null;

export function bindPlansView(handlers: PlansViewHandlers): void {
  viewHandlers = handlers;
}

export function refreshPlansView(): void {
  viewHandlers?.refresh();
}

export function openPlanDetailFromSheet(planId: string, section: PlanSection = "readings"): void {
  viewHandlers?.openDetail(planId, section);
}
