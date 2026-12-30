/**
 * Feature: Diccionario bíblico (Aquifer Open Bible Dictionary, español, offline).
 * Punto de acceso: barra lateral → Recursos → Diccionario bíblico.
 * Acción contextual del lector: dictionary:lookupWord (una sola palabra).
 */
import { escapeHtml, byId } from "../../app/data.ts";
import { showView } from "../../app/router.ts";
import { openSheetView } from "../../app/sheet.ts";
import {
  hasAction,
  registerAction,
  registerGlobalTool,
  registerInit,
  registerView,
  runAction,
} from "../../app/registry.ts";
import { icon } from "../../ui/icons.ts";
import {
  loadDictionaryArticle,
  loadDictionaryManifest,
  loadDictionarySearchIndex,
  parseArticleRef,
  type DictionaryArticle,
  type DictionaryManifest,
} from "../../core/dictionary.ts";
import {
  isSingleWordSelection,
  searchDictionary,
  type DictionaryEntryType,
  type DictionarySearchEntry,
  type DictionarySearchResult,
} from "../../core/dictionarySearch.ts";
import "./styles.css";

const VIEW_ID = "diccionario";
const LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M", "N", "Ñ", "O", "P", "Q", "R", "S", "T", "U", "V", "W", "X", "Y", "Z"];
const TYPE_LABELS: Record<DictionaryEntryType, string> = {
  complete: "Artículo",
  brief: "Entrada breve",
  "pure-remission": "Remisión",
  bridge: "Entrada puente",
};

let manifest: DictionaryManifest | null = null;
let searchIndex: DictionarySearchEntry[] = [];
let indexById = new Map<string, DictionarySearchEntry>();
let dataPromise: Promise<void> | null = null;
let currentQuery = "";
let currentLetter = "";
let currentResults: DictionarySearchResult[] = [];
let currentArticle: DictionaryArticle | null = null;
let articleToken = 0;
let searchTimer = 0;
let viewReady = false;
let dataError = "";

function normalizeFirstLetter(text: string): string {
  const c = String(text ?? "")
    .trim()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .charAt(0)
    .toUpperCase();
  return /^[A-Z]$/.test(c) ? c : "#";
}

function typeLabel(type: DictionaryEntryType): string {
  return TYPE_LABELS[type] || "Artículo";
}

function ensureView(): HTMLElement | null {
  let section = byId(`view-${VIEW_ID}`);
  if (section) return section;
  const shell = document.querySelector(".shell");
  if (!shell) return null;
  section = document.createElement("section");
  section.id = `view-${VIEW_ID}`;
  section.className = "view view-diccionario";
  section.setAttribute("aria-label", "Diccionario bíblico");
  section.innerHTML = `
    <header class="sub-header dict-header">
      <button type="button" class="icon-btn" data-dict-action="home" aria-label="Volver" title="Volver">${icon("arrow_back")}</button>
      <h2>Diccionario bíblico</h2>
      <button type="button" class="icon-btn" data-dict-action="info" aria-label="Atribución y licencia" title="Atribución y licencia">${icon("info")}</button>
    </header>
    <div class="dict-searchbar">
      <span class="dict-search-ico" aria-hidden="true">${icon("search", { size: 20 })}</span>
      <input id="dict-search-input" class="dict-search-input" type="search" placeholder="Buscar término o alias…" aria-label="Buscar en el Diccionario bíblico" autocomplete="off" spellcheck="false" />
      <button type="button" id="dict-clear-btn" class="icon-btn dict-clear" data-dict-action="clear" aria-label="Limpiar búsqueda" title="Limpiar" hidden>${icon("close", { size: 20 })}</button>
    </div>
    <div class="dict-letters" id="dict-letters" role="group" aria-label="Navegación alfabética"></div>
    <div class="dict-scroll" id="dict-scroll">
      <div id="dict-status" class="dict-status" role="status" aria-live="polite"></div>
      <div id="dict-results" class="dict-results"></div>
      <div id="dict-article" class="dict-article" hidden></div>
    </div>`;
  shell.appendChild(section);
  section.addEventListener("click", onViewClick);
  const input = section.querySelector<HTMLInputElement>("#dict-search-input");
  input?.addEventListener("input", () => {
    currentQuery = input.value;
    currentLetter = "";
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => {
      void showSearchResults(currentQuery);
    }, 90);
  });
  input?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      window.clearTimeout(searchTimer);
      void showSearchResults(input.value);
    }
  });
  renderLetters();
  viewReady = true;
  return section;
}

