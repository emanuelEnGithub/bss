/**
 * Hoja «Comparar versiones»: diff por palabras entre dos versiones del mismo capítulo.
 * Verde = añadido en la segunda versión; rojo = quitado de la primera.
 * Si una versión no tiene el capítulo, se muestra un aviso y no se diffea nada.
 */
import { escapeHtml } from "../core/tools.ts";
import { icon } from "./icons.ts";
import { diffWords, type DiffPart } from "../core/diff.ts";
import { loadVersions, loadVersionChapter, type VersionInfo } from "../core/versionLoader.ts";
import type { Segment } from "../core/types.ts";
import type { SheetHost } from "./interlinearSheet.ts";
import { skeletonHtml } from "./skeleton.ts";

export interface CompareContext {
  bookFile: string;
  chapter: number;
  ref: string;
}

const STORE_KEY = "study-suite-compare-versions";

interface StoredPair {
  a: string;
  b: string;
}

function readPair(): StoredPair | null {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (typeof data?.a !== "string" || typeof data?.b !== "string") return null;
    return { a: data.a, b: data.b };
  } catch {
    return null;
  }
}

function savePair(a: string, b: string): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({ a, b }));
  } catch {}
}

function partsHtml(parts: DiffPart[]): string {
  return parts
    .map((p) => {
      if (p.kind === "add") return `<span class="cmp-add">${escapeHtml(p.text)}</span>`;
      if (p.kind === "del") return `<span class="cmp-del">${escapeHtml(p.text)}</span>`;
      return escapeHtml(p.text);
    })
    .join(" ");
}

function complexityLabel(complexity: string): string {
  if (complexity === "simple") return "Simple";
  if (complexity === "comun") return "Común";
  return "Compleja";
}

function pickerHtml(versions: VersionInfo[], active: string): string {
  const rows = versions
    .map(
      (v) => `<button class="version-row ${v.id === active ? "current" : ""}" data-cmp-version="${escapeHtml(
        v.id
      )}">
        <span class="version-name">${escapeHtml(v.name)}</span>
        <span class="version-tags">${escapeHtml(complexityLabel(v.complexity))} · ${v.year}</span>
      </button>`
    )
    .join("");
  return `<button type="button" class="lex-back" data-cmp-back>Volver</button><div class="version-list">${rows}</div>`;
}

export async function openCompareSheet(
  host: SheetHost,
  ctx: CompareContext,
  currentVersionId: string
): Promise<void> {
  const title = `Comparar versiones — ${ctx.ref}`;
  const stored = readPair();
  let versions: VersionInfo[] = [];
  let a = stored?.a || currentVersionId;
  let b = stored?.b || "";
  let picking: "a" | "b" | null = null;
  let token = 0;

  const closeBtn = `<button type="button" class="lex-back" data-cmp-close>${icon("arrow_back", { size: 18 })}<span>Volver</span></button>`;

  const handler = (e: Event): void => {
    const target = e.target as Element;
    if (target.closest("[data-cmp-close]")) {
      host.close?.();
      return;
    }
    if (target.closest("[data-cmp-back]")) {
      picking = null;
      void render();
      return;
    }
    const pickBtn = target.closest("[data-cmp-target]");
    if (pickBtn) {
      picking = pickBtn.getAttribute("data-cmp-target") === "b" ? "b" : "a";
      void render();
      return;
    }
    const row = target.closest("[data-cmp-version]");
    if (row && picking) {
      const id = row.getAttribute("data-cmp-version") || "";
      if (picking === "a") a = id;
      else b = id;
      picking = null;
      savePair(a, b);
      void render();
    }
  };

  const fail = (message: string): void => {
    host.setSheet(
      title,
      `${closeBtn}<div class="sheet-state sheet-error"><p>${escapeHtml(message)}</p></div>`,
      handler
    );
  };

  async function render(): Promise<void> {
    token = host.setSheet(title, skeletonHtml("list", 4), handler);

    if (versions.length === 0) {
      try {
        versions = await loadVersions();
      } catch (err) {
        if (host.token() === token) fail("No se pudo cargar la lista de versiones.");
        return;
      }
      if (host.token() !== token) return;
      if (!versions.some((v) => v.id === a)) a = versions[0]?.id || "";
      if (!b || !versions.some((v) => v.id === b)) {
        b = versions.find((v) => v.id !== a)?.id || a;
      }
      savePair(a, b);
    }

    if (picking) {
      const activeId = picking === "a" ? a : b;
      host.setSheet(picking === "a" ? "Primera versión" : "Segunda versión", pickerHtml(versions, activeId), handler);
      return;
    }

    const infoA = versions.find((v) => v.id === a);
    const infoB = versions.find((v) => v.id === b);
    const head = `<div class="cmp-head">
      <button class="pill-select" data-cmp-target="a">${escapeHtml(infoA?.shortName || a)} ▾</button>
      <span class="cmp-vs">vs</span>
      <button class="pill-select" data-cmp-target="b">${escapeHtml(infoB?.shortName || b)} ▾</button>
    </div>
    <div class="cmp-legend">
      <span class="cmp-add">añadido en ${escapeHtml(infoB?.shortName || "B")}</span>
      <span class="cmp-del">quitado de ${escapeHtml(infoA?.shortName || "A")}</span>
    </div>`;

    const [resA, resB] = await Promise.allSettled([
      loadVersionChapter(a, ctx.bookFile, ctx.chapter),
      loadVersionChapter(b, ctx.bookFile, ctx.chapter),
    ]);
    if (host.token() !== token) return;

    const missing: string[] = [];
    if (resA.status === "rejected") missing.push(infoA?.name || a);
    if (resB.status === "rejected") missing.push(infoB?.name || b);

    if (missing.length > 0) {
      host.setSheet(
        title,
        `${head}<p class="cmp-missing">Esta versión no tiene este capítulo: ${escapeHtml(
          missing.join(", ")
        )}. Elige otra versión para comparar.</p>`,
        handler
      );
      return;
    }

    const segsA = (resA as PromiseFulfilledResult<Segment[]>).value;
    const segsB = (resB as PromiseFulfilledResult<Segment[]>).value;
    if (segsA.length === 0 || segsB.length === 0) {
      host.setSheet(
        title,
        `${head}<p class="cmp-missing">Una de las versiones no tiene texto para este capítulo.</p>`,
        handler
      );
      return;
    }

    const mapA = new Map(segsA.map((s) => [s.number, s]));
    const mapB = new Map(segsB.map((s) => [s.number, s]));
    const numbers = Array.from(new Set([...mapA.keys(), ...mapB.keys()])).sort((x, y) => x - y);

    const rows = numbers
      .map((n) => {
        const segA = mapA.get(n);
        const segB = mapB.get(n);
        const textA = segA?.text || "";
        const textB = segB?.text || "";
        const ref = segA?.ref || segB?.ref || `${ctx.ref.split(":")[0]}:${n}`;
        const body =
          textA === textB ? escapeHtml(textA) : partsHtml(diffWords(textA, textB));
        return `<div class="cmp-verse">
          <div class="cmp-ref">${escapeHtml(ref)}</div>
          <p class="cmp-text">${body}</p>
        </div>`;
      })
      .join("");

    host.setSheet(title, `${closeBtn}${head}<div class="cmp-list">${rows}</div>`, handler);
  }

  void render();
}
