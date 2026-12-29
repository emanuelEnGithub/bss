import "./immersive.css";
import { icon } from "../../ui/icons.ts";
import { skeletonHtml } from "../../ui/skeleton.ts";
import { byId, bookEntry, chapterKey, ensureBooks, escapeHtml } from "../../app/data.ts";
import { closeLayerFromUi, isReplayingBack, pushLayer, registerLayerCloser } from "../../app/history.ts";
import { on } from "../../app/bus.ts";
import { state, type Segment } from "../../app/state.ts";
import {
  IMMERSIVE_FONT_MAX,
  IMMERSIVE_FONT_MIN,
  IMMERSIVE_FONT_STEP,
  IMMERSIVE_TAP_MAX_PX,
  ImmersiveSession,
  boundaryMessage,
  clampImmersiveFont,
  loadImmersiveFont,
  pinchFontSize,
  saveImmersiveFont,
  stepFontSize,
  swipeDirection,
  tapZone,
  type ChapterRef,
  type FontStorage,
  type ImmersiveStep,
  type ImmersiveZone,
} from "./immersiveCore.ts";

/** Modo Lectura inmersiva: texto bíblico a pantalla completa con toque/swipe, zoom y salida. */

export interface ImmersiveHost {
  goToChapter: (file: string, chapter: number) => Promise<void>;
}

function safeStorage(): FontStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function must<T extends Element>(el: T | null): T {
  if (!el) throw new Error("Elemento de lectura inmersiva no encontrado");
  return el;
}

function buildVersesHtml(segments: Segment[]): string {
  return segments
    .slice()
    .sort((a, b) => a.number - b.number)
    .map(
      (s) =>
        `<p class="imm-verse" data-imm-verse="${s.number}"><span class="imm-verse-num">${s.number}</span>${escapeHtml(
          s.text
        )}</p>`
    )
    .join("");
}

function touchDistance(touches: TouchList): number {
  const a = touches[0];
  const b = touches[1];
  if (!a || !b) return 0;
  return Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY);
}

let current: ImmersiveView | null = null;
let opening = false;

class ImmersiveView {
  readonly root: HTMLElement;
  readonly scroll: HTMLElement;
  readonly text: HTMLElement;
  readonly ui: HTMLElement;
  readonly refEl: HTMLElement;
  readonly toast: HTMLElement;
  readonly zoomOut: HTMLButtonElement;
  readonly zoomIn: HTMLButtonElement;
  readonly session: ImmersiveSession;
  fontPx: number;
  navSeq = 0;

  private readonly host: ImmersiveHost;
  private readonly abort = new AbortController();
  private pointer: { id: number; x: number; y: number; at: number } | null = null;
  private multiTouch = false;
  private pinch: { startDist: number; startFont: number } | null = null;
  private toastTimer = 0;
  private offChapter: (() => void) | null = null;

  constructor(host: ImmersiveHost, entry: ChapterRef) {
    this.host = host;
    this.session = new ImmersiveSession(state.books, entry);
    this.fontPx = loadImmersiveFont(safeStorage());

    this.root = document.createElement("div");
    this.root.id = "immersive-layer";
    this.root.className = "imm-root";
    this.root.setAttribute("role", "dialog");
    this.root.setAttribute("aria-modal", "true");
    this.root.setAttribute("aria-label", "Lectura inmersiva");
    this.root.innerHTML = `
      <div class="imm-scroll" id="imm-scroll">
        <div class="imm-text" id="imm-text"></div>
      </div>
      <div class="imm-ui" id="imm-ui" aria-hidden="true">
        <div class="imm-top"><span class="imm-ref" id="imm-ref"></span></div>
        <div class="imm-bottom">
          <div class="imm-zoom" role="group" aria-label="Tamaño de letra">
            <button type="button" class="imm-btn" data-imm-action="zoom-out" aria-label="Reducir tamaño de letra" title="Reducir tamaño de letra">${icon(
              "remove"
            )}</button>
            <button type="button" class="imm-btn" data-imm-action="zoom-in" aria-label="Aumentar tamaño de letra" title="Aumentar tamaño de letra">${icon(
              "add"
            )}</button>
          </div>
          <button type="button" class="imm-exit" id="imm-exit" data-imm-action="exit" aria-label="Salir de lectura inmersiva" title="Salir de lectura inmersiva">${icon(
            "fullscreen_exit"
          )}</button>
        </div>
      </div>
      <div class="imm-toast" id="imm-toast" role="status" aria-live="polite" hidden></div>`;
    document.body.appendChild(this.root);
    document.body.classList.add("immersive-active");

    this.scroll = must(this.root.querySelector<HTMLElement>("#imm-scroll"));
    this.text = must(this.root.querySelector<HTMLElement>("#imm-text"));
    this.ui = must(this.root.querySelector<HTMLElement>("#imm-ui"));
    this.refEl = must(this.root.querySelector<HTMLElement>("#imm-ref"));
    this.toast = must(this.root.querySelector<HTMLElement>("#imm-toast"));
    this.zoomOut = must(this.root.querySelector<HTMLButtonElement>('[data-imm-action="zoom-out"]'));
    this.zoomIn = must(this.root.querySelector<HTMLButtonElement>('[data-imm-action="zoom-in"]'));

    this.applyFont();
    this.wire();
    this.render();
  }

