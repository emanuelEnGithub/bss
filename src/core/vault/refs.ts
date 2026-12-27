/**
 * Referencias bíblicas para el vault: nombres de libros, abreviaturas españolas,
 * parseo de destinos de wikilink ([[Gn 1:1]], [[Gn 1]], [[Génesis 1:1]]) y
 * versiones de la Biblia disponibles en la app.
 */

export interface BookDef {
  /** Archivo de libro RV1909: "01".."66". */
  file: string;
  /** Nombre completo en español. */
  name: string;
  /** Abreviatura canónica que se inserta en los wikilinks. */
  abbr: string;
  /** Abreviaturas y alias aceptados (además de name y abbr). */
  aliases: string[];
}

export const BOOKS: BookDef[] = [
  { file: "01", name: "Génesis", abbr: "Gn", aliases: ["Gen", "Gé", "Ge"] },
  { file: "02", name: "Éxodo", abbr: "Ex", aliases: ["Éx", "Exo"] },
  { file: "03", name: "Levítico", abbr: "Lv", aliases: ["Lev", "Le"] },
  { file: "04", name: "Números", abbr: "Nm", aliases: ["Núm", "Num", "Nu"] },
  { file: "05", name: "Deuteronomio", abbr: "Dt", aliases: ["Deut", "Deu"] },
  { file: "06", name: "Josué", abbr: "Jos", aliases: ["Josue"] },
  { file: "07", name: "Jueces", abbr: "Jue", aliases: ["Jc", "Jue"] },
  { file: "08", name: "Rut", abbr: "Rt", aliases: ["Ru"] },
  { file: "09", name: "1 Samuel", abbr: "1S", aliases: ["1 Sam", "1Sm", "1Sa"] },
  { file: "10", name: "2 Samuel", abbr: "2S", aliases: ["2 Sam", "2Sm", "2Sa"] },
  { file: "11", name: "1 Reyes", abbr: "1R", aliases: ["1 Re", "1Re", "1Ki"] },
  { file: "12", name: "2 Reyes", abbr: "2R", aliases: ["2 Re", "2Re", "2Ki"] },
  { file: "13", name: "1 Crónicas", abbr: "1Cr", aliases: ["1 Cr", "1Cro", "1Ch"] },
  { file: "14", name: "2 Crónicas", abbr: "2Cr", aliases: ["2 Cr", "2Cro", "2Ch"] },
  { file: "15", name: "Esdras", abbr: "Esd", aliases: ["Esr"] },
  { file: "16", name: "Nehemías", abbr: "Neh", aliases: ["Ne"] },
  { file: "17", name: "Ester", abbr: "Est", aliases: ["Esth"] },
  { file: "18", name: "Job", abbr: "Job", aliases: ["Jb"] },
  { file: "19", name: "Salmos", abbr: "Sal", aliases: ["Salmo", "Sl", "Ps"] },
  { file: "20", name: "Proverbios", abbr: "Pr", aliases: ["Prov", "Prv", "Pro"] },
  { file: "21", name: "Eclesiastés", abbr: "Ec", aliases: ["Ecl", "Ecle", "Ecc"] },
  { file: "22", name: "Cantares", abbr: "Cant", aliases: ["Cnt", "Cánticos", "Ct"] },
  { file: "23", name: "Isaías", abbr: "Is", aliases: ["Isa"] },
  { file: "24", name: "Jeremías", abbr: "Jer", aliases: ["Jr", "Je"] },
  { file: "25", name: "Lamentaciones", abbr: "Lam", aliases: ["Lm"] },
  { file: "26", name: "Ezequiel", abbr: "Ez", aliases: ["Eze", "Ezk"] },
  { file: "27", name: "Daniel", abbr: "Dn", aliases: ["Dan", "Da"] },
  { file: "28", name: "Oseas", abbr: "Os", aliases: ["Hos"] },
  { file: "29", name: "Joel", abbr: "Jl", aliases: ["Joe"] },
  { file: "30", name: "Amós", abbr: "Am", aliases: ["Amos"] },
  { file: "31", name: "Abdías", abbr: "Abd", aliases: ["Ob"] },
  { file: "32", name: "Jonás", abbr: "Jon", aliases: ["Jonas"] },
  { file: "33", name: "Miqueas", abbr: "Mi", aliases: ["Miq", "Mic"] },
  { file: "34", name: "Nahúm", abbr: "Nah", aliases: ["Na"] },
  { file: "35", name: "Habacuc", abbr: "Hab", aliases: ["Hb"] },
  { file: "36", name: "Sofonías", abbr: "Sof", aliases: ["Zep", "So"] },
  { file: "37", name: "Hageo", abbr: "Hag", aliases: ["Ag"] },
  { file: "38", name: "Zacarías", abbr: "Zac", aliases: ["Zec", "Za"] },
  { file: "39", name: "Malaquías", abbr: "Mal", aliases: ["Ml"] },
  { file: "40", name: "Mateo", abbr: "Mt", aliases: ["Mat"] },
  { file: "41", name: "Marcos", abbr: "Mr", aliases: ["Mar", "Mrc", "Mc"] },
  { file: "42", name: "Lucas", abbr: "Lc", aliases: ["Luc", "Lu"] },
  { file: "43", name: "Juan", abbr: "Jn", aliases: ["Jhn"] },
  { file: "44", name: "Hechos", abbr: "Hch", aliases: ["Hech", "Hc"] },
  { file: "45", name: "Romanos", abbr: "Ro", aliases: ["Rom"] },
  { file: "46", name: "1 Corintios", abbr: "1Co", aliases: ["1 Cor", "1Cor"] },
  { file: "47", name: "2 Corintios", abbr: "2Co", aliases: ["2 Cor", "2Cor"] },
  { file: "48", name: "Gálatas", abbr: "Gá", aliases: ["Ga", "Gal"] },
  { file: "49", name: "Efesios", abbr: "Ef", aliases: ["Efe", "Eph"] },
  { file: "50", name: "Filipenses", abbr: "Fil", aliases: ["Flp", "Filp"] },
  { file: "51", name: "Colosenses", abbr: "Col", aliases: ["Col"] },
  { file: "52", name: "1 Tesalonicenses", abbr: "1Ts", aliases: ["1 Tes", "1Tes"] },
  { file: "53", name: "2 Tesalonicenses", abbr: "2Ts", aliases: ["2 Tes", "2Tes"] },
  { file: "54", name: "1 Timoteo", abbr: "1Ti", aliases: ["1 Tim", "1Tim"] },
  { file: "55", name: "2 Timoteo", abbr: "2Ti", aliases: ["2 Tim", "2Tim"] },
  { file: "56", name: "Tito", abbr: "Tit", aliases: ["Tito"] },
  { file: "57", name: "Filemón", abbr: "Flm", aliases: ["Filem", "File"] },
  { file: "58", name: "Hebreos", abbr: "He", aliases: ["Heb"] },
  { file: "59", name: "Santiago", abbr: "Stg", aliases: ["Sant"] },
  { file: "60", name: "1 Pedro", abbr: "1P", aliases: ["1 Pe", "1Ped"] },
  { file: "61", name: "2 Pedro", abbr: "2P", aliases: ["2 Pe", "2Ped"] },
  { file: "62", name: "1 Juan", abbr: "1Jn", aliases: ["1 Jn"] },
  { file: "63", name: "2 Juan", abbr: "2Jn", aliases: ["2 Jn"] },
  { file: "64", name: "3 Juan", abbr: "3Jn", aliases: ["3 Jn"] },
  { file: "65", name: "Judas", abbr: "Jud", aliases: ["Jd"] },
  { file: "66", name: "Apocalipsis", abbr: "Ap", aliases: ["Apoc"] },
];