function renderLetters(): void {
  const host = byId("dict-letters");
  if (!host) return;
  host.innerHTML =
    `<button type="button" class="dict-letter" data-dict-letter="" aria-pressed="${currentLetter === ""}">Todas</button>` +
    LETTERS.map(
      (l) =>
        `<button type="button" class="dict-letter" data-dict-letter="${l}" aria-pressed="${currentLetter === l}">${l}</button>`
    ).join("");
}

function setStatus(message: string): void {
  const el = byId("dict-status");
  if (el) el.textContent = message;
}

function ensureData(): Promise<void> {
  if (manifest && searchIndex.length) return Promise.resolve();
  if (!dataPromise) {
    dataPromise = Promise.all([loadDictionaryManifest(), loadDictionarySearchIndex()])
      .then(([m, idx]) => {
        manifest = m;
        searchIndex = idx;
        indexById = new Map(idx.map((e) => [e.id, e]));
        dataError = "";
      })
      .catch((err) => {
        console.error("Diccionario: no se pudieron cargar los datos", err);
        dataError = "No se pudo cargar el diccionario. Comprueba que los datos están instalados.";
        dataPromise = null;
      });
  }
  return dataPromise;
}

function showResultsPanel(): void {
  const results = byId("dict-results");
  const article = byId("dict-article");
  const letters = byId("dict-letters");
  if (results) results.hidden = false;
  if (article) article.hidden = true;
  if (letters) letters.hidden = false;
}

function showArticlePanel(): void {
  const results = byId("dict-results");
  const article = byId("dict-article");
  if (results) results.hidden = true;
  if (article) article.hidden = false;
}

function resultCardHtml(r: DictionarySearchResult): string {
  const target = r.target ? indexById.get(r.target) : undefined;
  const metaParts = [typeLabel(r.type)];
  if (target && target.id !== r.id) metaParts.push(`Ver: ${target.t}`);
  return `<button type="button" class="m3-card dict-result" data-dict-id="${escapeHtml(r.id)}">
    <span class="dict-result-title">${escapeHtml(r.title)}</span>
    <span class="dict-result-meta">${escapeHtml(metaParts.join(" · "))}</span>
  </button>`;
}

function renderResultsList(list: DictionarySearchResult[], statusText: string): void {
  const host = byId("dict-results");
  if (!host) return;
  setStatus(statusText);
  if (!list.length) {
    host.innerHTML = "";
    return;
  }
  const MAX = 120;
  host.innerHTML = list.slice(0, MAX).map(resultCardHtml).join("");
  if (list.length > MAX) {
    host.insertAdjacentHTML("beforeend", `<p class="dict-more-note">Mostrando ${MAX} de ${list.length} resultados. Escribe más para acotar.</p>`);
  }
}

async function showSearchResults(query: string): Promise<void> {
  ensureView();
  showResultsPanel();
  currentArticle = null;
  if (!manifest && !dataPromise) {
    setStatus("Cargando diccionario…");
  }
  await ensureData();
  if (dataError) {
    setStatus(dataError);
    const host = byId("dict-results");
    if (host) host.innerHTML = "";
    return;
  }
  const q = String(query ?? "").trim();
  currentQuery = q;
  const clearBtn = byId("dict-clear-btn");
  if (clearBtn) clearBtn.hidden = !q;
  if (q) {
    currentResults = searchDictionary(searchIndex, q, { limit: 200 });
    const status = currentResults.length
      ? `${currentResults.length} resultado(s) para «${q}»`
      : `No hay coincidencias para «${q}».`;
    renderResultsList(currentResults, status);
    return;
  }
  currentResults = [];
  if (currentLetter) {
    const letter = currentLetter === "Ñ" ? "N" : currentLetter;
    const list = searchIndex
      .filter((e) => normalizeFirstLetter(e.t) === letter)
      .map<DictionarySearchResult>((e) => ({ id: e.id, title: e.t, type: e.ty, score: 0, matchedBy: "partial", target: e.tg }));
    renderResultsList(list, `${list.length} entrada(s) que empiezan por ${currentLetter}`);
  } else {
    renderResultsList([], `${searchIndex.length.toLocaleString("es")} entradas. Escribe para buscar o elige una letra.`);
  }
}

