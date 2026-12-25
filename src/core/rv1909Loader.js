// Versión JavaScript pura de src/core/rv1909Loader.ts.
// Se usa cuando se abre el proyecto directamente con python -m http.server
// (sin Vite, que es el que transpila TypeScript).

const RV1909_BASE = "/public/data/rv1909/spa";

function bookNameFromScope(scope) {
  return scope.replace(/\s+\d+:\d+$/, "").trim();
}

function chapterFromScope(scope) {
  const m = scope.match(/(\d+):(\d+)$/);
  return m ? parseInt(m[1], 10) : null;
}

async function loadRV1909Index() {
  const resp = await fetch(`${RV1909_BASE}/metadata.json`);
  if (!resp.ok) throw new Error(`HTTP ${resp.status} cargando metadata.json`);
  const metadata = await resp.json();

  const ingredients = metadata.scripture_burrito?.ingredients;
  if (!ingredients || typeof ingredients !== "object") {
    throw new Error("metadata.json no contiene scripture_burrito.ingredients");
  }

  const bookMap = new Map();

  for (const [file, info] of Object.entries(ingredients)) {
    if (!/^json\/\d+\.content\.json$/.test(file)) continue;

    const scopeObj = info.scope;
    if (!scopeObj || typeof scopeObj !== "object") continue;

    const scopeEntries = Object.values(scopeObj).flat();
    if (scopeEntries.length === 0) continue;

    const m = file.match(/^json\/(\d+)\.content\.json$/);
    const baseFile = m ? m[1] : file;
    const firstScope = scopeEntries[0];
    const bookName = bookNameFromScope(firstScope);

    let entry = bookMap.get(baseFile);
    if (!entry) {
      entry = { bookName, chapters: new Set() };
      bookMap.set(baseFile, entry);
    }

    for (const scope of scopeEntries) {
      const ch = chapterFromScope(scope);
      if (ch !== null) entry.chapters.add(ch);
    }
  }

  const entries = Array.from(bookMap.entries()).map(([file, data]) => ({
    file,
    bookName: data.bookName,
    chapters: Array.from(data.chapters).sort((a, b) => a - b),
  }));

  entries.sort((a, b) => {
    const na = parseInt(a.file.match(/\d+/)?.[0] ?? "0", 10);
    const nb = parseInt(b.file.match(/\d+/)?.[0] ?? "0", 10);
    return na - nb;
  });

  return entries;
}

function cleanContent(raw) {
  let text = String(raw ?? "");
  text = text.replace(/<[^>]*>/g, "");
  text = text.replace(/&nbsp;/g, " ");
  text = text.replace(/\{[^}]*}\s*/g, "");
  text = text.replace(/^\s*\d+\s+/, "");
  text = text.replace(/\s+/g, " ").trim();
  return text;
}

function parseIndexReference(ref) {
  const s = String(ref ?? "");
  const chapter = parseInt(s.slice(3, 6), 10) || 0;
  const verse = parseInt(s.slice(6, 9), 10) || 0;
  return { chapter, verse };
}

async function loadRV1909Book(file) {
  const resp = await fetch(`${RV1909_BASE}/json/${file}`);
  if (!resp.ok) throw new Error(`HTTP ${resp.status} cargando ${file}`);
  const verses = await resp.json();

  if (!Array.isArray(verses)) {
    throw new Error(`El contenido de ${file} no es un array`);
  }

  const chapterMap = new Map();
  let bookName = "";

  for (const v of verses) {
    const id = v.content_id || v.index_reference || `rv1909-${Math.random()}`;
    const ref = v.title || "";
    if (!bookName) bookName = bookNameFromScope(ref);

    const { chapter, verse: verseNum } = parseIndexReference(v.index_reference);
    const text = cleanContent(v.content);

    const segment = {
      id,
      ref,
      text,
      order: verseNum,
      number: verseNum,
    };

    const existing = chapterMap.get(chapter);
    if (existing) {
      existing.push(segment);
    } else {
      chapterMap.set(chapter, [segment]);
    }
  }

  for (const segs of chapterMap.values()) {
    segs.sort((a, b) => a.number - b.number);
  }

  const chapters = Array.from(chapterMap.entries())
    .map(([number, segments]) => ({ number, segments }))
    .sort((a, b) => a.number - b.number);

  return { file, bookName, chapters };
}

async function loadRV1909Chapter(bookFile, chapter) {
  const resp = await fetch(`${RV1909_BASE}/chapters/${bookFile}_${chapter}.json`);
  if (!resp.ok) throw new Error(`HTTP ${resp.status} cargando capítulo ${bookFile}_${chapter}`);
  const verses = await resp.json();
  if (!Array.isArray(verses)) throw new Error(`El contenido de ${bookFile}_${chapter} no es un array`);
  return verses;
}

async function loadRV1909Corpus() {
  return {
    id: "rv1909",
    title: "Reina Valera 1909",
    language: "es",
    documents: [],
  };
}

export { loadRV1909Index, loadRV1909Book, loadRV1909Chapter, loadRV1909Corpus };
