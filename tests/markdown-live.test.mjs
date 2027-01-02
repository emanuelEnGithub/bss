// Pruebas unitarias del Markdown en tiempo real de Notebooks (lógica pura, sin DOM).
import test from "node:test";
import assert from "node:assert/strict";

class MemoryStorage {
  constructor() {
    this.map = new Map();
  }
  getItem(key) {
    return this.map.has(key) ? this.map.get(key) : null;
  }
  setItem(key, value) {
    this.map.set(key, String(value));
  }
  removeItem(key) {
    this.map.delete(key);
  }
  clear() {
    this.map.clear();
  }
  key(index) {
    return [...this.map.keys()][index] ?? null;
  }
  get length() {
    return this.map.size;
  }
}

Object.defineProperty(globalThis, "localStorage", {
  value: new MemoryStorage(),
  configurable: true,
  writable: true,
});

const {
  applyMarkdownCommand,
  markdownLinesToHtml,
  markdownTextToHtml,
  parseMarkdownLine,
  renderInlineMarkdown,
  renderMarkdownLineHtml,
  richHtmlToMarkdownLines,
  splitMarkdownLineOnEnter,
} = await import("../src/features/notebooks/richMarkdown.ts");
const { htmlToMarkdown, sanitizeRichHtml } = await import("../src/core/notebooks/blocks.ts");

