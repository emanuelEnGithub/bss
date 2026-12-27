/**
 * Hojas de herramientas: Interlineal y Strong.
 * Reciben un SheetHost desde main.ts para pintar el contenido en la hoja inferior existente.
 */
import { escapeHtml } from "../core/tools.ts";
import {
  canonicalStrongCode,
  findInterlinearVerse,
  formatStrongEnumeration,
  loadInterlinearChapter,
  lookupStrong,
  lookupStrongConcordance,
  normalizeStrongQuery,
  normalizeStrongs,
  type ConcordanceEntry,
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
  /** Cierra la hoja inferior (botón CERRAR de la ficha Strong). */
  close?: () => void;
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
    if (code) showStrongDetail(host, code, () => showInterlinearTokens(host, ctx, verse));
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
 * Detalle de léxico (compartido por Interlineal y Strong)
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

/** Acepciones Strong (definición, uso, origen) como lista \`1. ...\`, \`2. ...\` con escape seguro. */
function strongAcepHtml(raw: string): string {
  const formatted = formatStrongEnumeration(raw);
  if (!formatted) return "";
  const parts: string[] = [];
  for (const line of formatted.split("\n")) {
    const item = line.match(/^(\d{1,2})\.\s+(.*)$/);
    if (item) {
      parts.push(
        `<div class="strong-acep"><span class="strong-acep-num">${item[1]}.</span><span class="strong-acep-text">${escapeHtml(item[2])}</span></div>`
      );
    } else if (line.trim()) {
      parts.push(`<p class="strong-acep-line">${escapeHtml(line)}</p>`);
    }
  }
  return `<div class="strong-acep-list">${parts.join("")}</div>`;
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
  const definition = strongAcepHtml(entry.definition || "Sin definición disponible.");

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
      <div class="lex-def">${definition}</div>
    </div>
    <div class="lex-section">
      <button type="button" class="action-pill" data-strong="${escapeHtml(entry.strongs)}">Abrir ficha Strong</button>
    </div>
    <div class="lex-source">${escapeHtml(lexiconSourceLine(entry))}</div>`;
}

/* =========================================================
 * Strong V2: ficha analítica + concordancia
 * ========================================================= */

interface TranslatedForm {
  gloss: string;
  count: number;
}

function translatedAsCounts(entries: ConcordanceEntry[]): TranslatedForm[] {
  const counts = new Map<string, number>();
  for (const e of entries) {
    const gloss = e.gloss.trim();
    if (!gloss) continue;
    counts.set(gloss, (counts.get(gloss) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([gloss, count]) => ({ gloss, count }))
    .sort((a, b) => b.count - a.count || a.gloss.localeCompare(b.gloss, "es"));
}

function escapeAttr(str: string): string {
  return escapeHtml(str).replace(/"/g, "&quot;");
}

function strongFieldHtml(label: string, valueHtml: string): string {
  return `<div class="strong-field">
    <h4 class="strong-field-label">${escapeHtml(label)}</h4>
    <div class="strong-field-value">${valueHtml}</div>
  </div>`;
}

function strongFichaHtml(code: string, entry: LexiconEntry | null, translated: TranslatedForm[]): string {
  const blocks: string[] = [];

  if (!entry) {
    blocks.push(
      `<div class="sheet-state"><p class="sheet-placeholder">No se encontró ${escapeHtml(code)} en el léxico.</p></div>`
    );
  } else {
    if (entry.lang === "en") {
      blocks.push(
        `<p class="interlinear-note">Este código no tiene datos en español; se muestra el léxico en inglés.</p>`
      );
    }
    const { cls, attr } = langAttrs(entry.lemma || code);
    const gloss = entry.gloss ? `<div class="lex-gloss">${glossHtml(entry.gloss, entry.lang)}</div>` : "";
    blocks.push(
      strongFieldHtml(
        "Léxico",
        `<div class="lex-lemma ${cls}" ${attr}>${escapeHtml(entry.lemma || "—")}</div>${gloss}`
      )
    );
    if (entry.translit) {
      blocks.push(strongFieldHtml("Transliteración", `<span class="lex-translit">${escapeHtml(entry.translit)}</span>`));
    }
    const pos = entry.pos || entry.morph;
    if (pos) blocks.push(strongFieldHtml("Clase de Palabra", escapeHtml(pos)));
    if (entry.phonetic) blocks.push(strongFieldHtml("Ortografía Fonética", escapeHtml(entry.phonetic)));
    if (entry.definition) {
      blocks.push(strongFieldHtml("Definición", `<div class="lex-def">${strongAcepHtml(entry.definition)}</div>`));
    }
    if (entry.origin) blocks.push(strongFieldHtml("Origen", strongAcepHtml(entry.origin)));
    if (entry.usage) blocks.push(strongFieldHtml("Uso", strongAcepHtml(entry.usage)));
  }

  if (translated.length > 0) {
    const items = translated
      .map(
        (t) => `<button type="button" class="strong-translated-item" data-action="concordance" data-gloss="${escapeAttr(
          t.gloss
        )}">${escapeHtml(t.gloss)}<span class="strong-count">(${t.count})</span></button>`
      )
      .join("");
    blocks.push(
      strongFieldHtml("Traducido como", `<div class="strong-translated">${items}</div>`)
    );
  }

  if (entry) blocks.push(`<div class="lex-source">${escapeHtml(lexiconSourceLine(entry))}</div>`);

  blocks.push(`<div class="strong-actions">
    <button type="button" class="action-pill" data-action="copy">COPIAR</button>
    <button type="button" class="action-pill" data-action="close">CERRAR</button>
    <button type="button" class="action-pill action-primary" data-action="concordance">CONCORDANCIA</button>
  </div>`);

  return `<div class="strong-fields">${blocks.join("")}</div>`;
}

