import { skeletonHtml } from "../../ui/skeleton.ts";
import { state, type BookEntry, type ViewName } from "../../app/state.ts";
import { escapeHtml, byId, ensureBooks, ensureVersions } from "../../app/data.ts";
import { closeSheet } from "../../app/sheet.ts";
import { showView } from "../../app/router.ts";
import { hasAction, registerAction, registerGlobalTool, registerInit, registerView, runAction } from "../../app/registry.ts";
import { analyzePhrase, type PhraseMode } from "../../core/search/phrase.ts";
import {
  booksForTestament,
  chaptersForBook,
  reconcileFilters,
  type CatalogBook,
  type FilterDraft,
} from "../../core/search/filters.ts";
import { buildSearchPlan, loadMcrShard } from "../../core/search/planner.ts";
import { searchBible } from "../../core/search/lexical.ts";
import { loadLexicon, type LexiconData } from "../../core/search/lexicon.ts";
import { buildSuggestions, nextSuggestionIndex, type Suggestion } from "../../core/search/suggestions.ts";
import { invPrefix } from "../../core/search/text.ts";
import { compareCanonical, groupResults, highlightVerse } from "../../core/search/results.ts";
import {
  addSearchHistory,
  clearSearchHistory,
  deleteSearchHistory,
  ensureSearchHistoryLoaded,
  listSearchHistory,
  onSearchHistoryChanged,
} from "../../core/search/searchHistoryStore.ts";
import type {
  PhraseMode as PlanPhraseMode,
  SearchFilters,
  SearchHistoryEntry,
  SearchMode,
  SearchPlan,
  SearchResponse,
  SearchResult,
  TestamentFilter,
} from "../../core/search/types.ts";
import type { VersionInfo } from "../../core/versionLoader.ts";
import "./styles.css";

/** Debounce configurable de las predicciones (ms). */
const SUGGEST_DEBOUNCE_MS = 120;
const INITIAL_VISIBLE = 40;
const MORE_STEP = 40;

const MODE_LABELS: Record<SearchMode, string> = {
  exact: "Exacta",
  related: "Relacionada (MCR 3.0)",
  broad: "Amplia (familia léxica)",
};

const MATCH_LABELS: Record<string, string> = {
  literal: "Frase literal",
  exact: "Exacta",
  "all-terms": "Todos los términos",
  family: "Familia léxica",
  synonym: "Sinónimo MCR",
  fragmented: "Fragmentada",
};

// Estado local de la sesión de búsqueda.
let mode: SearchMode = "exact";
let phraseChoice: PhraseMode | null = null;
let selectedVersionId = state.currentVersionId;
let testament: TestamentFilter = "all";
let bookFile: string | null = null;
let chapter: number | null = null;
let versionTouched = false;
let booksCache: BookEntry[] = [];
let versionsCache: VersionInfo[] = [];
let lastPlan: SearchPlan | null = null;
let lastResponse: SearchResponse | null = null;
let visibleCount = INITIAL_VISIBLE;
let historyExpanded = false;
let debounceTimer: number | null = null;
let suggestSeq = 0;
let suggestions: Suggestion[] = [];
let activeSuggestion = -1;
let lexiconData: LexiconData | null = null;

function catalog(): CatalogBook[] {
  return booksCache.map((b) => ({ file: b.file, bookName: b.bookName, chapters: b.chapters }));
}

function currentDraft(): FilterDraft {
  return { testament, bookFile, chapter };
}

function applyDraft(next: FilterDraft): void {
  testament = next.testament;
  bookFile = next.bookFile;
  chapter = next.chapter;
}

function updateClearButton(): void {
  const input = byId<HTMLInputElement>("search-input");
  const clear = byId("search-clear-btn");
  if (input && clear) clear.hidden = input.value.length === 0;
}

function updatePhraseUI(): void {
  const input = byId<HTMLInputElement>("search-input");
  const box = byId("search-phrase");
  if (!input || !box) return;
  const info = analyzePhrase(input.value);
  if (!info.isPhrase) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  const effective = phraseChoice ?? info.recommended;
  box.querySelectorAll<HTMLInputElement>('input[name="search-phrase-mode"]').forEach((el) => {
    el.checked = el.value === effective;
  });
}

