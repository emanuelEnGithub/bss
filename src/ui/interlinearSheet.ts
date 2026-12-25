/**
 * Hojas de herramientas: Interlineal y Diccionario Strong.
 * Reciben un SheetHost desde main.ts para pintar el contenido en la hoja inferior existente.
 */
import { escapeHtml } from "../core/tools.ts";
import {
  findInterlinearVerse,
  loadInterlinearChapter,
  lookupStrong,
  normalizeStrongQuery,
  normalizeStrongs,
  type InterlinearVerse,
  type LexiconEntry,
  type WordToken,
} from "../core/interlinear.ts";

export interface VerseContext {
  bookFile: string;
  chapter: number;
  verse: number;
  ref: string;
}

export interface SheetHost {
  /** Pinta la hoja y devuelve un token de sesión; el token cambia si se abre o cierra otra hoja. */
  setSheet(title: string, html: string, handler: (e: Event) => void): number;
  /** Token actual de la hoja; si no coincide con el capturado, la vista quedó obsoleta. */
  token(): number;
  body(): HTMLElement | null;
}

const ICON_BACK = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 5l-7 7 7 7" /></svg>`;
const ICON_SEARCH = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></svg>`;

const HEBREW_RE = /[\u0590-\u05FF]/;

function langAttrs(text: string): { cls: string; attr: string } {
  return HEBREW_RE.test(text)
    ? { cls: "is-hebrew", attr: 'lang="he" dir="rtl"' }
    : { cls: "is-greek", attr: 'lang="el"' };
}

function errorText(err: unknown): string {
  return String((err as Error)?.message || err);
}

function backButtonHtml(label: string): string {
  return `<button type="button" class="lex-back" data-action="back">${ICON_BACK}<span>${escapeHtml(label)}</span></button>`;
}

function errorHtml(message: string, extra = ""): string {
  return `<div class="sheet-state sheet-error"><p>${escapeHtml(message)}</p>${extra}</div>`;
}

/* =========================================================
 * Interlineal
 * ========================================================= */

export async function openInterlinearSheet(host: SheetHost, ctx: VerseContext): Promise<void> {
  const title = `Interlineal — ${ctx.ref}`;
  const retryHandler = (e: Event) => {
    if ((e.target as Element).closest("[data-action='retry']")) void openInterlinearSheet(host, ctx);
  };
  const token = host.setSheet(title, `<div class="sheet-state">Cargando interlineal…</div>`, retryHandler);

  try {
    const verses = await loadInterlinearChapter(ctx.bookFile, ctx.chapter);
    if (host.token() !== token) return;
    const verse = findInterlinearVerse(verses, ctx.verse);
    if (!verse || verse.words.length === 0) {
      host.setSheet(
        title,
        `<div class="sheet-state"><p class="sheet-placeholder">Interlineal no disponible para este libro/versículo.</p></div>`,
        () => {}
      );
      return;
    }
    showInterlinearTokens(host, ctx, verse);
  } catch (err) {
    if (host.token() !== token) return;
    host.setSheet(
      title,
      errorHtml(
        `No se pudo cargar el interlineal: ${errorText(err)}`,
        `<button type="button" class="action-pill action-primary" data-action="retry">Reintentar</button>`
      ),
      retryHandler
    );
  }
}

function showInterlinearTokens(host: SheetHost, ctx: VerseContext, verse: InterlinearVerse) {
  const title = `Interlineal — ${ctx.ref}`;
  const handler = (e: Event) => {
    const el = (e.target as Element).closest("[data-strong]");
    if (!el) return;
    const code = el.getAttribute("data-strong");
    if (!code) return;
    showLexiconDetail(host, code, () => showInterlinearTokens(host, ctx, verse));
  };
  host.setSheet(title, tokensHtml(verse), handler);
}

function tokenInnerHtml(word: WordToken, main: string): string {
  const { cls, attr } = langAttrs(word.original);
  const translit = word.translit ? escapeHtml(word.translit) : "—";
  const gloss = word.gloss ? `<span class="token-gloss">${escapeHtml(word.gloss)}</span>` : "";
  return `
    <span class="token-original ${cls}" ${attr}>${escapeHtml(word.original)}</span>
    <span class="token-meta">
      <span class="token-translit">${translit}</span>
      ${main ? `<span class="strong-pill">${escapeHtml(main)}</span>` : ""}
    </span>
    ${gloss}`;
}

function tokensHtml(verse: InterlinearVerse): string {
  const items = verse.words
    .map((word) => {
      const main = normalizeStrongs(word.strongs).main;
      if (!main) {
        return `<div class="token-card token-static">${tokenInnerHtml(word, "")}</div>`;
      }
      return `<button type="button" class="token-card" data-strong="${escapeHtml(main)}" data-raw-strong="${escapeHtml(word.strongs)}">${tokenInnerHtml(word, main)}</button>`;
    })
    .join("");

  return `
    <div class="interlinear-note">Toca una palabra o su código Strong para ver la definición.</div>
    <div class="interlinear-list">${items}</div>`;
}

/* =========================================================
 * Detalle de léxico (compartido por Interlineal y Diccionario)
 * ========================================================= */

function lexiconSourceLine(entry: LexiconEntry): string {
  if (entry.source === "BDB") {
    return "Léxico: STEPBible TBESH · BDB (dominio público) · CC BY 4.0";
  }
  if (entry.abbottSmith) {
    return "Léxico: STEPBible TBESG · Abbott-Smith · CC BY 4.0";
  }
  if (entry.strongs.startsWith("H")) {
    return "Léxico: STEPBible TBESH (resumen de BDB) · CC BY 4.0";
  }
  return "Léxico: STEPBible · CC BY 4.0";
}

function lexiconEntryHtml(entry: LexiconEntry): string {
  const { cls, attr } = langAttrs(entry.lemma || entry.strongs);
  const gloss = entry.gloss ? `<div class="lex-gloss">${escapeHtml(entry.gloss)}</div>` : "";
  const meta = [
    entry.translit ? `<span class="lex-translit">${escapeHtml(entry.translit)}</span>` : "",
    entry.morph ? `<span class="lex-morph">${escapeHtml(entry.morph)}</span>` : "",
  ]
    .filter(Boolean)
    .join("");
  const definition = escapeHtml(entry.definition || "Sin definición disponible.").replace(/\n/g, "<br>");

  return `
    <div class="lex-head">
      <div class="lex-lemma ${cls}" ${attr}>${escapeHtml(entry.lemma || "—")}</div>
      <div class="lex-sub">
        <span class="strong-pill">${escapeHtml(entry.strongs)}</span>
        ${meta}
      </div>
      ${gloss}
    </div>
    <div class="lex-section">
      <h4 class="sheet-section-title">Definición</h4>
      <p class="lex-def">${definition}</p>
    </div>
    <div class="lex-source">${escapeHtml(lexiconSourceLine(entry))}</div>`;
}

function showLexiconDetail(host: SheetHost, strong: string, onBack: () => void) {
  const code = normalizeStrongs(strong).main || strong;
  const title = `Léxico — ${code}`;
  const handler = (e: Event) => {
    const target = e.target as Element;
    if (target.closest("[data-action='back']")) {
      onBack();
      return;
    }
    if (target.closest("[data-action='retry']")) {
      showLexiconDetail(host, strong, onBack);
    }
  };

  const shell = (inner: string) => `<div class="lexicon-detail">${backButtonHtml("Volver")}${inner}</div>`;
  const token = host.setSheet(title, shell(`<div class="sheet-state">Cargando definición…</div>`), handler);

  void lookupStrong(code)
    .then((entry) => {
      if (host.token() !== token) return;
      if (!entry) {
        host.setSheet(
          title,
          shell(
            `<div class="sheet-state"><p class="sheet-placeholder">No se encontró ${escapeHtml(code)} en el léxico.</p></div>`
          ),
          handler
        );
        return;
      }
      host.setSheet(title, shell(lexiconEntryHtml(entry)), handler);
    })
    .catch((err) => {
      if (host.token() !== token) return;
      host.setSheet(
        title,
        shell(errorHtml(`No se pudo cargar el léxico: ${errorText(err)}`)),
        handler
      );
    });
}

/* =========================================================
 * Diccionario Strong
 * ========================================================= */

interface DictRenderOptions {
  status?: "idle" | "loading" | "found" | "notfound" | "error";
  entry?: LexiconEntry | null;
  message?: string;
}

export async function openDictionarySheet(host: SheetHost, ctx: VerseContext): Promise<void> {
  const title = `Diccionario — ${ctx.ref}`;
  let verse: InterlinearVerse | null = null;
  let verseFailed = false;
  let lastQuery = "";

  const render = (opts: DictRenderOptions = {}): number => {
    const state = { status: opts.status ?? "idle", entry: opts.entry ?? null, message: opts.message ?? "" };
    const token = host.setSheet(title, dictionaryHtml(verse, verseFailed, lastQuery, state), (e) => {
      const target = e.target as Element;

      if (target.closest("[data-action='search']")) {
        const input = host.body()?.querySelector<HTMLInputElement>("#lex-search-input");
        void doSearch(input?.value ?? "");
        return;
      }
      if (target.closest("[data-action='retry-search']")) {
        void doSearch(lastQuery);
        return;
      }
      if (target.closest("[data-action='retry-verse']")) {
        void openDictionarySheet(host, ctx);
        return;
      }
      const strongEl = target.closest("[data-strong]");
      if (strongEl) {
        const code = strongEl.getAttribute("data-strong");
        if (code) showLexiconDetail(host, code, () => render(opts));
      }
    });

    const input = host.body()?.querySelector<HTMLInputElement>("#lex-search-input");
    if (input) {
      input.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") {
          ev.preventDefault();
          void doSearch(input.value);
        }
      });
    }
    return token;
  };

  const doSearch = async (raw: string) => {
    lastQuery = raw;
    const query = normalizeStrongQuery(raw);
    if (!query) {
      render({
        status: "error",
        message: "Código no válido. Usa H#### o G#### (por ejemplo H7225 o G26).",
      });
      return;
    }
    lastQuery = query;
    const token = render({ status: "loading" });
    try {
      const entry = await lookupStrong(query);
      if (host.token() !== token) return;
      if (!entry) {
        render({ status: "notfound", message: `No se encontró ${query} en el léxico.` });
      } else {
        render({ status: "found", entry });
      }
    } catch (err) {
      if (host.token() !== token) return;
      render({ status: "error", message: `No se pudo cargar el léxico: ${errorText(err)}` });
    }
  };

  const token = host.setSheet(title, `<div class="sheet-state">Cargando palabras del versículo…</div>`, () => {});
  try {
    const verses = await loadInterlinearChapter(ctx.bookFile, ctx.chapter);
    if (host.token() !== token) return;
    verse = findInterlinearVerse(verses, ctx.verse);
  } catch {
    if (host.token() !== token) return;
    verseFailed = true;
  }
  render({});
}

function strongChipsHtml(verse: InterlinearVerse): string {
  const seen = new Set<string>();
  const chips = verse.words
    .map((word) => {
      const main = normalizeStrongs(word.strongs).main;
      if (!main || seen.has(main)) return "";
      seen.add(main);
      return `<button type="button" class="dict-strong-chip" data-strong="${escapeHtml(main)}">
        <span class="strong-pill">${escapeHtml(main)}</span>
        <span class="dict-chip-gloss">${escapeHtml(word.gloss || word.translit || word.original)}</span>
      </button>`;
    })
    .filter(Boolean)
    .join("");
  return chips ? `<div class="dict-strong-list">${chips}</div>` : "";
}

function dictionaryHtml(
  verse: InterlinearVerse | null,
  verseFailed: boolean,
  query: string,
  state: { status: string; entry: LexiconEntry | null; message: string }
): string {
  let verseBlock: string;
  if (verseFailed) {
    verseBlock = `<div class="sheet-state"><p>No se pudieron cargar las palabras de este versículo.</p>
      <button type="button" class="action-pill" data-action="retry-verse">Reintentar</button></div>`;
  } else if (verse && verse.words.length > 0) {
    verseBlock = strongChipsHtml(verse);
  } else {
    verseBlock = `<p class="sheet-placeholder">Sin interlineal para este versículo. Puedes buscar un código Strong manualmente.</p>`;
  }

  let resultBlock = "";
  if (state.status === "loading") {
    resultBlock = `<div class="sheet-state">Buscando en el léxico…</div>`;
  } else if (state.status === "found" && state.entry) {
    resultBlock = `<div class="lex-result">${lexiconEntryHtml(state.entry)}</div>`;
  } else if (state.status === "notfound") {
    resultBlock = `<div class="sheet-state"><p class="sheet-placeholder">${escapeHtml(state.message)}</p></div>`;
  } else if (state.status === "error") {
    const isLexiconFailure = state.message.startsWith("No se pudo cargar el léxico");
    resultBlock = errorHtml(
      state.message,
      isLexiconFailure ? `<button type="button" class="action-pill action-primary" data-action="retry-search">Reintentar</button>` : ""
    );
  }

  return `
    <section class="dict-section">
      <h4 class="sheet-section-title">Strong en este versículo</h4>
      ${verseBlock}
    </section>
    <section class="dict-section">
      <h4 class="sheet-section-title">Buscar código Strong</h4>
      <div class="lex-search-row">
        <input id="lex-search-input" class="lex-search-input" type="text" inputmode="latin" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="Ej. H7225, G26" aria-label="Código Strong" value="${escapeHtml(query)}" />
        <button type="button" class="action-pill action-primary" data-action="search">${ICON_SEARCH}<span>Buscar</span></button>
      </div>
      <div class="dict-result" id="lex-search-result">${resultBlock}</div>
    </section>`;
}