function articleMetaHtml(article: DictionaryArticle): string {
  const badges = [`<span class="dict-badge dict-badge-${escapeHtml(article.type)}">${escapeHtml(typeLabel(article.type))}</span>`];
  if (article.category) badges.push(`<span class="dict-badge dict-badge-soft">${escapeHtml(article.category)}</span>`);
  const lines: string[] = [];
  if (article.originalTitle && article.originalTitle !== article.title) {
    lines.push(`<p class="dict-original">Título original: ${escapeHtml(article.originalTitle)}</p>`);
  }
  if (article.aliases.length) {
    lines.push(
      `<p class="dict-aliases"><span class="dict-aliases-label">También:</span> ${article.aliases
        .map((a) => `<span class="dict-alias">${escapeHtml(a)}</span>`)
        .join("")}</p>`
    );
  }
  return `<div class="dict-article-meta">${badges.join("")}${lines.join("")}</div>`;
}

function remissionNoticeHtml(article: DictionaryArticle): string {
  const notes: string[] = [];
  if (article.type === "pure-remission" || article.type === "bridge") {
    if (article.cycle && article.cycle.length > 1) {
      notes.push(
        `<div class="dict-note">Esta entrada forma parte de un ciclo de remisiones. Se muestra su texto original sin seguir el bucle.</div>`
      );
    }
    const target = article.resolvedTarget ? indexById.get(article.resolvedTarget) : undefined;
    if (target && target.id !== article.id) {
      notes.push(
        `<div class="dict-remission">Remisión a <button type="button" class="dict-xref" data-dict-id="${escapeHtml(
          target.id
        )}">${escapeHtml(target.t)}</button></div>`
      );
    } else if (article.brokenTargets.length) {
      notes.push(
        `<div class="dict-note">El destino de esta remisión no está disponible en español. Se conserva el texto original.</div>`
      );
    }
  } else if (article.brokenTargets.length) {
    notes.push(`<div class="dict-note">Algún enlace interno de esta entrada no está disponible en español.</div>`);
  }
  return notes.join("");
}

function refsHtml(article: DictionaryArticle, books: DictionaryManifest["bibleBooks"]): string {
  if (!article.refs?.length) return "";
  const items = article.refs
    .map((raw) => parseArticleRef(raw, books))
    .filter((r): r is NonNullable<typeof r> => !!r)
    .map((r) => {
      if (r.valid && r.start.file) {
        return `<button type="button" class="dict-bref dict-ref-chip" data-file="${escapeHtml(r.start.file)}" data-chapter="${
          r.start.chapter
        }" data-verse="${r.start.verse}" data-end-file="${escapeHtml(r.end.file || r.start.file)}" data-end-chapter="${
          r.end.chapter
        }" data-end-verse="${r.end.verse}" data-ref="${escapeHtml(r.label)}" title="${escapeHtml(r.label)}">${escapeHtml(
          r.label
        )}</button>`;
      }
      return `<span class="dict-ref-unavailable dict-ref-chip" title="Referencia no disponible en las versiones de 66 libros">${escapeHtml(
        r.label
      )} (no disponible)</span>`;
    });
  if (!items.length) return "";
  return `<section class="dict-refs" aria-label="Referencias bíblicas"><h3>Referencias bíblicas</h3><div class="dict-ref-list">${items.join(
    ""
  )}</div></section>`;
}

function attributionShortHtml(): string {
  const attr = manifest?.attribution;
  if (!attr) return "";
  return `<footer class="dict-article-source">
    Fuente: <strong>${escapeHtml(attr.title)}</strong> (español). ${escapeHtml(attr.adaptation)} © 2026 Mission Mutual.
    Licencia <a href="${escapeHtml(attr.license.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(attr.license.shortName)}</a>.
    <button type="button" class="dict-inline-link" data-dict-action="info">Ver atribución y cambios</button>
  </footer>`;
}