function updateFilterSummary(): void {
  const summary = byId("search-filters-summary");
  if (!summary) return;
  const versionLabel =
    selectedVersionId === "all"
      ? "Todas las versiones"
      : versionsCache.find((v) => v.id === selectedVersionId)?.shortName || selectedVersionId;
  const parts = [versionLabel];
  if (testament === "ot") parts.push("Antiguo Testamento");
  if (testament === "nt") parts.push("Nuevo Testamento");
  if (bookFile) {
    const book = booksCache.find((b) => b.file === bookFile);
    parts.push(`${book?.bookName || bookFile}${chapter !== null ? ` ${chapter}` : ""}`);
  }
  summary.textContent = `Filtros: ${parts.join(" · ")}`;
}

function fillVersionSelect(): void {
  const select = byId<HTMLSelectElement>("search-filter-version");
  if (!select) return;
  const options = [`<option value="all">Todas las versiones</option>`];
  for (const v of versionsCache) {
    options.push(`<option value="${escapeHtml(v.id)}">${escapeHtml(v.name)} (${escapeHtml(v.shortName)})</option>`);
  }
  select.innerHTML = options.join("");
  if (selectedVersionId !== "all" && !versionsCache.some((v) => v.id === selectedVersionId)) {
    selectedVersionId = versionsCache.some((v) => v.id === state.currentVersionId) ? state.currentVersionId : versionsCache[0]?.id || "rv1909";
  }
  select.value = selectedVersionId;
}

function fillBookSelect(): void {
  const select = byId<HTMLSelectElement>("search-filter-book");
  if (!select) return;
  const books = booksForTestament(catalog(), testament);
  select.innerHTML =
    `<option value="">Todos los libros</option>` +
    books.map((b) => `<option value="${escapeHtml(b.file)}">${escapeHtml(b.bookName)}</option>`).join("");
  if (bookFile && !books.some((b) => b.file === bookFile)) bookFile = null;
  select.value = bookFile || "";
  select.disabled = false;
}

function fillChapterSelect(): void {
  const select = byId<HTMLSelectElement>("search-filter-chapter");
  if (!select) return;
  const chapters = chaptersForBook(catalog(), bookFile);
  if (!bookFile || chapters.length === 0) {
    select.innerHTML = `<option value="">Todos</option>`;
    select.value = "";
    select.disabled = true;
    chapter = null;
    return;
  }
  select.disabled = false;
  select.innerHTML =
    `<option value="">Todos</option>` +
    chapters.map((c) => `<option value="${c}">Capítulo ${c}</option>`).join("");
  if (chapter !== null && !chapters.includes(chapter)) chapter = null;
  select.value = chapter !== null ? String(chapter) : "";
}

function syncFilterSelects(): void {
  fillVersionSelect();
  const testamentSelect = byId<HTMLSelectElement>("search-filter-testament");
  if (testamentSelect) testamentSelect.value = testament;
  fillBookSelect();
  fillChapterSelect();
  updateFilterSummary();
}

