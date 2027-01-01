import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
const root = process.cwd();
const cache = new Map();
const json = (rel) => { if (!cache.has(rel)) cache.set(rel, JSON.parse(readFileSync(path.join(root, rel), "utf8"))); return cache.get(rel); };
const { invPrefix } = await import("../src/core/search/text.ts");
const { executeSearch } = await import("../src/core/search/engine.ts");
const { buildSearchPlan } = await import("../src/core/search/planner.ts");
const { createLexicon } = await import("../src/core/search/lexicon.ts");
const BOOKS = json("public/data/rv1909/spa/index.json");
const MANIFEST = json("public/data/versions/manifest.json");
const VERSIONS = [{ id: "rv1909", shortName: "RV1909" }, ...MANIFEST.versions.map(v => ({ id: v.id, shortName: v.shortName }))];
const LEXICON = createLexicon(json("public/data/search/lexicon.json"));
const mcrSource = { async loadShard(prefix) { const f = `public/data/linguistic/mcr-es/shards/${prefix}.json`; return existsSync(path.join(root, f)) ? json(f) : null; } };
const repo = {
  async getPostings(versionId, token) { const f = `public/data/search/${versionId}/inv/${invPrefix(token)}.json`; return existsSync(path.join(root, f)) ? (json(f)[token] || []) : []; },
  async getVerses(versionId, bookFile) { const f = `public/data/search/${versionId}/verses/${bookFile}.json`; if (!existsSync(path.join(root, f))) return new Map(); return new Map(json(f).map(r => [r[0], { id: r[0], ref: r[1], chapter: r[2], number: r[3], text: r[4] }])); }
};
const books = BOOKS.map(b => ({ file: b.file, bookName: b.bookName }));
async function run(label, query, opts) {
  const t0 = performance.now();
  const plan = await buildSearchPlan({ query, mode: opts.mode || "exact", phraseMode: opts.phraseMode ?? null, filters: { versionIds: opts.versions || ["rv1909"], testament: "all", bookFile: null, chapter: null }, books, versions: VERSIONS, lexiconData: LEXICON, mcrSource });
  const t1 = performance.now();
  const res = await executeSearch(plan, repo);
  const t2 = performance.now();
  console.log(`${label}\tplan ${(t1-t0).toFixed(1)} ms\texec ${(t2-t1).toFixed(1)} ms\ttotal ${(t2-t0).toFixed(1)} ms\tresults ${res.total}`);
}
await run("exacta amor rv1909", "amor", {});
await run("relacionada amar rv1909", "amar", { mode: "related" });
await run("amplia amar rv1909", "amar", { mode: "broad" });
await run("literal reino de Dios", "reino de Dios", { phraseMode: "literal" });
await run("fragmentada frase larga", "el amor de Dios hacia nosotros", { phraseMode: "fragmented" });
await run("exacta gracia 6 versiones", "gracia", { versions: VERSIONS.map(v => v.id) });
await run("relacionada amor Romanos 5", "amor", { mode: "related", versions: ["rv1909"], filters: {} });