function renderArticle(article: DictionaryArticle, books: DictionaryManifest["bibleBooks"]): void {
  const host = byId("dict-article");
  if (!host) return;
  const hasPanelContext = !!currentQuery || !!currentLetter;
  host.innerHTML = `
    ${
      hasPanelContext
        ? `<button type="button" class="dict-back-results" data-dict-action="to-results">${icon("arrow_back", { size: 18 })}<span>Volver a resultados</span></button>`
        : ""
    }
    <article class="dict-entry" data-article-id="${escapeHtml(article.id)}">
      <h1 class="dict-entry-title">${escapeHtml(article.title)}</h1>
      ${articleMetaHtml(article)}
      ${remissionNoticeHtml(article)}
      <div class="dict-article-body">${article.content}</div>
      ${refsHtml(article, books)}
      ${attributionShortHtml()}
    </article>`;
  showArticlePanel();
  const scroll = byId("dict-scroll");
  if (scroll) scroll.scrollTop = 0;
}

async function openArticle(id: string): Promise<void> {
  ensureView();
  await ensureData();
  if (dataError) {
    setStatus(dataError);
    return;
  }
  const token = ++articleToken;
  showArticlePanel();
  const host = byId("dict-article");
  if (host) host.innerHTML = `<p class="dict-loading">Cargando artículo…</p>`;
  try {
    const article = await loadDictionaryArticle(id);
    if (token !== articleToken) return;
    if (!article) {
      if (host) {
        host.innerHTML = `<div class="dict-empty"><p>No se encontró la entrada solicitada.</p><button type="button" class="m3-btn btn-tonal" data-dict-action="to-results">Volver</button></div>`;
      }
      return;
    }
    currentArticle = article;
    renderArticle(article, manifest!.bibleBooks);
    const clearBtn = byId("dict-clear-btn");
    if (clearBtn) clearBtn.hidden = !currentQuery;
  } catch (err) {
    console.error("Diccionario: error al cargar artículo", err);
    if (token !== articleToken) return;
    if (host) host.innerHTML = `<div class="dict-empty"><p>No se pudo cargar la entrada.</p></div>`;
  }
}

function openAttributionSheet(): void {
  const attr = manifest?.attribution;
  if (!attr) {
    openSheetView("Atribución y licencia", `<p class="sheet-placeholder">Cargando atribución…</p>`);
    return;
  }
  const stats = manifest?.stats as { entries?: number; references?: { total?: number } } | undefined;
  const html = `<div class="dict-attribution">
    <h3>${escapeHtml(attr.title)} (${escapeHtml(attr.language)})</h3>
    <p>${escapeHtml(attr.adaptation)}</p>
    <p>© 2026 Mission Mutual. Obra adaptada y distribuida bajo <a href="${escapeHtml(
      attr.license.url
    )}" target="_blank" rel="noopener noreferrer">${escapeHtml(attr.license.name)}</a>.</p>
    <p>Repositorio original: <a href="${escapeHtml(attr.sourceRepository)}" target="_blank" rel="noopener noreferrer">${escapeHtml(
      attr.sourceRepository
    )}</a>${attr.version ? ` · versión ${escapeHtml(attr.version)}` : ""}${
      attr.sourceCommit ? ` · commit ${escapeHtml(attr.sourceCommit.slice(0, 12))}` : ""
    }.</p>
    ${
      stats?.entries
        ? `<p class="dict-attr-stats">${stats.entries.toLocaleString("es")} entradas en español${
            stats.references?.total ? ` · ${stats.references.total.toLocaleString("es")} referencias bíblicas` : ""
          }.</p>`
        : ""
    }
    <h4>Modificaciones realizadas por BSS</h4>
    <ul>${(attr.modifications || []).map((m) => `<li>${escapeHtml(m)}</li>`).join("")}</ul>
    <p class="dict-attr-license-note">La licencia del contenido importado (CC BY-SA 4.0) es independiente de la licencia MIT del código de BSS.</p>
  </div>`;
  openSheetView("Atribución y licencia", html);
}