function buildChrome(): void {
  const scroll = document.querySelector<HTMLElement>("#view-buscador .search-scroll");
  const bar = scroll?.querySelector<HTMLElement>(".search-bar");
  if (!scroll || !bar) return;
  // Botón para limpiar la consulta dentro de la barra existente.
  if (!byId("search-clear-btn")) {
    const clear = document.createElement("button");
    clear.id = "search-clear-btn";
    clear.type = "button";
    clear.className = "search-clear-btn";
    clear.setAttribute("aria-label", "Limpiar consulta");
    clear.title = "Limpiar consulta";
    clear.innerHTML = `<span aria-hidden="true">✕</span>`;
    clear.hidden = true;
    bar.appendChild(clear);
  }
  if (!byId("search-suggestions")) {
    const frag = document.createElement("div");
    frag.innerHTML = `
      <div id="search-suggestions" class="search-suggestions" role="listbox" aria-label="Sugerencias de búsqueda" hidden></div>
      <div id="search-phrase" class="search-phrase" hidden>
        <div class="search-phrase-options" role="radiogroup" aria-label="Modalidad de frase">
          <label class="search-radio"><input type="radio" name="search-phrase-mode" value="literal" /> <span>Literal</span></label>
          <label class="search-radio"><input type="radio" name="search-phrase-mode" value="fragmented" /> <span>Fragmentada</span></label>
        </div>
      </div>
      <section class="search-modes" aria-label="Modo de búsqueda">
        <div class="search-segmented" role="radiogroup" aria-label="Modo de búsqueda">
          <button type="button" class="search-mode-btn" data-search-mode="exact" role="radio" aria-checked="true">Exacta</button>
          <button type="button" class="search-mode-btn" data-search-mode="related" role="radio" aria-checked="false">Relacionada</button>
          <button type="button" class="search-mode-btn" data-search-mode="broad" role="radio" aria-checked="false">Amplia</button>
        </div>
      </section>
      <details id="search-filters" class="search-filters">
        <summary><span id="search-filters-summary">Filtros</span></summary>
        <div class="search-filter-grid">
          <label class="search-field">
            <span>Versión</span>
            <select id="search-filter-version" aria-label="Versión bíblica"></select>
          </label>
          <label class="search-field">
            <span>Testamento</span>
            <select id="search-filter-testament" aria-label="Testamento">
              <option value="all">Todos</option>
              <option value="ot">Antiguo Testamento</option>
              <option value="nt">Nuevo Testamento</option>
            </select>
          </label>
          <label class="search-field">
            <span>Libro</span>
            <select id="search-filter-book" aria-label="Libro"></select>
          </label>
          <label class="search-field">
            <span>Capítulo</span>
            <select id="search-filter-chapter" aria-label="Capítulo" disabled></select>
          </label>
        </div>
      </details>
      <section id="search-history-section" class="search-history" aria-label="Historial de búsquedas">
        <div class="search-history-head">
          <h3>Historial</h3>
          <div class="search-history-actions">
            <button type="button" id="search-history-toggle" class="m3-btn btn-text search-mini-btn" hidden>Ver todo</button>
            <button type="button" id="search-history-clear" class="m3-btn btn-text search-mini-btn" hidden>Limpiar</button>
          </div>
        </div>
        <div id="search-history-list" class="search-history-list"></div>
      </section>
    `;
    // Inserta los bloques nuevos justo después de la barra y antes del estado/resultados.
    const nodes = Array.from(frag.children);
    let anchor: Element = bar;
    for (const node of nodes) {
      anchor.insertAdjacentElement("afterend", node);
      anchor = node;
    }
  }
}

function updateModeUI(): void {
  document.querySelectorAll<HTMLButtonElement>("[data-search-mode]").forEach((btn) => {
    const active = btn.dataset.searchMode === mode;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-checked", String(active));
  });
}

function renderHistory(): void {
  const listEl = byId("search-history-list");
  if (!listEl) return;
  const entries = listSearchHistory();
  const toggleBtn = byId<HTMLButtonElement>("search-history-toggle");
  const clearBtn = byId<HTMLButtonElement>("search-history-clear");
  if (clearBtn) clearBtn.hidden = entries.length === 0;
  if (toggleBtn) {
    toggleBtn.hidden = entries.length <= 6;
    toggleBtn.textContent = historyExpanded ? "Ver menos" : `Ver todo (${entries.length})`;
  }
  if (entries.length === 0) {
    listEl.innerHTML = `<p class="search-empty-note">Aún no hay búsquedas recientes.</p>`;
    return;
  }
  const shown = historyExpanded ? entries : entries.slice(0, 6);
  listEl.innerHTML = shown
    .map((e) => {
      const versionLabel =
        e.versionId === "all"
          ? "Todas"
          : versionsCache.find((v) => v.id === e.versionId)?.shortName || e.versionId;
      const filters = [
        MODE_LABELS[e.mode] || e.mode,
        e.phraseMode === "literal" ? "literal" : e.phraseMode === "fragmented" ? "fragmentada" : null,
        versionLabel,
        e.testament === "ot" ? "AT" : e.testament === "nt" ? "NT" : null,
        e.bookFile ? `${booksCache.find((b) => b.file === e.bookFile)?.bookName || e.bookFile}${e.chapter != null ? ` ${e.chapter}` : ""}` : null,
      ]
        .filter(Boolean)
        .join(" · ");
      return `<div class="search-history-item" data-history-id="${escapeHtml(e.id)}">
        <button type="button" class="search-history-main" data-history-restore="${escapeHtml(e.id)}" title="Recuperar búsqueda">
          <span class="search-history-query">${escapeHtml(e.query)}</span>
          <span class="search-history-meta">${escapeHtml(filters)}</span>
        </button>
        <button type="button" class="search-history-del" data-history-delete="${escapeHtml(e.id)}" aria-label="Eliminar búsqueda ${escapeHtml(e.query)}">✕</button>
      </div>`;
    })
    .join("");
}

