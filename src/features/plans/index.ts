/**
 * Feature Planes de lectura: registra la vista "planes", las acciones
 * `plans:open` / `plans:render`, el cierre por atrás de sus sub-estados y
 * reenvía las mutaciones del store al bus como `plans:changed`.
 */
import { emit, on } from "../../app/bus.ts";
import { registerLayerCloser } from "../../app/history.ts";
import { registerAction, registerInit, registerView } from "../../app/registry.ts";
import { state } from "../../app/state.ts";
import { onPlansChanged } from "../../core/readingPlanStore.ts";
import {
  handlePlansBack,
  initPlansView,
  onPlansViewHide,
  onPlansViewShow,
  renderPlans,
  showPlans,
  type PlansOpenOptions,
} from "./view.ts";
import "./styles.css";

export function register(): void {
  registerView({ id: "planes", onShow: onPlansViewShow, onHide: onPlansViewHide });
  registerAction("plans:open", (opts?: string | PlansOpenOptions) => {
    if (typeof opts === "string") showPlans({ planId: opts });
    else showPlans(opts ?? {});
  });
  registerAction("plans:render", () => renderPlans());
  registerLayerCloser("plans", () => handlePlansBack());
  onPlansChanged(() => {
    emit("plans:changed");
    if (state.currentView === "planes") renderPlans();
  });
  on("view:changed", (payload) => {
    const evt = payload as { from?: string; to?: string } | undefined;
    if (evt?.from === "planes" && evt.to !== "planes") onPlansViewHide();
  });
  registerInit(initPlansView);
}