function onViewClick(e: MouseEvent): void {
  const target = e.target as Element;
  const actionEl = target.closest<HTMLElement>("[data-dict-action]");
  if (actionEl) {
    const action = actionEl.dataset.dictAction;
    if (action === "home") {
      showView("home");
      return;
    }
    if (action === "info") {
      openAttributionSheet();
      return;
    }
    if (action === "clear") {
      const input = byId<HTMLInputElement>("dict-search-input");
      if (input) input.value = "";
      currentQuery = "";
      currentLetter = "";
      renderLetters();
      void showSearchResults("");
      return;
    }
    if (action === "to-results") {
      showResultsPanel();
      if (currentQuery || currentLetter) renderResultsList(currentResults, currentResults.length ? `${currentResults.length} resultado(s) para «${currentQuery}»` : "");
      else void showSearchResults("");
      return;
    }
  }
  const letterBtn = target.closest<HTMLElement>("[data-dict-letter]");
  if (letterBtn) {
    currentLetter = letterBtn.dataset.dictLetter || "";
    currentQuery = "";
    const input = byId<HTMLInputElement>("dict-search-input");
    if (input) input.value = "";
    renderLetters();
    void showSearchResults("");
    return;
  }
  const idEl = target.closest<HTMLElement>("[data-dict-id]");
  if (idEl) {
    const id = idEl.dataset.dictId;
    if (id) {
      e.preventDefault();
      void openArticle(id);
    }
    return;
  }
  const bref = target.closest<HTMLElement>(".dict-bref");
  if (bref) {
    e.preventDefault();
    const file = bref.dataset.file || "";
    const chapter = Number(bref.dataset.chapter || "");
    const verse = Number(bref.dataset.verse || "");
    if (file && Number.isFinite(chapter) && Number.isFinite(verse) && hasAction("reading:open")) {
      void runAction("reading:open", file, chapter, verse);
    }
  }
}

function initDictionary(): void {
  ensureView();
  injectDrawerEntry();
  // Precarga diferida: solo si el usuario abre el diccionario o lo consulta.
}

function injectDrawerEntry(): void {
  const nav = document.querySelector(".drawer-nav");
  if (!nav || nav.querySelector('[data-drawer-nav="diccionario"]')) return;
  const label = document.createElement("div");
  label.className = "drawer-section-label";
  label.textContent = "Recursos";
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "drawer-pill";
  btn.setAttribute("data-drawer-nav", "diccionario");
  btn.setAttribute("aria-label", "Diccionario bíblico");
  btn.innerHTML = `${icon("menu_book")}<span>Diccionario bíblico</span>`;
  nav.appendChild(label);
  nav.appendChild(btn);
}

function openDictionary(): void {
  ensureView();
  showView("diccionario");
}

async function lookupWord(word: string): Promise<void> {
  const raw = String(word ?? "").trim();
  if (!raw) return;
  if (!isSingleWordSelection(raw)) return;
  ensureView();
  showView("diccionario");
  await ensureData();
  const input = byId<HTMLInputElement>("dict-search-input");
  if (input) input.value = raw;
  currentQuery = raw;
  currentLetter = "";
  await showSearchResults(raw);
  const clearBtn = byId("dict-clear-btn");
  if (clearBtn) clearBtn.hidden = false;
  if (currentResults.length === 1) {
    await openArticle(currentResults[0].id);
  } else if (currentResults.length === 0) {
    showResultsPanel();
    setStatus(`No hay coincidencia para «${raw}».`);
  } else {
    showResultsPanel();
    setStatus(`${currentResults.length} coincidencias para «${raw}». Elige una entrada.`);
  }
}

export function register(): void {
  registerView({
    id: VIEW_ID,
    onShow: () => {
      ensureView();
      void ensureData().then(() => {
        if (!currentArticle) void showSearchResults(currentQuery);
      });
    },
  });
  registerAction("dictionary:open", () => openDictionary());
  registerAction("dictionary:openArticle", (id: string) => {
    ensureView();
    showView("diccionario");
    void openArticle(String(id ?? ""));
  });
  registerAction("dictionary:lookupWord", (word: string) => lookupWord(String(word ?? "")));
  registerGlobalTool({
    key: "diccionario",
    label: "Diccionario bíblico",
    short: "Aquifer (español)",
    ico: "menu_book",
    open: () => openDictionary(),
  });
  registerInit(initDictionary);
  void viewReady;
}