function hideSuggestions(): void {
  const box = byId("search-suggestions");
  if (!box) return;
  box.hidden = true;
  box.innerHTML = "";
  suggestions = [];
  activeSuggestion = -1;
}

function renderSuggestions(): void {
  const box = byId("search-suggestions");
  if (!box) return;
  if (suggestions.length === 0) {
    hideSuggestions();
    return;
  }
  box.hidden = false;
  box.innerHTML = suggestions
    .map((s, i) => {
      const src = s.source === "history" ? "Historial" : s.source === "mcr" ? "MCR" : "Biblia";
      return `<button type="button" class="search-suggestion${i === activeSuggestion ? " active" : ""}" role="option" aria-selected="${i === activeSuggestion}" data-suggestion-index="${i}">
        <span class="search-suggestion-value">${escapeHtml(s.value)}</span>
        <span class="search-suggestion-src">${src}</span>
      </button>`;
    })
    .join("");
}

async function updateSuggestions(): Promise<void> {
  const input = byId<HTMLInputElement>("search-input");
  if (!input) return;
  const raw = input.value;
  const seq = ++suggestSeq;
  const prefix = raw.trim();
  if (!prefix) {
    hideSuggestions();
    return;
  }
  try {
    if (!lexiconData) lexiconData = await loadLexicon();
  } catch {
    lexiconData = null;
  }
  let mcrLemmas: string[] = [];
  if (prefix.length >= 2) {
    try {
      const shard = await loadMcrShard(invPrefix(prefix.toLowerCase()));
      if (shard) mcrLemmas = Object.keys(shard);
    } catch {
      mcrLemmas = [];
    }
  }
  if (seq !== suggestSeq) return;
  const history = listSearchHistory().map((h) => h.query);
  suggestions = buildSuggestions({
    prefix,
    history,
    corpus: lexiconData?.rows || [],
    mcrLemmas,
  });
  activeSuggestion = -1;
  renderSuggestions();
}

function scheduleSuggestions(): void {
  if (debounceTimer !== null) window.clearTimeout(debounceTimer);
  debounceTimer = window.setTimeout(() => {
    debounceTimer = null;
    void updateSuggestions();
  }, SUGGEST_DEBOUNCE_MS);
}

function selectSuggestion(index: number): void {
  const s = suggestions[index];
  if (!s) return;
  const input = byId<HTMLInputElement>("search-input");
  if (input) input.value = s.value;
  hideSuggestions();
  updateClearButton();
  updatePhraseUI();
  void runSearch();
}

function renderResults(): void {
  const resultsEl = byId("search-results");
  if (!resultsEl) return;
  const response = lastResponse;
  const plan = lastPlan;
  if (!response || !plan || response.results.length === 0) {
    resultsEl.innerHTML = "";
    return;
  }
  const dsp = (token: string) => plan.displays?.[token] || token;
  const versionOrder = versionsCache.map((v) => v.id);
  // Las coincidencias por sinónimo o familia se integran en la misma lista.
  // En modos relacionada/amplia van primero para que sean visibles; dentro de
  // cada bloque se mantiene el orden canónico (libro, capítulo y versículo).
  const results = response.results;
  const hasExpanded = results.some((r) => r.matchType === "synonym" || r.matchType === "family");
  const expandedFirst = plan.mode !== "exact";
  const ordered = expandedFirst
    ? [
        ...results
          .filter((r) => r.matchType === "synonym" || r.matchType === "family")
          .sort((a, b) => compareCanonical(a, b, versionOrder)),
        ...results
          .filter((r) => r.matchType !== "synonym" && r.matchType !== "family")
          .sort((a, b) => compareCanonical(a, b, versionOrder)),
      ]
    : results;
  const groups = groupResults(ordered, catalog(), versionOrder, { preserveOrder: expandedFirst });
  const totalGrouped = groups.reduce((sum, t) => sum + t.books.reduce((s, b) => s + b.results.length, 0), 0);
  let remaining = visibleCount;
  let rendered = 0;
  let html = "";
  if (!hasExpanded && plan.mode !== "exact") {
    const terms = [
      ...(plan.diagnostics?.mcr?.synonyms || []).map((s) => dsp(s.token)),
      ...(plan.diagnostics?.family?.inflections || []).map((v) => dsp(v.token)),
      ...(plan.diagnostics?.family?.derivations || []).map((v) => dsp(v.token)),
    ];
    if (terms.length > 0) {
      const kind = plan.mode === "related" ? "sinónimo" : "familia";
      html += `<p class="search-more-info search-related-empty">Sin coincidencias por ${kind} con los filtros actuales (${escapeHtml([...new Set(terms)].join(", "))} no aparecen en este filtro).</p>`;
    }
  }
  for (const tGroup of groups) {
    if (remaining <= 0) break;
    let testamentHtml = "";
    for (const bGroup of tGroup.books) {
      if (remaining <= 0) break;
      const items: string[] = [];
      for (const r of bGroup.results) {
        if (remaining <= 0) break;
        items.push(resultHtml(r, plan));
        remaining -= 1;
        rendered += 1;
      }
      if (items.length > 0) {
        testamentHtml += `<section class="search-book-group" aria-label="${escapeHtml(bGroup.bookName)}">
          <h4 class="search-book-title">${escapeHtml(bGroup.bookName)}</h4>
          ${items.join("")}
        </section>`;
      }
    }
    if (testamentHtml) {
      html += `<section class="search-testament-group" data-testament="${tGroup.testament}">
        <h3 class="search-testament-title">${escapeHtml(tGroup.title)}</h3>
        ${testamentHtml}
      </section>`;
    }
  }
  if (rendered < totalGrouped) {
    html += `<div class="search-more-wrap">
      <span class="search-more-info">Mostrando ${rendered} de ${totalGrouped}${response.truncated ? " (resultados limitados)" : ""}</span>
      <button type="button" id="search-more" class="m3-btn btn-tonal">Ver más</button>
    </div>`;
  } else if (response.truncated) {
    html += `<p class="search-more-info">Resultados limitados a ${response.results.length} de ${response.total}. Afina los filtros para ver más.</p>`;
  }
  resultsEl.innerHTML = html;
}