function strongClipboardText(code: string, entry: LexiconEntry | null, translated: TranslatedForm[]): string {
  const lines: string[] = [`Strong ${code}`];
  if (!entry) {
    lines.push("No se encontró en el léxico.");
  } else {
    const lemma = `${entry.lemma || "—"}${entry.gloss ? ` — ${entry.gloss}` : ""}`;
    lines.push(`Léxico: ${lemma}`);
    if (entry.translit) lines.push(`Transliteración: ${entry.translit}`);
    const pos = entry.pos || entry.morph;
    if (pos) lines.push(`Clase de Palabra: ${pos}`);
    if (entry.phonetic) lines.push(`Ortografía Fonética: ${entry.phonetic}`);
    if (entry.definition) lines.push(`Definición: ${formatStrongEnumeration(entry.definition)}`);
    if (entry.origin) lines.push(`Origen: ${formatStrongEnumeration(entry.origin)}`);
    if (entry.usage) lines.push(`Uso: ${formatStrongEnumeration(entry.usage)}`);
  }
  if (translated.length > 0) {
    lines.push(`Traducido como: ${translated.map((t) => `${t.gloss} (${t.count})`).join(", ")}`);
  }
  return lines.join("\n");
}

function fallbackCopy(text: string): boolean {
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

async function copyStrongText(text: string, button: Element | null): Promise<void> {
  let ok = false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      ok = true;
    }
  } catch {}
  if (!ok) ok = fallbackCopy(text);
  if (ok && button instanceof HTMLElement) {
    button.textContent = "COPIADO";
    window.setTimeout(() => {
      if (button.isConnected) button.textContent = "COPIAR";
    }, 1400);
  }
}

interface ConcordanceRow {
  bookFile: string;
  chapter: number;
  verse: number;
  gloss: string;
}

function parseConcordanceRef(entry: ConcordanceEntry): ConcordanceRow | null {
  const m = /^(\d+)_(\d+):(\d+)$/.exec(String(entry.ref ?? ""));
  if (!m) return null;
  return {
    bookFile: m[1],
    chapter: parseInt(m[2], 10),
    verse: parseInt(m[3], 10),
    gloss: entry.gloss,
  };
}

const CONCORDANCE_LIMIT = 60;

