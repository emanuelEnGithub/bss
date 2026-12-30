// Índice compacto RV1909: datos generados, validación y carga con respaldo a metadata.json.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";

import {
  parseRV1909IndexMetadata,
  normalizeRV1909Index,
} from "../src/core/rv1909Loader.ts";

const root = process.cwd();
const INDEX_PATH = path.join(root, "public/data/rv1909/spa/index.json");
const METADATA_PATH = path.join(root, "public/data/rv1909/spa/metadata.json");
const index = JSON.parse(readFileSync(INDEX_PATH, "utf8"));
const metadata = JSON.parse(readFileSync(METADATA_PATH, "utf8"));

test("índice RV1909 compacto: 66 libros, forma esperada y tamaño reducido", () => {
  assert.equal(index.length, 66);
  assert.deepEqual(index[0], {
    file: "01",
    bookName: "Génesis",
    chapters: Array.from({ length: 50 }, (_, i) => i + 1),
  });
  assert.deepEqual(index[65], {
    file: "66",
    bookName: "Apocalipsis",
    chapters: Array.from({ length: 22 }, (_, i) => i + 1),
  });
  assert.ok(
    index.every(
      (b) =>
        typeof b.file === "string" &&
        typeof b.bookName === "string" &&
        b.bookName.length > 0 &&
        Array.isArray(b.chapters) &&
        b.chapters.length > 0
    )
  );
  const bytes = statSync(INDEX_PATH).size;
  const metadataBytes = statSync(METADATA_PATH).size;
  assert.ok(bytes < 10_000, `index.json mide ${bytes} bytes`);
  assert.ok(bytes * 100 < metadataBytes, "index.json debe ser mucho menor que metadata.json");
});

test("índice RV1909: coincide con la derivación de metadata.json", () => {
  assert.deepEqual(parseRV1909IndexMetadata(metadata), index);
  assert.deepEqual(normalizeRV1909Index(index), index);
});

test("índice RV1909: normalizeRV1909Index rechaza formas inválidas", () => {
  assert.equal(normalizeRV1909Index(null), null);
  assert.equal(normalizeRV1909Index([]), null);
  assert.equal(normalizeRV1909Index([{ file: "01", bookName: "Génesis" }]), null);
  assert.equal(normalizeRV1909Index([{ file: "01", bookName: "", chapters: [1] }]), null);
  assert.equal(normalizeRV1909Index([{ file: "abc", bookName: "Génesis", chapters: [1] }]), null);
  assert.equal(normalizeRV1909Index([{ file: "01", bookName: "Génesis", chapters: [0] }]), null);
  assert.equal(normalizeRV1909Index([{ file: "01", bookName: "Génesis", chapters: ["1"] }]), null);
  assert.throws(() => parseRV1909IndexMetadata({}), /scripture_burrito\.ingredients/);
});

test("loader: carga index.json sin pedir metadata.json", async () => {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    if (String(url).endsWith("/index.json")) {
      return new Response(JSON.stringify(index), { status: 200 });
    }
    throw new Error(`petición inesperada: ${url}`);
  };
  try {
    const { loadRV1909Index } = await import("../src/core/rv1909Loader.ts?compact");
    const loaded = await loadRV1909Index();
    assert.deepEqual(loaded, index);
    assert.deepEqual(calls, ["/data/rv1909/spa/index.json"]);
  } finally {
    globalThis.fetch = original;
  }
});

test("loader: si falta index.json usa metadata.json como respaldo", async () => {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    if (String(url).endsWith("/index.json")) return new Response("no", { status: 404 });
    if (String(url).endsWith("/metadata.json")) {
      return new Response(JSON.stringify(metadata), { status: 200 });
    }
    throw new Error(`petición inesperada: ${url}`);
  };
  try {
    const { loadRV1909Index } = await import("../src/core/rv1909Loader.ts?fallback");
    const loaded = await loadRV1909Index();
    assert.deepEqual(loaded, index);
    assert.deepEqual(calls, ["/data/rv1909/spa/index.json", "/data/rv1909/spa/metadata.json"]);
  } finally {
    globalThis.fetch = original;
  }
});

test("loader: si index.json no es válido usa metadata.json como respaldo", async () => {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    if (String(url).endsWith("/index.json")) {
      return new Response(JSON.stringify({ books: [] }), { status: 200 });
    }
    if (String(url).endsWith("/metadata.json")) {
      return new Response(JSON.stringify(metadata), { status: 200 });
    }
    throw new Error(`petición inesperada: ${url}`);
  };
  try {
    const { loadRV1909Index } = await import("../src/core/rv1909Loader.ts?fallback-invalid");
    const loaded = await loadRV1909Index();
    assert.deepEqual(loaded, index);
    assert.deepEqual(calls, ["/data/rv1909/spa/index.json", "/data/rv1909/spa/metadata.json"]);
  } finally {
    globalThis.fetch = original;
  }
});