  private wire(): void {
    const { signal } = this.abort;

    this.root.addEventListener(
      "click",
      (e) => {
        const btn = (e.target as Element).closest<HTMLElement>("[data-imm-action]");
        if (!btn) return;
        e.stopPropagation();
        const action = btn.getAttribute("data-imm-action");
        if (action === "exit") closeImmersive();
        else if (action === "zoom-in") this.changeFont(stepFontSize(this.fontPx, IMMERSIVE_FONT_STEP), true);
        else if (action === "zoom-out") this.changeFont(stepFontSize(this.fontPx, -IMMERSIVE_FONT_STEP), true);
      },
      { signal }
    );

    this.scroll.addEventListener(
      "pointerdown",
      (e) => {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        if (!e.isPrimary) {
          this.pointer = null;
          this.multiTouch = true;
          return;
        }
        this.multiTouch = false;
        this.pointer = { id: e.pointerId, x: e.clientX, y: e.clientY, at: performance.now() };
      },
      { signal }
    );

    this.scroll.addEventListener("pointercancel", () => {
      this.pointer = null;
    }, { signal });

    this.scroll.addEventListener(
      "pointerup",
      (e) => {
        if (this.multiTouch) {
          this.multiTouch = false;
          this.pointer = null;
          return;
        }
        const down = this.pointer;
        this.pointer = null;
        if (!down || down.id !== e.pointerId) return;
        const dx = e.clientX - down.x;
        const dy = e.clientY - down.y;
        const swipe = swipeDirection(dx, dy);
        if (swipe !== 0) {
          void this.step(swipe);
          return;
        }
        if (Math.hypot(dx, dy) > IMMERSIVE_TAP_MAX_PX) return;
        if (performance.now() - down.at > 700) return;
        const rect = this.scroll.getBoundingClientRect();
        const zone: ImmersiveZone = tapZone(e.clientX - rect.left, rect.width);
        if (zone === "center") this.toggleUi();
        else void this.step(zone === "next" ? 1 : -1);
      },
      { signal }
    );

    this.scroll.addEventListener(
      "touchstart",
      (e) => {
        if (e.touches.length === 2) {
          this.pointer = null;
          this.multiTouch = true;
          this.pinch = { startDist: touchDistance(e.touches), startFont: this.fontPx };
        }
      },
      { passive: true, signal }
    );

    this.scroll.addEventListener(
      "touchmove",
      (e) => {
        if (e.touches.length !== 2 || !this.pinch) return;
        e.preventDefault();
        this.changeFont(pinchFontSize(this.pinch.startFont, this.pinch.startDist, touchDistance(e.touches)), false);
      },
      { passive: false, signal }
    );

    this.scroll.addEventListener(
      "touchend",
      (e) => {
        if (!this.pinch || e.touches.length >= 2) return;
        this.pinch = null;
        saveImmersiveFont(this.fontPx, safeStorage());
        this.multiTouch = e.touches.length > 0;
      },
      { passive: true, signal }
    );

    this.scroll.addEventListener(
      "touchcancel",
      () => {
        this.pinch = null;
        this.pointer = null;
      },
      { passive: true, signal }
    );

    this.scroll.addEventListener("gesturestart", (e) => e.preventDefault(), { signal });

    document.addEventListener(
      "keydown",
      (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          closeImmersive();
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          void this.step(1);
        } else if (e.key === "ArrowLeft") {
          e.preventDefault();
          void this.step(-1);
        } else if (e.key === "+" || e.key === "=") {
          e.preventDefault();
          this.changeFont(stepFontSize(this.fontPx, IMMERSIVE_FONT_STEP), true);
        } else if (e.key === "-" || e.key === "_") {
          e.preventDefault();
          this.changeFont(stepFontSize(this.fontPx, -IMMERSIVE_FONT_STEP), true);
        }
      },
      { signal }
    );