export interface ParsedRef {
  book: BookDef;
  chapter: number;
  verse?: number;
}

/* ---------- Versiones ---------- */

export interface VersionDef {
  code: string;
  name: string;
  /** true si los datos de esta versión están instalados en la app. */
  available: boolean;
}

/** Versiones disponibles en la app (las mismas que carga el selector de Lectura). */
export const VERSIONS: VersionDef[] = [
  { code: "RV1909", name: "Reina Valera 1909", available: true },
  { code: "RV1865", name: "Reina-Valera 1865", available: true },
  { code: "OSO1569", name: "Biblia del Oso 1569", available: true },
  { code: "VBL", name: "Versión Biblia Libre", available: true },
  { code: "BLM", name: "Santa Biblia Libre para el Mundo", available: true },
  { code: "BES", name: "La Biblia en Español Sencillo", available: true },
];

const VERSION_ALIASES: Record<string, string> = {
  RV1909: "RV1909",
  RV: "RV1909",
  RVR: "RV1909",
  RVR60: "RV1909",
  RV1865: "RV1865",
  OSO: "OSO1569",
  OSO1569: "OSO1569",
  VBL: "VBL",
  BLM: "BLM",
  BES: "BES",
};

/** Resuelve un código de versión (acepta @RV1909, rv1909, RV…). Devuelve null si no existe. */
export function resolveVersion(raw: string): VersionDef | null {
  const key = String(raw ?? "").trim().replace(/^@+/, "").toUpperCase().replace(/\s+/g, "");
  const code = VERSION_ALIASES[key] || key;
  return VERSIONS.find((v) => v.code.toUpperCase() === code) ?? null;
}