function resultHtml(r: SearchResult, plan: SearchPlan): string {
  const dsp = (token: string) => plan.displays?.[token] || token;
  const lit = plan.literalTokens && plan.literalTokens.length > 1 ? plan.literalTokens : null;
  const highlighted = highlightVerse(r.text, r.matchedTerms, lit).html;
  const relTerms = r.matchedTerms.filter((t) => t.kind !== "original" || (r.matchType === "fragmented" && t.kind === "original"));
  const originals = r.matchedTerms.filter((t) => t.kind === "original");
  const showTerms = r.matchType === "synonym" || r.matchType === "family"
    ? r.matchedTerms.filter((t) => t.kind !== "original")
    : relTerms.filter((t) => t.kind !== "original");
  let detail = "";
  if (showTerms.length > 0) {
    const kinds = new Set(showTerms.map((t) => t.kind));
    const label = kinds.has("family") ? "familia" : "sinónimo";
    const list = showTerms
      .slice(0, 4)
      .map((t) => `${dsp(t.token)}${t.relation ? ` (${t.relation === "inflection" ? "flexión" : "derivación"})` : ""}${t.synsetId ? ` · ${t.synsetId}` : ""}`)
      .join(", ");
    detail = `<span class="search-match-detail">Coincidencia por ${escapeHtml(label)}: ${escapeHtml(list)}</span>`;
  } else if (r.matchType === "fragmented" && originals.length > 0) {
    detail = `<span class="search-match-detail">Términos: ${escapeHtml(originals.map((t) => dsp(t.token)).join(", "))}</span>`;
  }
  const versionLabel = r.versionLabel || (r.versionId === "all" ? "Todas" : r.versionId);
  return `<button type="button" class="m3-card search-result" data-version="${escapeHtml(r.versionId)}" data-file="${escapeHtml(r.bookFile)}" data-chapter="${r.chapter}" data-verse="${r.verse}">
    <span class="search-result-head">
      <span class="search-ref">${escapeHtml(r.ref)}</span>
      <span class="search-version-chip">${escapeHtml(versionLabel)}</span>
      <span class="search-kind search-kind-${escapeHtml(r.matchType)}">${escapeHtml(MATCH_LABELS[r.matchType] || r.matchType)}</span>
    </span>
    <span class="search-text">${highlighted}</span>
    ${detail}
  </button>`;
}

function currentFilters(): SearchFilters {
  const versionIds =
    selectedVersionId === "all"
      ? versionsCache.map((v) => v.id)
      : [selectedVersionId];
  return { versionIds, testament, bookFile, chapter };
}

