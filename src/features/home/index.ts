import { onStatsChanged } from "../../core/readingStatsService.ts";
import { byId } from "../../app/data.ts";
import { showView } from "../../app/router.ts";
import { registerAction, registerGlobalTool, registerInit, registerView } from "../../app/registry.ts";
import { initDashboard, renderGreeting, renderResumeButton, renderStreakCard } from "./dashboard.ts";
import { initPaperReading, openPaperSheet, renderPaperBadge } from "./paper.ts";

/* ---------- HOME ---------- */

function renderHome(): void {
  renderGreeting();
  renderResumeButton();
  void renderStreakCard();
  renderPaperBadge();
}

function initHome(): void {
  initDashboard();
  initPaperReading();
  byId("home-paper-btn")?.addEventListener("click", () => openPaperSheet());
  onStatsChanged(() => {
    void renderStreakCard();
  });
}

export function register(): void {
  registerView({ id: "home", onShow: renderHome });
  registerAction("home:render", () => renderHome());
  registerGlobalTool({
    key: "estadisticas",
    label: "Estadísticas",
    short: "Actividad",
    ico: "bar_chart",
    open: () => showView("stats"),
  });
  registerInit(initHome);
}