function plain(html) {
  return html
    .replace(/<[^>]*>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#96;/g, "`")
    .replace(/&amp;/g, "&");
}

test("parseMarkdownLine reconoce títulos, listas, checklist, cita, separador y párrafo", () => {
  assert.deepEqual(parseMarkdownLine("# Título"), { kind: "h1", prefix: "# ", content: "Título" });
  assert.deepEqual(parseMarkdownLine("## Subtítulo"), { kind: "h2", prefix: "## ", content: "Subtítulo" });
  assert.deepEqual(parseMarkdownLine("### Sección"), { kind: "h3", prefix: "### ", content: "Sección" });
  assert.deepEqual(parseMarkdownLine("- lista"), { kind: "ul", prefix: "- ", content: "lista" });
  assert.deepEqual(parseMarkdownLine("1. primero"), { kind: "ol", prefix: "1. ", content: "primero", orderedNumber: 1 });
  assert.deepEqual(parseMarkdownLine("12. doce"), { kind: "ol", prefix: "12. ", content: "doce", orderedNumber: 12 });
  assert.deepEqual(parseMarkdownLine("- [ ] tarea"), { kind: "task", prefix: "- [ ] ", content: "tarea", checked: false });
  assert.deepEqual(parseMarkdownLine("- [x] hecha"), { kind: "task", prefix: "- [x] ", content: "hecha", checked: true });
  assert.deepEqual(parseMarkdownLine("- [X] mayúscula"), { kind: "task", prefix: "- [X] ", content: "mayúscula", checked: true });
  assert.deepEqual(parseMarkdownLine("> cita"), { kind: "quote", prefix: "> ", content: "cita" });
  assert.deepEqual(parseMarkdownLine("---"), { kind: "hr", prefix: "---", content: "" });
  assert.deepEqual(parseMarkdownLine("texto normal"), { kind: "p", prefix: "", content: "texto normal" });
  assert.equal(parseMarkdownLine("").kind, "p");
  assert.equal(parseMarkdownLine("#sin espacio").kind, "p");
  assert.equal(parseMarkdownLine("- ").kind, "ul");
  assert.equal(parseMarkdownLine("- [ ] ").kind, "task");
});

test("renderInlineMarkdown aplica formato y conserva el texto fuente con marcadores atenuados", () => {
  const samples = [
    "**negrita**",
    "__negrita__",
    "*cursiva*",
    "_cursiva_",
    "~~tachado~~",
    "`código`",
    "[texto](https://example.com)",
    "antes **negrita** y *cursiva* después",
    "**negrita y *cursiva***",
    "<u>subrayado</u> y <mark>resaltado</mark>",
    "sin formato",
    "**sin cerrar",
  ];
  for (const sample of samples) {
    const html = renderInlineMarkdown(sample);
    assert.equal(plain(html), sample, `textContent debe igualar la fuente: ${sample}`);
  }
  assert.match(renderInlineMarkdown("**negrita**"), /<span class="md-mark">\*\*<\/span><strong>negrita<\/strong><span class="md-mark">\*\*<\/span>/);
  assert.match(renderInlineMarkdown("*cursiva*"), /<em>cursiva<\/em>/);
  assert.match(renderInlineMarkdown("_cursiva_"), /<em>cursiva<\/em>/);
  assert.match(renderInlineMarkdown("~~tachado~~"), /<s>tachado<\/s>/);
  assert.match(renderInlineMarkdown("`código`"), /<code class="md-code-inline">código<\/code>/);
  assert.match(renderInlineMarkdown("[texto](https://example.com)"), /data-md-href="https:\/\/example\.com"[^>]*>texto<\/span>/);
  assert.match(renderInlineMarkdown("<u>sub</u>"), /<u>sub<\/u>/);
  assert.doesNotMatch(renderInlineMarkdown("2 * 3"), /<em>/);
  assert.doesNotMatch(renderInlineMarkdown("nombre_con_guiones_bajos"), /<em>/);
  assert.match(renderInlineMarkdown("**negrita**", { markers: false }), /^<strong>negrita<\/strong>$/);
  assert.match(renderInlineMarkdown("`código`", { markers: false }), /^<code class="md-code-inline">código<\/code>$/);
  assert.match(
    renderInlineMarkdown("[texto](https://example.com)", { markers: false }),
    /^<a class="md-link" href="https:\/\/example\.com" target="_blank" rel="noopener noreferrer">texto<\/a>$/
  );
});

test("renderInlineMarkdown reconoce wikilinks y etiquetas cuando se activan", () => {
  const wiki = renderInlineMarkdown("Ver [[Gn 1:1]] y ![[Gn 1:1|RV1909]]", { wikilinks: true });
  assert.equal(plain(wiki), "Ver [[Gn 1:1]] y ![[Gn 1:1|RV1909]]");
  assert.match(wiki, /data-md-link-type="ref" data-md-link-key="Gn 1:1"/);
  assert.match(wiki, /md-embed/);
  const tag = renderInlineMarkdown("Estudio #gracia y #fe", { tags: true });
  assert.match(tag, /<span class="md-tag-inline">#gracia<\/span>/);
  assert.match(tag, /<span class="md-tag-inline">#fe<\/span>/);
  assert.equal(plain(tag), "Estudio #gracia y #fe");
  assert.doesNotMatch(renderInlineMarkdown("#123", { tags: true }), /md-tag-inline/);
});

test("renderMarkdownLineHtml envuelve prefijos y conserva textContent idéntico a la fuente", () => {
  const raws = ["# Título", "## Subtítulo", "### Sección", "- lista", "1. uno", "> cita", "- [ ] tarea", "- [x] hecha", "---", "texto **fuerte**", ""];
  for (const raw of raws) {
    const res = renderMarkdownLineHtml(raw);
    assert.equal(plain(res.html), raw, `textContent de la línea: ${raw}`);
  }
  assert.equal(renderMarkdownLineHtml("# Título").kind, "h1");
  assert.match(renderMarkdownLineHtml("# Título").html, /^<span class="md-mark"># <\/span>Título$/);
  assert.match(renderMarkdownLineHtml("- lista").html, /<span class="md-mark">- <\/span>lista/);
  assert.equal(renderMarkdownLineHtml("3. tres").num, "3.");
  const task = renderMarkdownLineHtml("- [ ] tarea");
  assert.equal(task.kind, "task");
  assert.equal(task.checked, false);
  assert.match(task.html, /class="md-task-box"/);
  assert.match(task.html, /data-md-task="0"/);
  assert.match(renderMarkdownLineHtml("- [x] hecha").html, /data-md-task="1"/);
  assert.match(renderMarkdownLineHtml("---").html, /<hr class="md-hr-el">/);
  assert.match(renderMarkdownLineHtml("").html, /^$/);
});

test("markdownLinesToHtml genera HTML limpio agrupado y richHtmlToMarkdownLines lo revierte", () => {
  const lines = [
    "# Título",
    "## Subtítulo",
    "**negrita** y *cursiva* con `código` y ~~tachado~~",
    "- uno",
    "- dos",
    "- [ ] tarea pendiente",
    "- [x] tarea hecha",
    "1. primero",
    "2. segundo",
    "> cita uno",
    "> cita dos",
    "---",
    "[enlace](https://example.com)",
  ];
  const html = markdownLinesToHtml(lines);
  assert.match(html, /<h1>Título<\/h1>/);
  assert.match(html, /<h2>Subtítulo<\/h2>/);
  assert.match(html, /<strong>negrita<\/strong> y <em>cursiva<\/em> con <code class="md-code-inline">código<\/code> y <s>tachado<\/s>/);
  assert.match(html, /<ul><li>uno<\/li><li>dos<\/li><\/ul>/);
  assert.match(html, /<ul class="md-task-list"><li data-checked="false">tarea pendiente<\/li><li data-checked="true">tarea hecha<\/li><\/ul>/);
  assert.match(html, /<ol><li>primero<\/li><li>segundo<\/li><\/ol>/);
  assert.match(html, /<blockquote>cita uno<br>cita dos<\/blockquote>/);
  assert.match(html, /<hr>/);
  assert.match(html, /<a class="md-link" href="https:\/\/example\.com" target="_blank" rel="noopener noreferrer">enlace<\/a>/);
  assert.ok(!html.includes("md-mark"));
  assert.deepEqual(richHtmlToMarkdownLines(html), lines);

  const legacy =
    '<h1>Título</h1><p><strong>negrita</strong> y <em>cursiva</em></p><ul><li>Uno</li></ul><ol><li>a</li><li>b</li></ol><blockquote>cita</blockquote><div><br></div><div>fin</div>';
  assert.deepEqual(richHtmlToMarkdownLines(legacy), [
    "# Título",
    "**negrita** y *cursiva*",
    "- Uno",
    "1. a",
    "2. b",
    "> cita",
    "",
    "fin",
  ]);
  assert.deepEqual(richHtmlToMarkdownLines(""), [""]);
  assert.deepEqual(richHtmlToMarkdownLines("<p>Hola</p><script>alert(1)</script>"), ["Hola"]);
  assert.equal(markdownTextToHtml("# Hola"), "<h1>Hola</h1>");
});

test("sanitizeRichHtml conserva checklists, código y separador sin atributos peligrosos", () => {
  const clean = sanitizeRichHtml(
    '<ul class="md-task-list" onclick="x"><li data-checked="true" style="color:red">Tarea</li><li data-checked="false">Otra</li></ul><hr onclick="x"><code>x</code><ul class="otra"><li>Normal</li></ul>'
  );
  assert.equal(
    clean,
    '<ul class="md-task-list"><li data-checked="true">Tarea</li><li data-checked="false">Otra</li></ul><hr><code>x</code><ul><li>Normal</li></ul>'
  );
  assert.match(sanitizeRichHtml("<p>a</p>"), /^<p>a<\/p>$/);
  assert.equal(sanitizeRichHtml("<p>a &gt; b &amp; c &lt; d</p>"), "<p>a &gt; b &amp; c &lt; d</p>");
  assert.equal(sanitizeRichHtml("<p>a &amp;gt; b</p>"), "<p>a &amp;gt; b</p>");
  const md = htmlToMarkdown(
    '<h1>Título</h1><ol><li>uno</li><li>dos</li></ol><ul class="md-task-list"><li data-checked="true">hecha</li><li data-checked="false">pendiente</li></ul><blockquote>cita</blockquote><p>con <code>código</code></p><hr>'
  );
  assert.match(md, /# Título/);
  assert.match(md, /1\. uno\n2\. dos/);
  assert.match(md, /- \[x\] hecha\n- \[ \] pendiente/);
  assert.match(md, /> cita/);
  assert.match(md, /`código`/);
  assert.match(md, /---/);
});

test("applyMarkdownCommand envuelve, desenvuelve y limpia formato en la línea fuente", () => {
  assert.deepEqual(applyMarkdownCommand("hola mundo", 0, 4, "bold"), { line: "**hola** mundo", start: 2, end: 6 });
  assert.deepEqual(applyMarkdownCommand("**hola** mundo", 2, 6, "bold"), { line: "hola mundo", start: 0, end: 4 });
  assert.deepEqual(applyMarkdownCommand("hola mundo", 5, 10, "italic"), { line: "hola *mundo*", start: 6, end: 11 });
  assert.deepEqual(applyMarkdownCommand("hola mundo", 0, 4, "underline"), { line: "<u>hola</u> mundo", start: 3, end: 7 });
  assert.deepEqual(applyMarkdownCommand("hola mundo", 0, 4, "strikeThrough"), { line: "~~hola~~ mundo", start: 2, end: 6 });
  assert.deepEqual(applyMarkdownCommand("hola mundo", 6, 6, "bold"), { line: "hola **mundo**", start: 7, end: 12 });
  assert.deepEqual(applyMarkdownCommand("hola ", 5, 5, "bold"), { line: "hola ****", start: 7, end: 7 });
  assert.deepEqual(applyMarkdownCommand("hola **mundo**", 7, 12, "removeFormat"), { line: "hola mundo", start: 5, end: 10 });
  assert.deepEqual(applyMarkdownCommand("**hola** mundo", 0, 10, "removeFormat"), { line: "hola mundo", start: 0, end: 6 });
  assert.deepEqual(applyMarkdownCommand("hola **mundo**", 7, 12, "removeFormat"), { line: "hola mundo", start: 5, end: 10 });
});

test("splitMarkdownLineOnEnter divide párrafos y continúa listas, checklists, citas y numeración", () => {
  assert.deepEqual(splitMarkdownLineOnEnter("hola mundo", 4), { current: "hola", next: " mundo", caretLine: "next", caret: 0 });
  assert.deepEqual(splitMarkdownLineOnEnter("- uno", 5), { current: "- uno", next: "- ", caretLine: "next", caret: 2 });
  assert.deepEqual(splitMarkdownLineOnEnter("- ", 2), { current: "", next: "", caretLine: "current", caret: 0, exit: true });
  assert.deepEqual(splitMarkdownLineOnEnter("1. uno", 6), { current: "1. uno", next: "2. ", caretLine: "next", caret: 3 });
  assert.deepEqual(splitMarkdownLineOnEnter("- [ ] tarea", 11), {
    current: "- [ ] tarea",
    next: "- [ ] ",
    caretLine: "next",
    caret: 6,
  });
  assert.deepEqual(splitMarkdownLineOnEnter("- [x] hecha", 11), {
    current: "- [x] hecha",
    next: "- [ ] ",
    caretLine: "next",
    caret: 6,
  });
  assert.deepEqual(splitMarkdownLineOnEnter("> cita", 6), { current: "> cita", next: "> ", caretLine: "next", caret: 2 });
  assert.deepEqual(splitMarkdownLineOnEnter("> ", 2), { current: "", next: "", caretLine: "current", caret: 0, exit: true });
  assert.deepEqual(splitMarkdownLineOnEnter("# Título", 8), { current: "# Título", next: "", caretLine: "next", caret: 0 });
});