async function runSearch(): Promise<void> {
  const input = byId<HTMLInputElement>("search-input");
  const statusEl = byId("search-status");
  if (!input) return;
  const query = input.value;
  state.searchQuery = query;
  const normalized = analyzePhrase(query);
  if (state.searchAbortController) {
    state.searchAbortController.abort();
    state.searchAbortController = null;
  }
  lastResponse = null;
  lastPlan = null;
  state.searchResults = [];
  renderResults();
  const resultsEl = byId("search-results");
  if (normalized.tokens.length === 0 || normalized.tokens.join(" ").length < 2) {
    if (statusEl) statusEl.textContent = query.trim().length === 0 ? "" : "Escribe al menos 2 caracteres.";
    return;
  }
  hideSuggestions();
  const controller = new AbortController();
  state.searchAbortController = controller;
  if (statusEl) statusEl.textContent = "Buscando…";
  if (resultsEl) resultsEl.innerHTML = skeletonHtml("search", 4);

  try {
    const [books, versions] = await Promise.all([ensureBooks(), ensureVersions().catch(() => state.versions)]);
    booksCache = books;
    versionsCache = versions || state.versions;
    const phraseMode: PlanPhraseMode | null = normalized.isPhrase
      ? phraseChoice ?? normalized.recommended
      : null;
    const plan = await buildSearchPlan({
      query,
      mode,
      phraseMode,
      filters: currentFilters(),
      books: booksCache.map((b) => ({ file: b.file, bookName: b.bookName })),
      versions: versionsCache.map((v) => ({ id: v.id, shortName: v.shortName })),
    });
    if (controller.signal.aborted) return;
    lastPlan = plan;
    const response = await searchBible(plan, { signal: controller.signal });
    if (controller.signal.aborted) return;
    lastResponse = response;
    state.searchResults = response.results;
    visibleCount = INITIAL_VISIBLE;
    state.searchVisibleCount = visibleCount;
    renderResults();
    if (statusEl) {
      if (response.results.length === 0) {
        statusEl.textContent = `Sin resultados para «${query.trim()}» en ${MODE_LABELS[mode]}.`;
      } else {
        const synonymCount = response.results.filter((r) => r.matchType === "synonym").length;
        const familyCount = response.results.filter((r) => r.matchType === "family").length;
        const expandedParts: string[] = [];
        if (mode === "related" && synonymCount > 0) expandedParts.push(`${synonymCount} por sinónimo`);
        if (mode !== "exact" && familyCount > 0) expandedParts.push(`${familyCount} por familia`);
        const expandedNote = expandedParts.length > 0 ? ` · ${expandedParts.join(" · ")}` : "";
        statusEl.textContent = `${response.total} resultado(s) · ${MODE_LABELS[mode]}${
          plan.isPhrase ? ` · ${plan.phraseMode === "literal" ? "frase literal" : "frase fragmentada"}` : ""
        }${expandedNote}${response.truncated ? ` · mostrando ${response.results.length}` : ""}`;
      }
    }
    // Guarda la búsqueda en el historial (sin bloquear la UI).
    if (response.results.length > 0) {
      void addSearchHistory({
        query: query.trim(),
        mode,
        phraseMode: plan.phraseMode,
        versionId: selectedVersionId,
        testament,
        bookFile,
        chapter,
      }).catch(() => {});
    }
  } catch (err) {
    if (controller.signal.aborted) return;
    console.error("Búsqueda fallida:", err);
    if (resultsEl) {
      resultsEl.innerHTML = `<div class="search-error">
        <p>No se pudo completar la búsqueda.</p>
        <button type="button" class="m3-btn btn-tonal" id="search-retry-btn">Reintentar</button>
      </div>`;
    }
    if (statusEl) statusEl.textContent = "No se pudo completar la búsqueda.";
  } finally {
    if (state.searchAbortController === controller) state.searchAbortController = null;
  }
}

function restoreHistory(id: string): void {
  const entry = listSearchHistory().find((e) => e.id === id);
  if (!entry) return;
  const input = byId<HTMLInputElement>("search-input");
  if (input) input.value = entry.query;
  mode = entry.mode;
  phraseChoice = entry.phraseMode;
  versionTouched = true;
  if (entry.versionId === "all") {
    selectedVersionId = "all";
  } else if (versionsCache.some((v) => v.id === entry.versionId)) {
    selectedVersionId = entry.versionId;
  } else {
    selectedVersionId = state.currentVersionId;
  }
  let draft: FilterDraft = {
    testament: entry.testament,
    bookFile: entry.bookFile,
    chapter: entry.chapter,
  };
  draft = reconcileFilters(catalog(), { testament: "all", bookFile: null, chapter: null }, {
    testament: draft.testament,
    bookFile: draft.bookFile,
    chapter: draft.chapter,
  });
  applyDraft(draft);
  updateModeUI();
  syncFilterSelects();
  updateClearButton();
  updatePhraseUI();
  void runSearch();
}

