import { normalizeQuery, tokenizeNormalized } from "./text.ts";
import SearchWorker from "../../workers/search.worker.ts?worker";

export { normalizeQuery };

export interface SearchItem {
  id: string;
  ref: string;
  number: number;
  chapter: number;
  text: string;
  norm: string;
}

export interface SearchMatch {
  id: string;
  ref: string;
  number: number;
  chapter: number;
  text: string;
  bookFile: string;
}

export interface LexicalSearchOptions {
  onBatch: (results: SearchMatch[], progress: { done: number; total: number }) => void;
  signal?: AbortSignal;
}

/**
 * Cliente del Web Worker de búsqueda (src/workers/search.worker.ts).
 * El hilo principal nunca descarga ni parsea el índice: solo envía la consulta y renderiza lotes.
 * Cada búsqueda tiene un jobId; al lanzar otra o abortar, el worker cancela la anterior y
 * sus resultados tardíos se ignoran.
 */

interface PendingJob {
  jobId: number;
  onBatch: LexicalSearchOptions["onBatch"];
  results: SearchMatch[];
  resolve: (results: SearchMatch[]) => void;
  reject: (err: Error) => void;
  cleanup: () => void;
}

/** Cierra el worker y descarta los trabajos pendientes (limpieza de cachés). */
export function clearSearchCache(): void {
  for (const job of pending.values()) {
    job.cleanup();
  }
  pending.clear();
  if (worker) {
    worker.terminate();
    worker = null;
  }
  workerFailed = false;
  jobSeq = 0;
}

let worker: Worker | null = null;
let workerFailed = false;
let jobSeq = 0;
const pending = new Map<number, PendingJob>();

function failAllPending(message: string) {
  for (const job of pending.values()) {
    job.cleanup();
    job.reject(new Error(message));
  }
  pending.clear();
}

function ensureWorker(): Worker | null {
  if (workerFailed) return null;
  if (worker) return worker;
  try {
    // `?worker` deja que Vite empaquete el worker en un formato compatible con
    // WebView/Chrome antiguos, sin depender de module workers en tiempo de ejecución.
    worker = new SearchWorker();
  } catch (err) {
    console.error("No se pudo crear el worker de búsqueda:", err);
    workerFailed = true;
    return null;
  }
  worker.onmessage = (ev: MessageEvent) => {
    const msg = ev.data as {
      type?: string;
      jobId?: number;
      results?: SearchMatch[];
      progress?: { done: number; total: number };
      total?: number;
      message?: string;
    };
    if (!msg || typeof msg.jobId !== "number") return;
    const job = pending.get(msg.jobId);
    if (!job) return;
    if (msg.type === "batch") {
      if (Array.isArray(msg.results)) job.results.push(...msg.results);
      job.onBatch(job.results.slice(), msg.progress ?? { done: 0, total: 66 });
    } else if (msg.type === "done") {
      pending.delete(job.jobId);
      job.cleanup();
      job.resolve(job.results);
    } else if (msg.type === "error") {
      pending.delete(job.jobId);
      job.cleanup();
      job.reject(new Error(msg.message || "error del buscador"));
    }
  };
  worker.onerror = (ev) => {
    console.error("Error en el worker de búsqueda:", ev?.message || ev);
    workerFailed = true;
    worker = null;
    failAllPending("No se pudo iniciar el buscador en segundo plano");
  };
  worker.onmessageerror = () => {
    console.error("Mensaje ilegible del worker de búsqueda");
  };
  return worker;
}

/**
 * Busca una palabra o frase. Devuelve todos los resultados al terminar.
 * onBatch recibe el acumulado y el progreso (libros procesados / 66).
 */
export function searchLexical(query: string, { onBatch, signal }: LexicalSearchOptions): Promise<SearchMatch[]> {
  return new Promise<SearchMatch[]>((resolve, reject) => {
    if (signal?.aborted) {
      resolve([]);
      return;
    }
    const qnorm = normalizeQuery(query);
    if (qnorm.length < 2 || tokenizeNormalized(qnorm).length === 0) {
      resolve([]);
      return;
    }
    const w = ensureWorker();
    if (!w) {
      reject(new Error("Buscador no disponible en este navegador"));
      return;
    }
    const jobId = ++jobSeq;
    const job: PendingJob = {
      jobId,
      onBatch,
      results: [],
      resolve,
      reject,
      cleanup: () => {},
    };
    const onAbort = () => {
      pending.delete(jobId);
      job.cleanup();
      try {
        w.postMessage({ type: "cancel", jobId });
      } catch {
        /* ignore */
      }
      resolve([]);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    job.cleanup = () => signal?.removeEventListener("abort", onAbort);
    pending.set(jobId, job);
    w.postMessage({ type: "search", jobId, query });
  });
}
