/**
 * Catálogo de Recursos de BSS: exactamente las seis categorías del diseño.
 * Cada recurso declara la acción de módulo que lo abrirá cuando exista.
 */
export interface ResourceDef {
  id: string;
  name: string;
  icon: string;
  description: string;
  moduleAction: string;
}

export const RESOURCES: readonly ResourceDef[] = [
  {
    id: "teologia-sistematica",
    name: "Teología Sistemática",
    icon: "history_edu",
    description: "Estudio ordenado de las doctrinas cristianas.",
    moduleAction: "module:teologia-sistematica",
  },
  {
    id: "apologetica",
    name: "Apologética",
    icon: "shield_cross",
    description: "Defensa razonada de la fe.",
    moduleAction: "module:apologetica",
  },
  {
    id: "mapas",
    name: "Mapas",
    icon: "map",
    description: "Geografía bíblica y recorridos.",
    moduleAction: "module:mapas",
  },
  {
    id: "libros",
    name: "Libros",
    icon: "auto_stories",
    description: "Obras y lecturas de apoyo.",
    moduleAction: "module:libros",
  },
  {
    id: "linea-de-tiempo",
    name: "Línea de tiempo",
    icon: "timeline_clock",
    description: "Cronología de la historia bíblica.",
    moduleAction: "module:linea-de-tiempo",
  },
  {
    id: "videos",
    name: "Vídeos",
    icon: "smart_display",
    description: "Contenido audiovisual de estudio.",
    moduleAction: "module:videos",
  },
];

export function resourceById(id: string): ResourceDef | undefined {
  return RESOURCES.find((resource) => resource.id === id);
}
