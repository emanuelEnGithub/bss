import "./styles.css";
import { byId, escapeHtml } from "../../app/data.ts";
import { registerAction, registerInit, registerView, runAction, hasAction } from "../../app/registry.ts";
import { showView } from "../../app/router.ts";
import { openSheetView } from "../../app/sheet.ts";
import { RESOURCES, resourceById, type ResourceDef } from "../../core/resources.ts";
import { icon } from "../../ui/icons.ts";

function renderGrid(): void {
  const grid = byId("recursos-grid");
  if (!grid) return;
  grid.innerHTML = RESOURCES.map(
    (r) => `<button type="button" class="resource-card" role="listitem" data-resource="${escapeHtml(r.id)}" aria-label="${escapeHtml(r.name)}">
      <span class="resource-art" aria-hidden="true">${icon(r.icon, { size: 62, className: "resource-ico" })}</span>
      <span class="resource-name">${escapeHtml(r.name)}</span>
    </button>`
  ).join("");
}

function openUnavailableSheet(resource: ResourceDef): void {
  openSheetView(
    resource.name,
    `<div class="resource-soon" role="status">
      <span class="soon-badge">Próximamente</span>
      <p class="sheet-placeholder">${escapeHtml(resource.description)}</p>
      <p class="sheet-placeholder">El módulo de ${escapeHtml(resource.name)} aún no está disponible en esta versión.</p>
    </div>`
  );
}

function openResource(id: string): void {
  const resource = resourceById(id);
  if (!resource) return;
  if (resource.moduleAction && hasAction(resource.moduleAction)) {
    void runAction(resource.moduleAction);
    return;
  }
  openUnavailableSheet(resource);
}

function openStats(): void {
  showView("recursos");
  if (hasAction("stats:open")) runAction("stats:open");
  else showView("stats");
}

export function register(): void {
  registerView({ id: "recursos" });
  registerAction("resources:open", (id: string) => openResource(String(id ?? "")));
  registerAction("resources:openStats", () => openStats());
  registerAction("resources:render", () => renderGrid());
  registerInit(() => {
    renderGrid();
    byId("recursos-home-btn")?.addEventListener("click", () => showView("home"));
    byId("recursos-search-btn")?.addEventListener("click", () => runAction("search:open", "recursos"));
    byId("recursos-stats-btn")?.addEventListener("click", () => openStats());
    byId("recursos-grid")?.addEventListener("click", (e) => {
      const card = (e.target as Element).closest<HTMLElement>("[data-resource]");
      if (!card) return;
      const id = card.getAttribute("data-resource");
      if (id) openResource(id);
    });
  });
}