    this.offChapter = on("chapter:loaded", () => {
      if (current !== this) return;
      this.render();
      this.syncUi();
    });
  }

  render(): void {
    const file = state.selectedBookFile;
    const chapter = state.selectedChapter;
    if (!file || chapter === null) return;
    const entry = bookEntry(file);
    this.refEl.textContent = entry ? `${entry.bookName} ${chapter}` : "";
    const segments = state.chapterCache.get(chapterKey(file, chapter, state.currentVersionId));
    if (!segments) {
      this.text.innerHTML = skeletonHtml("reading");
      return;
    }
    this.text.innerHTML = buildVersesHtml(segments);
  }

  toggleUi(): void {
    this.session.toggleUi();
    this.syncUi();
  }

  syncUi(): void {
    const visible = this.session.uiVisible;
    this.ui.classList.toggle("is-visible", visible);
    this.ui.setAttribute("aria-hidden", visible ? "false" : "true");
  }

  private changeFont(px: number, persist: boolean): void {
    const next = clampImmersiveFont(px);
    this.fontPx = next;
    this.applyFont();
    if (persist) saveImmersiveFont(next, safeStorage());
  }

  private applyFont(): void {
    this.text.style.fontSize = `${this.fontPx}px`;
    this.zoomOut.disabled = this.fontPx <= IMMERSIVE_FONT_MIN;
    this.zoomIn.disabled = this.fontPx >= IMMERSIVE_FONT_MAX;
  }

  async step(dir: ImmersiveStep): Promise<void> {
    if (current !== this) return;
    const result = this.session.step(dir);
    if (result.kind === "edge") {
      const ref = this.session.current;
      this.showToast(boundaryMessage(state.books, ref.file, ref.chapter, dir));
      return;
    }
    this.session.hideUi();
    this.syncUi();
    const seq = ++this.navSeq;
    const target = result.target;
    this.scroll.scrollTop = 0;
    this.text.innerHTML = skeletonHtml("reading");
    try {
      await this.host.goToChapter(target.file, target.chapter);
    } catch {
      // goToChapter pinta el error en Lectura; aquí se refleja abajo si no hay caché.
    }
    if (current !== this || this.navSeq !== seq) return;
    this.scroll.scrollTop = 0;
    if (!state.chapterCache.has(chapterKey(target.file, target.chapter, state.currentVersionId))) {
      this.text.innerHTML = `<p class="imm-error">No se pudo cargar el capítulo.</p>`;
    } else {
      this.render();
    }
    this.syncUi();
  }

  showToast(message: string): void {
    window.clearTimeout(this.toastTimer);
    this.toast.textContent = message;
    this.toast.hidden = false;
    this.toastTimer = window.setTimeout(() => {
      if (current === this) this.toast.hidden = true;
    }, 1600);
  }

  destroy(): void {
    this.abort.abort();
    window.clearTimeout(this.toastTimer);
    this.offChapter?.();
    this.offChapter = null;
    this.root.remove();
    document.body.classList.remove("immersive-active");
  }
}

export function isImmersiveOpen(): boolean {
  return !!current;
}

export async function openImmersive(host: ImmersiveHost): Promise<void> {
  if (current || opening) return;
  opening = true;
  try {
    if (!state.books.length) {
      try {
        await ensureBooks();
      } catch {
        return;
      }
    }
    let entry = state.selectedBookFile ? bookEntry(state.selectedBookFile) : undefined;
    let chapter = state.selectedChapter;
    if (!entry || chapter === null) {
      entry = entry ?? state.books[0];
      if (!entry || !entry.chapters.length) return;
      chapter = chapter ?? entry.chapters[0];
      await host.goToChapter(entry.file, chapter);
      if (current) return;
    }
    const file = state.selectedBookFile || entry.file;
    const activeChapter = state.selectedChapter ?? chapter;
    current = new ImmersiveView(host, { file, chapter: activeChapter });
    pushLayer("immersive", "lectura");
  } finally {
    opening = false;
  }
}

export function closeImmersive(): void {
  const view = current;
  if (!view) return;
  current = null;
  view.destroy();
  if (!isReplayingBack()) closeLayerFromUi("immersive");
  const dockBtn = byId<HTMLButtonElement>("dock-immersive");
  if (dockBtn) dockBtn.focus({ preventScroll: true });
}

registerLayerCloser("immersive", () => closeImmersive());
