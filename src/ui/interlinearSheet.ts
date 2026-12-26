/**
 * Hojas de herramientas: Interlineal y Diccionario Strong.
 * Reciben un SheetHost desde main.ts para pintar el contenido en la hoja inferior existente.
 */
import { escapeHtml } from "../core/tools.ts";
import {
  findInterlinearVerse,
  loadInterlinearChapter,
  lookupConcordance,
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
  /** Abre un versículo en la vista Lectura (usado por la concordancia). */
  openVerse?: (bookFile: string, chapter: number, verse: number) => void;
  /** Etiqueta visible de una referencia de concordancia ("Génesis 1:1"). */
  verseLabel?: (bookFile: string, chapter: number, verse: number) => string;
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
    const code = el?.getAttribute("data-strong");
    if (code) showLexiconDetail(host, code, () => showInterlinearTokens(host, ctx, verse));
  };
  host.setSheet(title, tokensHtml(verse), handler);
}

function glossHtml(gloss: string, lang?: "es" | "en"): string {
  const tag = lang === "en" ? ` <span class="gloss-lang">(en inglés)</span>` : "";
  return `${escapeHtml(gloss)}${tag}`;
}

function tokenInnerHtml(word: WordToken, main: string): string {
  const { cls, attr } = langAttrs(word.original);
  const translit = word.translit ? escapeHtml(word.translit) : "—";
  const gloss = word.gloss ? `<span class="token-gloss">${glossHtml(word.gloss, word.glossLang)}</span>` : "";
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
      const main = normalizeStrongs(word.strongs);
      if (!main) {
        return `<div class="token-card token-static">${tokenInnerHtml(word, "")}</div>`;
      }
      return `<button type="button" class="token-card" data-strong="${escapeHtml(main)}">${tokenInnerHtml(word, main)}</button>`;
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
  if (entry.lang === "es") {
    return entry.strongs.startsWith("H")
      ? "Léxico: Door43 es-419 UHL (UBS) · CC BY-SA 4.0"
      : "Léxico: Door43 es-419 UGL (UBS) · CC BY-SA 4.0";
  }
  const base =
    entry.source === "BDB"
      ? "Léxico: STEPBible TBESH · BDB (dominio público) · CC BY 4.0"
      : entry.strongs.startsWith("H")
        ? "Léxico: STEPBible TBESH (resumen de BDB) · CC BY 4.0"
        : "Léxico: STEPBible TBESG · Abbott-Smith · CC BY 4.0";
  return `${base} · en inglés`;
}

