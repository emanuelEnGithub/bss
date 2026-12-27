import { emit } from "./bus.ts";
import { byId } from "./data.ts";
import { getView } from "./registry.ts";
import { closeSheet } from "./sheet.ts";
import { setCurrentView, setSelectedSegmentId, state, type ViewName } from "./state.ts";

/** Navegación entre vistas: alterna la clase `.active` y avisa a la vista entrante/saliente. */
export function showView(name: ViewName): void {
  const previous = state.currentView;
  if (previous === "vault" && name !== "vault") getView("vault")?.onHide?.();
  setCurrentView(name);
  document.querySelectorAll<HTMLElement>(".view").forEach((v) => v.classList.remove("active"));
  byId(`view-${name}`)?.classList.add("active");
  if (name !== "lectura") {
    closeSheet();
    setSelectedSegmentId(null);
  }
  getView(name)?.onShow?.();
  emit("view:changed", { from: previous, to: name });
}
