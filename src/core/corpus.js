// Versión JavaScript pura de src/core/corpus.ts.
// Se usa cuando se abre el proyecto directamente con python -m http.server
// (sin Vite, que es el que transpila TypeScript).

function isPlainObject(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function requireString(obj, key, context) {
  const value = obj[key];
  if (typeof value !== "string") {
    throw new Error(
      `${context}: falta o es inválido "${key}" (se esperaba cadena)`
    );
  }
  return value;
}

function requireNumber(obj, key, context) {
  const value = obj[key];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(
      `${context}: falta o es inválido "${key}" (se esperaba número)`
    );
  }
  return value;
}

function requireArray(obj, key, context) {
  const value = obj[key];
  if (!Array.isArray(value)) {
    throw new Error(
      `${context}: falta o es inválido "${key}" (se esperaba arreglo)`
    );
  }
  return value;
}

export function loadCorpus(raw) {
  if (!isPlainObject(raw)) {
    throw new Error("loadCorpus: el cuerpo raíz debe ser un objeto JSON");
  }

  const id = requireString(raw, "id", "corpus");
  const title = requireString(raw, "title", "corpus");
  const language = requireString(raw, "language", "corpus");
  const documentsRaw = requireArray(raw, "documents", "corpus");

  const documents = documentsRaw.map((docRaw, docIndex) => {
    const context = `documento[${docIndex}]`;
    if (!isPlainObject(docRaw)) {
      throw new Error(`${context}: debe ser un objeto`);
    }

    const docId = requireString(docRaw, "id", context);
    const docTitle = requireString(docRaw, "title", context);
    const segmentsRaw = requireArray(docRaw, "segments", context);

    const segments = segmentsRaw.map((segRaw, segIndex) => {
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

export function getDocument(corpus, documentId) {
  return corpus.documents.find((d) => d.id === documentId);
}

export function getSegment(corpus, segmentId) {
  for (const doc of corpus.documents) {
    const seg = doc.segments.find((s) => s.id === segmentId);
    if (seg) return seg;
  }
  return undefined;
}
