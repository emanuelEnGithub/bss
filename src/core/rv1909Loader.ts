import type { Corpus, Document, Segment } from "./types";

const RV1909_BASE = "/public/data/rv1909/spa";

export interface RVBookIndexEntry {
  file: string;
  bookName: string;
}

/**
 * Carga el índice de libros desde metadata.json.
 * Lee scripture_burrito.ingredients y devuelve un array ordenado por número de archivo.
 */
export async function loadRV1909Index(): Promise<RVBookIndexEntry[]> {
  const resp = await fetch(`${RV1909_BASE}/metadata.json`);
  if (!resp.ok) throw new Error(`HTTP ${resp.status} cargando metadata.json`);
  const metadata = await resp.json();

  const ingredients = metadata.scripture_burrito?.ingredients;
  if (!ingredients || typeof ingredients !== "object") {
    throw new Error("metadata.json no contiene scripture_burrito.ingredients");
  }

  const entries: RVBookIndexEntry[] = Object.entries(ingredients).map(
    ([file, info]) => {
      const scope: string[] = (info as any).scope?.[0] ?? "";
      // scope[0] es como "Génesis 1:1" o "1 Samuel 1:1"; quita " \d+:\d+$" para obtener el nombre del libro
      const bookName = String(scope).replace(/\s+\d+:\d+$/, "").trim();
      // file es como "json/01.content.json"; extraemos el nombre base "01.content.json"
      const baseFile = file.split("/").pop() ?? file;
      return { file: baseFile, bookName };
    }
  );

  // Ordenar por número de archivo (ej. 01, 02, ... 66)
  entries.sort((a, b) => {
    const na = parseInt(a.file.match(/\d+/)?.[0] ?? "0", 10);
    const nb = parseInt(b.file.match(/\d+/)?.[0] ?? "0", 10);
    return na - nb;
  });

  return entries;
}

/**
 * Carga un libro específico y lo transforma en un Document del modelo genérico.
 */
export async function loadRV1909Book(file: string): Promise<Document> {
  const resp = await fetch(`${RV1909_BASE}/json/${file}`);
  if (!resp.ok) throw new Error(`HTTP ${resp.status} cargando ${file}`);
  const verses = await resp.json();

  if (!Array.isArray(verses)) {
    throw new Error(`El contenido de ${file} no es un array`);
  }

  const segments: Segment[] = verses.map((v: any, idx: number) => {
    const id = v.content_id || v.index_reference || `rv1909-${idx + 1}`;
    const ref = v.title || "";
    // number: últimos 3 dígitos de index_reference como entero
    const indexRef = String(v.index_reference ?? "");
    const number = parseInt(indexRef.slice(-3), 10) || idx + 1;
    // text: limpiar contenido HTML y marcadores
    let text = String(v.content ?? "");
    text = text.replace(/<[^>]*>/g, ""); // quitar etiquetas HTML
    text = text.replace(/&nbsp;/g, " "); // quitar &nbsp;
    text = text.replace(/\{[^}]*}\s*/g, ""); // quitar marcadores ^{...}
    text = text.replace(/\s+/g, " ").trim(); // normalizar espacios

    return {
      id,
      ref,
      text,
      order: idx + 1,
      number,
    };
  });

  // Usar el ref del primer versículo como título del documento si no hay uno mejor
  const firstRef = verses[0]?.title || "";
  const bookName = firstRef.replace(/\s+\d+:\d+$/, "").trim();

  return {
    id: `rv1909-${file.replace(/\D/g, "")}`,
    title: bookName,
    segments,
  };
}

/**
 * Devuelve un Corpus vacío (los documentos se cargan bajo demanda).
 */
export async function loadRV1909Corpus(): Promise<Corpus> {
  return {
    id: "rv1909",
    title: "Reina Valera 1909",
    language: "es",
    documents: [],
  };
}