/* ---------- Normalización ---------- */

export function normalizeName(raw: string): string {
  return String(raw ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const BOOK_KEYS = new Map<string, BookDef>();
for (const book of BOOKS) {
  for (const alias of [book.name, book.abbr, ...book.aliases]) {
    BOOK_KEYS.set(normalizeName(alias).replace(/\s+/g, ""), book);
  }
}

/** Busca un libro por nombre, abreviatura o alias (sin distinguir acentos ni mayúsculas). */
export function findBook(raw: string): BookDef | null {
  const key = normalizeName(raw).replace(/\s+/g, "");
  if (!key) return null;
  return BOOK_KEYS.get(key) ?? null;
}

/** Libros cuyo nombre/abreviatura/alias empieza por el texto dado. */
export function matchBooks(prefix: string): BookDef[] {
  const key = normalizeName(prefix).replace(/\s+/g, "");
  if (!key) return [];
  const out: BookDef[] = [];
  for (const book of BOOKS) {
    const names = [book.name, book.abbr, ...book.aliases].map((a) => normalizeName(a).replace(/\s+/g, ""));
    if (names.some((n) => n.startsWith(key))) out.push(book);
  }
  return out;
}

/** Libro por archivo ("01".."66"). */
export function bookByFile(file: string): BookDef | null {
  return BOOKS.find((b) => b.file === file) ?? null;
}

/**
 * Parsea una referencia bíblica: "Gn 1:1", "Gn 1", "Génesis 1:1", "1 Co 13:4", "1Co 13".
 * Devuelve null si no es una referencia válida.
 */
export function parseRefTarget(raw: string): ParsedRef | null {
  const text = String(raw ?? "").trim();
  const m = text.match(/^((?:[1-3]\s*)?\p{L}+)\.?\s+(\d{1,3})(?::(\d{1,3}))?$/u);
  if (!m) return null;
  const book = findBook(m[1].replace(/\s+/g, " "));
  if (!book) return null;
  const chapter = parseInt(m[2], 10);
  if (!Number.isFinite(chapter) || chapter < 1) return null;
  const verse = m[3] !== undefined ? parseInt(m[3], 10) : undefined;
  if (verse !== undefined && (!Number.isFinite(verse) || verse < 1)) return null;
  return verse !== undefined ? { book, chapter, verse } : { book, chapter };
}

/** Etiqueta canónica de una referencia: "Gn 1:1" o "Gn 1". */
export function formatRefLabel(ref: ParsedRef): string {
  return `${ref.book.abbr} ${ref.chapter}${ref.verse !== undefined ? `:${ref.verse}` : ""}`;
}

/** Texto completo de una referencia: "Génesis 1:1" o "Génesis 1". */
export function formatRefFull(ref: ParsedRef): string {
  return `${ref.book.name} ${ref.chapter}${ref.verse !== undefined ? `:${ref.verse}` : ""}`;
}

/**
 * Clave estable de una referencia para note_links y filtros:
 * "01:1" (capítulo) o "01:1:1" (versículo).
 */
export function refKey(ref: ParsedRef): string {
  return `${ref.book.file}:${ref.chapter}${ref.verse !== undefined ? `:${ref.verse}` : ""}`;
}

/** Referencia completa a partir de su clave ("01:1:1" → "Génesis 1:1"). */
export function refFullFromKey(key: string): string {
  const m = String(key ?? "").match(/^(\d{2}):(\d+)(?::(\d+))?$/);
  if (!m) return key;
  const book = bookByFile(m[1]);
  if (!book) return key;
  return `${book.name} ${parseInt(m[2], 10)}${m[3] ? `:${parseInt(m[3], 10)}` : ""}`;
}

/**
 * Referencia legible a partir del id de segmento RV1909 (100 + libro(2) + capítulo(3) + versículo(3)).
 * "10001001001" → "Génesis 1:1". Devuelve "" si el id no tiene el formato esperado.
 */
export function refFromSegmentId(segmentId: string): string {
  const s = String(segmentId ?? "");
  if (!/^\d{11}$/.test(s)) return "";
  const book = bookByFile(s.slice(3, 5));
  if (!book) return "";
  const chapter = parseInt(s.slice(5, 8), 10);
  const verse = parseInt(s.slice(8, 11), 10);
  if (!chapter || !verse) return "";
  return `${book.name} ${chapter}:${verse}`;
}
