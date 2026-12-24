import { hello } from "./core/hello.js";
import {
  loadCorpus,
  getDocument,
  getSegment,
  Corpus,
  Document,
  Segment,
} from "./core/corpus.ts";
import {
  TOOLS,
  toolById,
  renderMenu,
  getNote,
  saveNote,
  ToolDef,
} from "./core/tools.ts";

const CORPUS_URL = "/public/data/genesis-rvr1909.json";

let corpus: Corpus | null = null;
let selectedSegmentId: string | null = null;

function escapeHtml(str: string): string {
  const div = document.createElement("div");
  div.appendChild(document.createTextNode(str));
  return div.innerHTML;
}

function renderLectura(c: Corpus) {
  corpus = c;
  const doc: Document | undefined = getDocument(corpus, "genesis");
  if (!doc) {
    renderError("No se encontró el documento Génesis.");
    return;
  }

  const container = document.getElementById("view-lectura");
  if (!container) return;

  const segments: Segment[] = doc.segments
    .slice()
    .sort((a: Segment, b: Segment) => a.order - b.order);

  const versesHtml = segments
    .map(
      (s: Segment) => `
      <div class="verse ${s.id === selectedSegmentId ? "selected" : ""}" data-segment-id="${s.id}">
        <div class="verse-line">
          <span class="verse-number">${s.number}.</span>
          <p class="verse-text">${escapeHtml(s.text)}</p>
        </div>
        ${
          s.id === selectedSegmentId
            ? `
        <div class="verse-actions">
          <button class="action-pill" data-tool="comentarios" data-segment-id="${s.id}">Comentarios</button>
          <button class="action-pill" data-tool="interlineal" data-segment-id="${s.id}">Interlineal</button>
          <button class="action-pill action-plus" data-tool="menu" data-segment-id="${s.id}">+</button>
        </div>
        `
            : ""
        }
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

  attachVerseListeners(container);
}

function attachVerseListeners(container: HTMLElement) {
  container.querySelectorAll(".verse").forEach((el) => {
    el.addEventListener("click", (e) => {
      if ((e.target as Element).closest("[data-tool]")) return;
      const id = el.getAttribute("data-segment-id");
      if (!id) return;
      toggleSegment(id);
    });
  });

  container.querySelectorAll(".verse-actions [data-tool]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const toolId = btn.getAttribute("data-tool");
      const segmentId = btn.getAttribute("data-segment-id");
      if (!toolId || !segmentId) return;
      openSheet(toolId, segmentId);
    });
  });
}

function toggleSegment(id: string) {
  if (selectedSegmentId === id) {
    selectedSegmentId = null;
  } else {
    selectedSegmentId = id;
  }
  if (corpus) renderLectura(corpus);
}

function renderCargando() {
  const container = document.getElementById("view-lectura");
  if (!container) return;
  container.innerHTML = '<div class="card"><p>Cargando...</p></div>';
}

function renderError(message: string) {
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
    const c: Corpus = loadCorpus(raw);
    renderLectura(c);
  } catch (err) {
    renderError(err.message || String(err));
  }
}

function openSheet(toolId: string, segmentId: string) {
  selectedSegmentId = segmentId;

  const seg: Segment | undefined = getSegment(corpus, segmentId);
  const ref: string = seg ? seg.ref : "";

  const titleEl = document.getElementById("sheet-title");
  const bodyEl = document.getElementById("sheet-body");
  const sheet = document.getElementById("bottom-sheet");

  if (toolId === "menu") {
    titleEl.textContent = `Herramientas — ${ref}`;
    bodyEl.innerHTML = renderMenu(segmentId);
  } else {
    const tool: ToolDef | undefined = toolById(toolId);
    if (!tool) return;
    titleEl.textContent = `${tool.label} — ${ref}`;
    bodyEl.innerHTML = tool.render(segmentId);
  }

  sheet.classList.add("open");
  initSheetInteractions();
}

function closeSheet() {
  document.getElementById("bottom-sheet").classList.remove("open");
  // selectedSegmentId se mantiene: el versículo sigue resaltado hasta que el usuario toque de nuevo o otro.
}

function initSheetInteractions() {
  const body = document.getElementById("sheet-body");
  body.removeEventListener("click", onSheetClick);
  body.removeEventListener("input", onSheetInput);
  body.addEventListener("click", onSheetClick);
  body.addEventListener("input", onSheetInput);
}

function onSheetClick(e: Event) {
  const close = (e.target as Element).closest("[data-action='close']");
  if (close) {
    closeSheet();
    return;
  }

  const btn = (e.target as Element).closest("[data-tool]");
  if (!btn) return;

  const toolId: string | null = btn.getAttribute("data-tool");
  const segmentId: string | null =
    btn.getAttribute("data-segment-id") || selectedSegmentId;
  if (!toolId || !segmentId) return;
  openSheet(toolId, segmentId);
}

function onSheetInput(e: Event) {
  const ta = (e.target as Element).closest("textarea[data-segment-id]");
  if (!ta) return;
  const segmentId = ta.getAttribute("data-segment-id");
  if (!segmentId) return;
  saveNote(segmentId, ta.value);
}

function initRouter() {
  const tabs = document.querySelectorAll<HTMLElement>('[data-tab]');
  const views = document.querySelectorAll<HTMLElement>('.view');
  let lecturaCargada = false;

  tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      const target = tab.getAttribute("data-tab")!;

      tabs.forEach((t) => t.classList.remove("active"));
      views.forEach((v) => v.classList.remove("active"));

      tab.classList.add("active");
      const targetView = document.getElementById(`view-${target}`);
      targetView?.classList.add("active");

      if (target === "lectura" && !lecturaCargada) {
        cargaLectura();
        lecturaCargada = true;
      }

      if (target !== "lectura") {
        closeSheet();
        selectedSegmentId = null;
      }
    });
  });
}

function initHello() {
  const btn = document.getElementById("hello-btn") as HTMLButtonElement | null;
  const out = document.getElementById("hello-out") as HTMLParagraphElement | null;

  btn?.addEventListener("click", () => {
    if (out) out.textContent = hello();
  });
}

initRouter();
initHello();
