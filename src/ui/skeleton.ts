/**
 * Skeleton de carga único para toda la app (Lectura, Buscador, hojas y versiones).
 * Usa las clases `.skeleton` / `.skeleton-line` de app.css y reserva dimensiones.
 */
export type SkeletonKind = "reading" | "list" | "sheet" | "search";

const WIDTHS = ["100%", "94%", "88%", "97%", "90%", "82%", "96%", "86%"];

export function skeletonHtml(kind: SkeletonKind = "sheet", lines?: number): string {
  const count = lines ?? (kind === "reading" ? 8 : kind === "search" ? 4 : kind === "list" ? 3 : 4);
  const rows = Array.from(
    { length: count },
    (_, i) => `<span class="skeleton-line" style="width:${WIDTHS[i % WIDTHS.length]}"></span>`
  ).join("");
  return `<div class="skeleton skeleton-${kind}" role="status" aria-label="Cargando">${rows}</div>`;
}
