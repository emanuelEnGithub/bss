/**
 * Traducción al español bajo demanda de un bloque de comentario (nunca en masa).
 *
 * Configuración (en este orden): localStorage "bbs-translate" y globalThis.BBS_TRANSLATE,
 * con { baseUrl, apiKey, model }. Endpoint compatible con OpenAI: `${baseUrl}/chat/completions`.
 * Si no hay configuración, el módulo devuelve null y la UI muestra un aviso discreto.
 */
import { idbGet, idbSet } from "./cache/idb.ts";

export interface TranslateConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

const SYSTEM_PROMPT =
  "Eres un traductor experto de comentarios bíblicos históricos al español. " +
  "Traduce el texto del inglés al español de forma fiel y completa, con registro académico y " +
  "terminología teológica habitual en español. Conserva nombres propios, referencias bíblicas " +
  "y el orden de los párrafos. Devuelve solo la traducción, sin notas ni títulos.";

const CACHE_PREFIX = "tr:";

export function translateConfig(): TranslateConfig | null {
  let stored: Partial<TranslateConfig> = {};
  try {
    stored = JSON.parse(localStorage.getItem("bbs-translate") || "{}");
  } catch {
    stored = {};
  }
  const runtime = ((globalThis as unknown as { BBS_TRANSLATE?: Partial<TranslateConfig> }).BBS_TRANSLATE) || {};
  const baseUrl = String(stored.baseUrl || runtime.baseUrl || "").replace(/\/+$/, "");
  const apiKey = String(stored.apiKey || runtime.apiKey || "");
  const model = String(stored.model || runtime.model || "gpt-4o-mini");
  if (!baseUrl) return null;
  return { baseUrl, apiKey, model };
}

function cacheKey(key: string): string {
  return `${CACHE_PREFIX}${key}`;
}

/** Devuelve la traducción cacheada en IndexedDB para la clave del bloque, si existe. */
export async function cachedTranslation(key: string): Promise<string | null> {
  const value = await idbGet<string>(cacheKey(key));
  return typeof value === "string" && value ? value : null;
}

/** Traduce un texto al español y guarda el resultado en IndexedDB. Lanza error si falla. */
export async function translateToSpanish(text: string, key: string): Promise<string> {
  const cfg = translateConfig();
  if (!cfg) throw new Error("Traducción no configurada");
  const body = {
    model: cfg.model,
    temperature: 0.2,
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: text },
    ],
  };
  const res = await fetch(`${cfg.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(cfg.apiKey ? { authorization: `Bearer ${cfg.apiKey}` } : {}),
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const out = data?.choices?.[0]?.message?.content;
  if (typeof out !== "string" || !out.trim()) throw new Error("respuesta vacía del traductor");
  const translated = out.trim();
  void idbSet(cacheKey(key), translated);
  return translated;
}

/** Texto plano → HTML simple (párrafos), sin estilos nuevos. */
export function plainToHtml(text: string): string {
  return String(text ?? "")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
    .join("\n");
}

function escapeHtml(str: string): string {
  const div = document.createElement("div");
  div.appendChild(document.createTextNode(str));
  return div.innerHTML;
}

/** HTML → texto plano, para poder traducir comentarios que solo traen HTML. */
export function htmlToText(html: string): string {
  const div = document.createElement("div");
  div.innerHTML = String(html ?? "").replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|li|blockquote)>/gi, "\n\n");
  return (div.textContent || "")
    .split(/\n{2,}/)
    .map((p) => p.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean)
    .join("\n\n");
}
