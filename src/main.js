import { hello } from "./core/hello.js";
import { loadCorpus, getDocument, getSegment } from "./core/corpus.js";
import { TOOLS, toolById, renderMenu, getNote, saveNote } from "./core/tools.js";

const CORPUS_URL = "/public/data/genesis-rvr1909.json";

let corpus = null;
let selectedSegmentId = null;
let activeToolId = null;

function escapeHtml(str) {
  const div = document.createElement("div");
  div.appendChild(document.createTextNode(str));
  return div.innerHTML;
}

function renderLectura(c) {
  corpus = c;
  const doc = getDocument(corpus, "genesis");
  if (!doc) {
    renderError("No se encontró el documento Génesis.");
    return;
  }

  const container = document.getElementById("view-lectura");
  if (!container) return;

  const versesHtml = doc.segments
    .slice()
    .sort((a, b) => a.order - b.order)
    .map(
      (s) => `
      <div class="verse">
        <div class="verse-line">
          <span class="verse-number">${s.number}.</span>
          <p class="verse-text">${escapeHtml(s.text)}</p>
        </div>
        <div class="verse-actions">
          <button class="action-pill" data-tool="comentarios" data-segment-id="${s.id}">Comentarios</button>
          <button class="action-pill" data-tool="interlineal" data-segment-id="${s.id}">Interlineal</button>
          <button class="action-pill action-plus" data-tool="menu" data-segment-id="${s.id}">+</button>
        </div>
      </div>
    `
    )
    .join("");

  container.innerHTML = `
    <div class="card">
      <h2>${escapeHtml(corpus.title)} &mdash; ${escapeHtml(doc.title)}</h2>
      <div class="verses">${versesHtml}</div>
    </div>
  `;
}

function renderCargando() {
  const container = document.getElementById("view-lectura");
  if (!container) return;
  container.innerHTML = '<div class="card"><p>Cargando...</p></div>';
}

function renderError(message) {
  const container = document.getElementById("view-lectura");
  if (!container) return;
  container.innerHTML = `<div class="card"><p>No se pudo cargar el corpus: ${escapeHtml(String(message || ""))}</p></div>`;
}

async function cargaLectura() {
  renderCargando();
  try {
    const resp = await fetch(CORPUS_URL);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const raw = await resp.json();
    const c = loadCorpus(raw);
    renderLectura(c);
  } catch (err) {
    renderError(err.message || String(err));
  }
}

function openSheet(toolId, segmentId) {
  selectedSegmentId = segmentId;
  activeToolId = toolId;

  const seg = getSegment(corpus, segmentId);
  const ref = seg ? seg.ref : "";

  const titleEl = document.getElementById("sheet-title");
  const bodyEl = document.getElementById("sheet-body");
  const sheet = document.getElementById("bottom-sheet");

  if (toolId === "menu") {
    titleEl.textContent = `Herramientas — ${ref}`;
    bodyEl.innerHTML = renderMenu(segmentId);
  } else {
    const tool = toolById(toolId);
    if (!tool) return;
    titleEl.textContent = `${tool.label} — ${ref}`;
    bodyEl.innerHTML = tool.render(segmentId);
  }

  sheet.classList.add("open");
  initSheetInteractions();
}

function closeSheet() {
  document.getElementById("bottom-sheet").classList.remove("open");
  selectedSegmentId = null;
  activeToolId = null;
}

function initSheetInteractions() {
  const body = document.getElementById("sheet-body");
  body.removeEventListener("click", onSheetClick);
  body.removeEventListener("input", onSheetInput);
  body.addEventListener("click", onSheetClick);
  body.addEventListener("input", onSheetInput);
}

function onSheetClick(e) {
  const close = e.target.closest("[data-action='close']");
  if (close) {
    closeSheet();
    return;
  }

  const btn = e.target.closest("[data-tool]");
  if (!btn) return;

  const toolId = btn.getAttribute("data-tool");
  const segmentId = btn.getAttribute("data-segment-id") || selectedSegmentId;
  openSheet(toolId, segmentId);
}

function onSheetInput(e) {
  const ta = e.target.closest("textarea[data-segment-id]");
  if (!ta) return;
  saveNote(ta.getAttribute("data-segment-id"), ta.value);
}

function initRouter() {
  const tabs = document.querySelectorAll('[data-tab]');
  const views = document.querySelectorAll('.view');
  let lecturaCargada = false;

  tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      const target = tab.getAttribute("data-tab");

      tabs.forEach((t) => t.classList.remove("active"));
      views.forEach((v) => v.classList.remove("active"));

      tab.classList.add("active");
      const targetView = document.getElementById(`view-${target}`);
      if (targetView) targetView.classList.add("active");

      if (target === "lectura" && !lecturaCargada) {
        cargaLectura();
        lecturaCargada = true;
      }

      if (target !== "lectura") closeSheet();
    });
  });
}

function initHello() {
  const btn = document.getElementById("hello-btn");
  const out = document.getElementById("hello-out");

  btn?.addEventListener("click", () => {
    if (out) out.textContent = hello();
  });
}

initRouter();
initHello();
