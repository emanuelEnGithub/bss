import { hello } from "./core/hello.js";
import { loadCorpus, getDocument } from "./core/corpus.ts";

const CORPUS_URL = "/public/data/genesis-rvr1909.json";

function escapeHtml(str: string): string {
  const div = document.createElement("div");
  div.appendChild(document.createTextNode(str));
  return div.innerHTML;
}

function renderLectura(corpus) {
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
        <span class="verse-ref">${escapeHtml(s.ref)}</span>
        <p class="verse-text">${escapeHtml(s.text)}</p>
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
    const corpus = loadCorpus(raw);
    renderLectura(corpus);
  } catch (err) {
    renderError(err.message || String(err));
  }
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
