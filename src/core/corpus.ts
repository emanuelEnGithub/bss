import type { Corpus, Document, Segment } from "./types";

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function requireString(
  obj: Record<string, unknown>,
  key: string,
  context: string
): string {
  const value = obj[key];
  if (typeof value !== "string") {
    throw new Error(
      `${context}: falta o es inválido "${key}" (se esperaba cadena)`
    );
  }
  return value;
}

function requireNumber(
  obj: Record<string, unknown>,
  key: string,
  context: string
): number {
  const value = obj[key];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(
      `${context}: falta o es inválido "${key}" (se esperaba número)`
    );
  }
  return value;
}

function requireArray(
  obj: Record<string, unknown>,
  key: string,
  context: string
): unknown[] {
  const value = obj[key];
  if (!Array.isArray(value)) {
    throw new Error(
      `${context}: falta o es inválido "${key}" (se esperaba arreglo)`
    );
  }
  return value;
}

export function loadCorpus(raw: unknown): Corpus {
  if (!isPlainObject(raw)) {
    throw new Error("loadCorpus: el cuerpo raíz debe ser un objeto JSON");
  }

  const id = requireString(raw, "id", "corpus");
  const title = requireString(raw, "title", "corpus");
  const language = requireString(raw, "language", "corpus");
  const documentsRaw = requireArray(raw, "documents", "corpus");

  const documents: Document[] = documentsRaw.map((docRaw, docIndex) => {
    const context = `documento[${docIndex}]`;
    if (!isPlainObject(docRaw)) {
      throw new Error(`${context}: debe ser un objeto`);
    }

    const docId = requireString(docRaw, "id", context);
    const docTitle = requireString(docRaw, "title", context);
    const segmentsRaw = requireArray(docRaw, "segments", context);

    const segments: Segment[] = segmentsRaw.map((segRaw, segIndex) => {
      const segContext = `${context}.segmento[${segIndex}]`;
      if (!isPlainObject(segRaw)) {
        throw new Error(`${segContext}: debe ser un objeto`);
      }
      return {
        id: requireString(segRaw, "id", segContext),
        ref: requireString(segRaw, "ref", segContext),
        text: requireString(segRaw, "text", segContext),
        order: requireNumber(segRaw, "order", segContext),
        number: requireNumber(segRaw, "number", segContext),
      };
    });

    return { id: docId, title: docTitle, segments };
  });

  return { id, title, language, documents };
}

export function getDocument(
  corpus: Corpus,
  documentId: string
): Document | undefined {
  return corpus.documents.find((d) => d.id === documentId);
}

export function getSegment(
  corpus: Corpus,
  segmentId: string
): Segment | undefined {
  for (const doc of corpus.documents) {
    const seg = doc.segments.find((s) => s.id === segmentId);
    if (seg) return seg;
  }
  return undefined;
}