function onResultsClick(e: MouseEvent): void {
  const target = e.target as Element;
  if (target.closest("#search-more")) {
    visibleCount += MORE_STEP;
    state.searchVisibleCount = visibleCount;
    renderResults();
    return;
  }
  if (target.closest("#search-retry-btn")) {
    void runSearch();
    return;
  }
  const card = target.closest<HTMLElement>(".search-result");
  if (!card) return;
  const file = card.getAttribute("data-file");
  const chapterNum = parseInt(card.getAttribute("data-chapter") || "", 10);
  const verse = parseInt(card.getAttribute("data-verse") || "", 10);
  const versionId = card.getAttribute("data-version") || undefined;
  if (file && Number.isFinite(chapterNum)) {
    const targetVerse = Number.isFinite(verse) ? verse : null;
    if (hasAction("reading:openVersion")) {
      void runAction("reading:openVersion", file, chapterNum, targetVerse, versionId);
    } else {
      void runAction("reading:navigate", file, chapterNum, targetVerse);
    }
  }
}

function onHistoryClick(e: MouseEvent): void {
  const target = e.target as Element;
  const del = target.closest<HTMLElement>("[data-history-delete]");
  if (del) {
    const id = del.dataset.historyDelete;
    if (id) void deleteSearchHistory(id).catch(() => {});
    return;
  }
  const restore = target.closest<HTMLElement>("[data-history-restore]");
  if (restore) {
    const id = restore.dataset.historyRestore;
    if (id) restoreHistory(id);
  }
}

function bindUI(): void {
  const input = byId<HTMLInputElement>("search-input");
  const btn = byId("search-btn");
  const clearBtn = byId("search-clear-btn");
  const suggestionsEl = byId("search-suggestions");
  const resultsEl = byId("search-results");

  btn?.addEventListener("click", () => void runSearch());
  clearBtn?.addEventListener("click", () => {
    if (!input) return;
    input.value = "";
    updateClearButton();
    updatePhraseUI();
    hideSuggestions();
    state.searchQuery = "";
    lastResponse = null;
    lastPlan = null;
    state.searchResults = [];
    renderResults();
    const statusEl = byId("search-status");
    if (statusEl) statusEl.textContent = "";
    input.focus();
  });

  input?.addEventListener("input", () => {
    updateClearButton();
    updatePhraseUI();
    scheduleSuggestions();
  });
  input?.addEventListener("keydown", (e) => {
    const box = byId("search-suggestions");
    if (box && !box.hidden && suggestions.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        activeSuggestion = nextSuggestionIndex(activeSuggestion, 1, suggestions.length);
        renderSuggestions();
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        activeSuggestion = nextSuggestionIndex(activeSuggestion, -1, suggestions.length);
        renderSuggestions();
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        hideSuggestions();
        return;
      }
      if (e.key === "Enter" && activeSuggestion >= 0) {
        e.preventDefault();
        selectSuggestion(activeSuggestion);
        return;
      }
    }
    if (e.key === "Enter") {
      e.preventDefault();
      void runSearch();
    }
  });

  suggestionsEl?.addEventListener("click", (e) => {
    const item = (e.target as Element).closest<HTMLElement>("[data-suggestion-index]");
    if (!item) return;
    const idx = parseInt(item.dataset.suggestionIndex || "", 10);
    if (Number.isFinite(idx)) selectSuggestion(idx);
  });

  document.addEventListener("click", (e) => {
    const target = e.target as Element;
    if (!target.closest(".search-bar") && !target.closest("#search-suggestions")) hideSuggestions();
  });

  document.querySelectorAll<HTMLButtonElement>("[data-search-mode]").forEach((btnEl) => {
    btnEl.addEventListener("click", () => {
      const next = btnEl.dataset.searchMode as SearchMode;
      if (next !== "exact" && next !== "related" && next !== "broad") return;
      const changed = next !== mode;
      mode = next;
      updateModeUI();
      const input = byId<HTMLInputElement>("search-input");
      if (changed && input && input.value.trim().length > 0) void runSearch();
    });
  });

  byId("search-phrase")?.addEventListener("change", (e) => {
    const target = e.target as HTMLInputElement;
    if (target.name === "search-phrase-mode" && (target.value === "literal" || target.value === "fragmented")) {
      phraseChoice = target.value;
      const input = byId<HTMLInputElement>("search-input");
      if (input && input.value.trim().length > 0) void runSearch();
    }
  });

  byId<HTMLSelectElement>("search-filter-version")?.addEventListener("change", (e) => {
    selectedVersionId = (e.target as HTMLSelectElement).value;
    versionTouched = true;
    updateFilterSummary();
  });
  byId<HTMLSelectElement>("search-filter-testament")?.addEventListener("change", (e) => {
    const next = (e.target as HTMLSelectElement).value as TestamentFilter;
    applyDraft(reconcileFilters(catalog(), currentDraft(), { testament: next }));
    syncFilterSelects();
  });
  byId<HTMLSelectElement>("search-filter-book")?.addEventListener("change", (e) => {
    const nextBook = (e.target as HTMLSelectElement).value || null;
    applyDraft(reconcileFilters(catalog(), currentDraft(), { bookFile: nextBook }));
    syncFilterSelects();
  });
  byId<HTMLSelectElement>("search-filter-chapter")?.addEventListener("change", (e) => {
    const raw = (e.target as HTMLSelectElement).value;
    const nextChapter = raw ? parseInt(raw, 10) : null;
    applyDraft(reconcileFilters(catalog(), currentDraft(), { chapter: nextChapter }));
    syncFilterSelects();
  });

  resultsEl?.addEventListener("click", onResultsClick);
  byId("search-history-section")?.addEventListener("click", (e) => {
    const target = e.target as Element;
    if (target.closest("#search-history-toggle")) {
      historyExpanded = !historyExpanded;
      renderHistory();
      return;
    }
    if (target.closest("#search-history-clear")) {
      void clearSearchHistory().catch(() => {});
      return;
    }
    onHistoryClick(e);
  });
  byId("search-back-btn")?.addEventListener("click", () => showView(state.searchReturnView));

  onSearchHistoryChanged(() => renderHistory());
}

