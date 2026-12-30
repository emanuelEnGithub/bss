import "./styles.css";
import { on } from "../../app/bus.ts";
import { layerStack } from "../../app/history.ts";
import { hasAction, registerAction, registerInit, registerView, runAction } from "../../app/registry.ts";
import { showView } from "../../app/router.ts";
import { state } from "../../app/state.ts";
import { onStatsChanged, scheduleStatsRefresh } from "../../core/readingStatsService.ts";
import { hideStatsView, initStatsView, refreshStatsView, showStatsView } from "./statsView.ts";

function openStatsView(): void {
  showView("stats");
}

function backFromStats(): void {
  if (layerStack.peek()?.layer === "view") {
    history.back();
    return;
  }
  showView("home");
}

export function register(): void {
  registerView({
    id: "stats",
    onShow: () => showStatsView(),
    onHide: () => hideStatsView(),
  });
  registerAction("stats:open", () => openStatsView());
  registerInit(() => {
    initStatsView({
      onBack: () => backFromStats(),
      onOpenPlans: () => {
        if (hasAction("plans:open")) runAction("plans:open");
      },
      canOpenPlans: () => hasAction("plans:open"),
    });
    on("reading:session-updated", () => scheduleStatsRefresh());
    on("plans:changed", () => scheduleStatsRefresh());
    on("view:changed", () => scheduleStatsRefresh());
    onStatsChanged(() => {
      if (state.currentView === "stats") void refreshStatsView();
    });
  });
}