function lexiconEntryHtml(entry: LexiconEntry): string {
  const { cls, attr } = langAttrs(entry.lemma || entry.strongs);
  const gloss = entry.gloss ? `<div class="lex-gloss">${glossHtml(entry.gloss, entry.lang)}</div>` : "";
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
    <div class="lex-section">
      <button type="button" class="action-pill" data-action="concordance">Ver concordancia</button>
    </div>
    <div class="lex-source">${escapeHtml(lexiconSourceLine(entry))}</div>`;
}

interface ConcordanceRow {
  bookFile: string;
  chapter: number;
  verse: number;
}

function parseConcordanceRef(ref: string): ConcordanceRow | null {
  const m = /^(\d+)_(\d+):(\d+)$/.exec(String(ref ?? ""));
  if (!m) return null;
  return { bookFile: m[1], chapter: parseInt(m[2], 10), verse: parseInt(m[3], 10) };
}

const CONCORDANCE_LIMIT = 60;

function showConcordance(host: SheetHost, code: string, onBack: () => void) {
  const title = `Concordancia — ${code}`;
  let limit = CONCORDANCE_LIMIT;
  let refs: ConcordanceRow[] = [];

  const render = (): number => {
    const shown = refs.slice(0, limit);
    const rows = shown
      .map((r) => {
        const label = host.verseLabel ? host.verseLabel(r.bookFile, r.chapter, r.verse) : `${r.bookFile} ${r.chapter}:${r.verse}`;
        return `<button type="button" class="sheet-tool-btn" data-action="goto" data-file="${escapeHtml(
          r.bookFile
        )}" data-chapter="${r.chapter}" data-verse="${r.verse}">
          <span>${escapeHtml(label)}</span>
        </button>`;
      })
      .join("");
    const more =
      limit < refs.length
        ? `<button type="button" class="action-pill" data-action="more">Ver más (${refs.length - limit} restantes)</button>`
        : "";
    const inner = `<div class="lexicon-detail">
      ${backButtonHtml("Volver al léxico")}
      <p class="interlinear-note">${refs.length} aparición(es) de ${escapeHtml(code)}.</p>
      <div class="sheet-tool-list">${rows}</div>
      ${more}
    </div>`;
    return host.setSheet(title, inner, handler);
  };

  const handler = (e: Event) => {
    const target = e.target as Element;
    if (target.closest("[data-action='back']")) {
      onBack();
      return;
    }
    if (target.closest("[data-action='more']")) {
      limit += CONCORDANCE_LIMIT;
      render();
      return;
    }
    const gotoBtn = target.closest("[data-action='goto']");
    if (gotoBtn) {
      const file = gotoBtn.getAttribute("data-file") || "";
      const chapter = parseInt(gotoBtn.getAttribute("data-chapter") || "", 10);
      const verse = parseInt(gotoBtn.getAttribute("data-verse") || "", 10);
      if (file && Number.isFinite(chapter) && Number.isFinite(verse)) {
        host.openVerse?.(file, chapter, verse);
      }
    }
  };

  const shell = (inner: string) => `<div class="lexicon-detail">${backButtonHtml("Volver al léxico")}${inner}</div>`;
  const token = host.setSheet(title, shell(`<div class="sheet-state">Cargando concordancia…</div>`), handler);

  void lookupConcordance(code)
    .then((list) => {
      if (host.token() !== token) return;
      refs = list.map(parseConcordanceRef).filter((r): r is ConcordanceRow => r !== null);
      if (refs.length === 0) {
        host.setSheet(
          title,
          shell(`<div class="sheet-state"><p class="sheet-placeholder">Sin apariciones para ${escapeHtml(code)}.</p></div>`),
          handler
        );
        return;
      }
      render();
    })
    .catch((err) => {
      if (host.token() !== token) return;
      host.setSheet(title, shell(errorHtml(`No se pudo cargar la concordancia: ${errorText(err)}`)), handler);
    });
}

function showLexiconDetail(host: SheetHost, strong: string, onBack: () => void) {
  const code = normalizeStrongs(strong) || strong;
  const title = `Léxico — ${code}`;
  const handler = (e: Event) => {
    const target = e.target as Element;
    if (target.closest("[data-action='back']")) onBack();
    else if (target.closest("[data-action='concordance']")) showConcordance(host, code, onBack);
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

type DictStatus = "idle" | "loading" | "found" | "notfound" | "invalid" | "error";

interface DictState {
  status: DictStatus;
  entry?: LexiconEntry | null;
  message?: string;
}

export async function openDictionarySheet(host: SheetHost, ctx: VerseContext): Promise<void> {
  const title = `Diccionario — ${ctx.ref}`;
  let verse: InterlinearVerse | null = null;
  let verseFailed = false;
  let lastQuery = "";

  const render = (state: DictState = { status: "idle" }): number => {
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
      const code = strongEl?.getAttribute("data-strong");
      if (code) showLexiconDetail(host, code, () => render(state));
    });

    const input = host.body()?.querySelector<HTMLInputElement>("#lex-search-input");
    input?.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        void doSearch(input.value);
      }
    });
    return token;
  };

  const doSearch = async (raw: string) => {
    lastQuery = raw;
    const query = normalizeStrongQuery(raw);
    if (!query) {
      render({
        status: "invalid",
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

  if (ctx.bookFile) {
    const token = host.setSheet(title, `<div class="sheet-state">Cargando palabras del versículo…</div>`, () => {});
    try {
      const verses = await loadInterlinearChapter(ctx.bookFile, ctx.chapter);
      if (host.token() !== token) return;
      verse = findInterlinearVerse(verses, ctx.verse);
    } catch {
      if (host.token() !== token) return;
      verseFailed = true;
    }
  }
  render({ status: "idle" });
}

function strongChipsHtml(verse: InterlinearVerse): string {
  const seen = new Set<string>();
  const chips = verse.words
    .map((word) => {
      const main = normalizeStrongs(word.strongs);
      if (!main || seen.has(main)) return "";
      seen.add(main);
      return `<button type="button" class="dict-strong-chip" data-strong="${escapeHtml(main)}">
        <span class="strong-pill">${escapeHtml(main)}</span>
        <span class="dict-chip-gloss">${word.gloss ? glossHtml(word.gloss, word.glossLang) : escapeHtml(word.translit || word.original)}</span>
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
  state: DictState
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
    resultBlock = `<div class="sheet-state"><p class="sheet-placeholder">${escapeHtml(state.message ?? "")}</p></div>`;
  } else if (state.status === "invalid") {
    resultBlock = errorHtml(state.message ?? "");
  } else if (state.status === "error") {
    resultBlock = errorHtml(
      state.message ?? "",
      `<button type="button" class="action-pill action-primary" data-action="retry-search">Reintentar</button>`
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