function openSearchFrom(from: ViewName): void {
  state.searchReturnView = from === "buscador" ? "home" : from;
  closeSheet();
  if (from !== "buscador") {
    // Nueva sesión desde el lector (o Home): la versión activa es el filtro inicial.
    versionTouched = false;
    selectedVersionId = state.currentVersionId;
  }
  showView("buscador");
}

function openSearchWithQuery(query: string): void {
  openSearchFrom(state.currentView);
  const input = byId<HTMLInputElement>("search-input");
  if (input) input.value = query;
  state.searchQuery = query;
  updateClearButton();
  updatePhraseUI();
  void runSearch();
}

function initSearch(): void {
  buildChrome();
  bindUI();
  updateModeUI();
  updateClearButton();
  updatePhraseUI();
  renderHistory();
  void ensureSearchHistoryLoaded().then(() => renderHistory()).catch(() => renderHistory());
  // Carga anticipada y silenciosa de catálogos para selectores e historial.
  void Promise.all([ensureBooks(), ensureVersions().catch(() => state.versions)])
    .then(([books, versions]) => {
      booksCache = books;
      versionsCache = versions || state.versions;
      if (!versionTouched) selectedVersionId = state.currentVersionId;
      syncFilterSelects();
      renderHistory();
    })
    .catch(() => {});
  void loadLexicon().then((data) => { lexiconData = data; }).catch(() => {});
}

export function register(): void {
  registerView({
    id: "buscador",
    onShow: () => {
      void Promise.all([ensureBooks(), ensureVersions().catch(() => state.versions)])
        .then(([books, versions]) => {
          booksCache = books;
          versionsCache = versions || state.versions;
          if (!versionTouched) selectedVersionId = state.currentVersionId;
          syncFilterSelects();
          renderHistory();
        })
        .catch(() => {});
      window.setTimeout(() => byId<HTMLInputElement>("search-input")?.focus(), 40);
    },
  });
  registerAction("search:open", (from?: ViewName) => openSearchFrom(from ?? state.currentView));
  registerAction("search:query", (query: string) => openSearchWithQuery(String(query ?? "")));
  registerGlobalTool({
    key: "buscador",
    label: "Buscador",
    short: "RV1909",
    ico: "search",
    open: () => openSearchFrom(state.currentView),
  });
  registerInit(initSearch);
}
