import { searchLexical, normalizeQuery } from "../../core/search/lexical.ts";
import { skeletonHtml } from "../../ui/skeleton.ts";
import { state, type ViewName } from "../../app/state.ts";
import { escapeHtml, byId } from "../../app/data.ts";
import { closeSheet } from "../../app/sheet.ts";
import { showView } from "../../app/router.ts";
import {
  registerAction,
  registerGlobalTool,
  registerInit,
  registerView,
  runAction,
} from "../../app/registry.ts";
function highlightMatch(text: string, query: string): string {
  const q = normalizeQuery(query);
  if (!q) return escapeHtml(text);
  const normText = normalizeQuery(text);
  const idx = normText.indexOf(q);
  if (idx < 0) return escapeHtml(text);

  const map: number[] = [];
  let norm = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const n = ch.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    if (/\s/.test(n)) {
      if (norm.length > 0 && norm[norm.length - 1] !== " ") {
        norm += " ";
        map.push(i);
      }
      continue;
    }
    for (let k = 0; k < n.length; k++) {
      norm += n[k];
      map.push(i);
    }
  }
  const startOrig = map[idx];
  const endOrig = map[idx + q.length - 1];
  if (startOrig === undefined || endOrig === undefined) return escapeHtml(text);
  const before = text.slice(0, startOrig);
  const match = text.slice(startOrig, endOrig + 1);
  const after = text.slice(endOrig + 1);
  return escapeHtml(before) + "<mark>" + escapeHtml(match) + "</mark>" + escapeHtml(after);
}

function renderSearchResults(): void {
  const resultsEl = byId("search-results");
  if (!resultsEl) return;

  const qn = normalizeQuery(state.searchQuery);
  if (qn.length < 2 || state.searchResults.length === 0) {
    resultsEl.innerHTML = "";
    return;
  }

  const shown = state.searchResults.slice(0, state.searchVisibleCount);
  let html = shown
    .map(
      (r) => `<button type="button" class="m3-card search-result" data-file="${r.bookFile}" data-chapter="${r.chapter}" data-verse="${r.number}">
      <span class="search-ref">${escapeHtml(r.ref)}</span>
      <span class="search-text">${highlightMatch(r.text, state.searchQuery)}</span>
    </button>`
    )
    .join("");

  if (state.searchVisibleCount < state.searchResults.length) {
    html += `<button id="search-more" class="m3-btn btn-tonal">Ver más</button>`;
  }

  resultsEl.innerHTML = html;
}

function onSearchResultsClick(e: MouseEvent): void {
  const target = e.target as Element;
  if (target.closest("#search-more")) {
    state.searchVisibleCount += 50;
    renderSearchResults();
    return;
  }
  const card = target.closest(".search-result");
  if (!card) return;
  const file = card.getAttribute("data-file");
  const chapter = parseInt(card.getAttribute("data-chapter") || "", 10);
  const verse = parseInt(card.getAttribute("data-verse") || "", 10);
  if (file && Number.isFinite(chapter)) {
    // Se salta por número de versículo: el id guardado es de RV1909.
    void runAction("reading:navigate", file, chapter, Number.isFinite(verse) ? verse : null);
  }
}

async function runSearch(): Promise<void> {
  const input = byId<HTMLInputElement>("search-input");
  const statusEl = byId("search-status");
  if (!input) return;
  state.searchQuery = input.value;
  const qn = normalizeQuery(state.searchQuery);

  if (state.searchAbortController) {
    state.searchAbortController.abort();
    state.searchAbortController = null;
  }
  state.searchResults = [];
  state.searchVisibleCount = 50;
  renderSearchResults();

  if (qn.length < 2) {
    if (statusEl) statusEl.textContent = qn.length === 0 ? "" : "Escribe al menos 2 caracteres.";
    return;
  }

  state.searchAbortController = new AbortController();
  const signal = state.searchAbortController.signal;
  if (statusEl) statusEl.textContent = "";
  const resultsEl = byId("search-results");
  if (resultsEl) resultsEl.innerHTML = skeletonHtml("search", 4);

  try {
    await searchLexical(state.searchQuery, {
      signal,
      onBatch: (results) => {
        if (signal.aborted) return;
        state.searchResults = results;
        renderSearchResults();
      },
    });
    if (statusEl && !signal.aborted) {
      if (state.searchResults.length === 0) statusEl.textContent = `Sin resultados para «${state.searchQuery}».`;
      else statusEl.textContent = `${state.searchResults.length} resultado(s)`;
    }
  } catch (err) {
    if (!signal.aborted) {
      console.error("Búsqueda fallida:", err);
      if (resultsEl) resultsEl.innerHTML = "";
      if (statusEl) statusEl.textContent = "No se pudo completar la búsqueda.";
    }
  }
}

function openSearchFrom(from: ViewName): void {
  state.searchReturnView = from === "buscador" ? "home" : from;
  closeSheet();
  showView("buscador");
}

function openSearchWithQuery(query: string): void {
  openSearchFrom(state.currentView);
  const input = byId<HTMLInputElement>("search-input");
  if (input) input.value = query;
  state.searchQuery = query;
  void runSearch();
}

function initSearch(): void {
  const input = byId<HTMLInputElement>("search-input");
  const btn = byId("search-btn");
  renderSearchResults();
  btn?.addEventListener("click", () => void runSearch());
  input?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void runSearch();
    }
  });
  byId("search-results")?.addEventListener("click", onSearchResultsClick);
  byId("search-back-btn")?.addEventListener("click", () => showView(state.searchReturnView));
}
export function register(): void {
  registerView({
    id: "buscador",
    onShow: () => {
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