function showStrongConcordance(
  host: SheetHost,
  code: string,
  entries: ConcordanceEntry[],
  glossFilter: string | null,
  onBack: () => void
) {
  const title = `Strong ${code}`;
  let limit = CONCORDANCE_LIMIT;
  const allRows = entries.map(parseConcordanceRef).filter((r): r is ConcordanceRow => r !== null);
  const refs = glossFilter ? allRows.filter((r) => r.gloss === glossFilter) : allRows;

  const render = (): number => {
    const shown = refs.slice(0, limit);
    const rows = shown
      .map((r) => {
        const label = host.verseLabel ? host.verseLabel(r.bookFile, r.chapter, r.verse) : `${r.bookFile} ${r.chapter}:${r.verse}`;
        return `<button type="button" class="sheet-tool-btn concordance-row" data-action="goto" data-file="${escapeAttr(
          r.bookFile
        )}" data-chapter="${r.chapter}" data-verse="${r.verse}">
          <span class="concordance-ref">${escapeHtml(label)}</span>
          ${r.gloss ? `<span class="concordance-gloss">${escapeHtml(r.gloss)}</span>` : ""}
        </button>`;
      })
      .join("");
    const more =
      limit < refs.length
        ? `<button type="button" class="action-pill" data-action="more">Ver más (${refs.length - limit} restantes)</button>`
        : "";
    const filterNote = glossFilter ? ` con «${escapeHtml(glossFilter)}»` : "";
    const inner = `<p class="interlinear-note">${refs.length} aparición(es) de ${escapeHtml(code)}${filterNote}.</p>
      <div class="sheet-tool-list">${rows}</div>
      ${more}`;
    return host.setSheet(title, concordanceShell("Volver a la ficha", inner), handler);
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

  if (refs.length === 0) {
    const msg = glossFilter
      ? `Sin apariciones para ${escapeHtml(code)} con «${escapeHtml(glossFilter)}».`
      : `Sin apariciones para ${escapeHtml(code)}.`;
    host.setSheet(title, concordanceShell("Volver a la ficha", `<div class="sheet-state"><p class="sheet-placeholder">${msg}</p></div>`), handler);
    return;
  }
  render();
}

function concordanceShell(backLabel: string, inner: string): string {
  return `<div class="lexicon-detail strong-v2">${backButtonHtml(backLabel)}${inner}</div>`;
}

function showStrongDetail(host: SheetHost, strong: string, onBack: () => void) {
  const code = canonicalStrongCode(strong);
  const title = `Strong ${code}`;
  const shell = (inner: string) => `<div class="lexicon-detail strong-v2">${backButtonHtml("Volver")}${inner}</div>`;
  const loadingHandler = (e: Event) => {
    if ((e.target as Element).closest("[data-action='back']")) onBack();
  };
  const token = host.setSheet(title, shell(`<div class="sheet-state">Cargando ficha Strong…</div>`), loadingHandler);

  void Promise.all([
    lookupStrong(code),
    lookupStrongConcordance(code).catch(() => [] as ConcordanceEntry[]),
  ])
    .then(([entry, entries]) => {
      if (host.token() !== token) return;
      const translated = translatedAsCounts(entries);
      const copyText = strongClipboardText(code, entry, translated);

      let renderFicha = () => {};
      const handler = (e: Event) => {
        const target = e.target as Element;
        if (target.closest("[data-action='back']")) {
          onBack();
          return;
        }
        if (target.closest("[data-action='close']")) {
          host.close?.();
          return;
        }
        if (target.closest("[data-action='copy']")) {
          const btn = target.closest("[data-action='copy']");
          void copyStrongText(copyText, btn);
          return;
        }
        const concBtn = target.closest("[data-action='concordance']");
        if (concBtn) {
          const gloss = concBtn.getAttribute("data-gloss");
          showStrongConcordance(host, code, entries, gloss || null, () => renderFicha());
        }
      };

      renderFicha = () => {
        host.setSheet(title, shell(strongFichaHtml(code, entry, translated)), handler);
      };
      renderFicha();
    })
    .catch((err) => {
      if (host.token() !== token) return;
      host.setSheet(title, shell(errorHtml(`No se pudo cargar el léxico: ${errorText(err)}`)), loadingHandler);
    });
}


/** Abre la ficha Strong V2 directamente (p. ej. desde [[π:H0430G]] del vault). «Volver» cierra la hoja. */
export function openStrongByCode(host: SheetHost, strong: string): void {
  showStrongDetail(host, strong, () => host.close?.());
}

/* =========================================================
 * Strong
 * ========================================================= */

type DictStatus = "idle" | "loading" | "found" | "notfound" | "invalid" | "error";

interface DictState {
  status: DictStatus;
  entry?: LexiconEntry | null;
  message?: string;
}

export async function openStrongSheet(host: SheetHost, ctx: VerseContext): Promise<void> {
  const title = ctx.ref ? `Strong — ${ctx.ref}` : "Strong";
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
        void openStrongSheet(host, ctx);
        return;
      }
      const strongEl = target.closest("[data-strong]");
      const code = strongEl?.getAttribute("data-strong");
      if (code) showStrongDetail(host, code, () => render(state));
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
