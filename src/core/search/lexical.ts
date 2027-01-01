/**
 * Cliente del Web Worker de búsqueda bíblica.
 * El hilo principal construye el SearchPlan (normalización, frase, expansión),
 * envía el plan al worker y recibe los resultados ya puntuados y deduplicados.
 * Cada búsqueda tiene un jobId: al lanzar otra o abortar, se cancela la anterior
 * y sus resultados tardíos se ignoran.
 */
import { normalizeQuery } from "./text.ts";
import SearchWorker from "../../workers/search.worker.ts?worker";
import type { SearchPlan, SearchResponse } from "./types.ts";

export { normalizeQuery };

export interface SearchOptions {
  signal?: AbortSignal;
}

interface PendingJob {
  jobId: number;
  resolve: (response: SearchResponse) => void;
  reject: (err: Error) => void;
  cleanup: () => void;
}

let worker: Worker | null = null;
let workerFailed = false;
let jobSeq = 0;
const pending = new Map<number, PendingJob>();

/** Cierra el worker y descarta los trabajos pendientes (limpieza de cachés). */
export function clearSearchCache(): void {
  for (const job of pending.values()) {
    job.cleanup();
    job.reject(new Error("Buscador reiniciado"));
  }
  pending.clear();
  if (worker) {
    worker.terminate();
    worker = null;
  }
  workerFailed = false;
  jobSeq = 0;
}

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
      results?: SearchResponse["results"];
      total?: number;
      truncated?: boolean;
      message?: string;
    };
    if (!msg || typeof msg.jobId !== "number") return;
    const job = pending.get(msg.jobId);
    if (!job) return;
    if (msg.type === "done") {
      pending.delete(job.jobId);
      job.cleanup();
      job.resolve({
        results: Array.isArray(msg.results) ? msg.results : [],
        total: Number(msg.total ?? msg.results?.length ?? 0),
        truncated: !!msg.truncated,
      });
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

/** Ejecuta un plan de búsqueda en el worker y devuelve los resultados. */
export function searchBible(plan: SearchPlan, { signal }: SearchOptions = {}): Promise<SearchResponse> {
  return new Promise<SearchResponse>((resolve, reject) => {
    const empty: SearchResponse = { results: [], total: 0, truncated: false };
    if (signal?.aborted || plan.terms.length === 0 || plan.tokens.length === 0) {
      resolve(empty);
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
      resolve(empty);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    job.cleanup = () => signal?.removeEventListener("abort", onAbort);
    pending.set(jobId, job);
    w.postMessage({ type: "search", jobId, plan });
  });
}
