// Smoke de navegador (Playwright/Chromium) sobre el build de producción.
// Requiere Playwright instalado aparte (no es dependencia del proyecto):
//   npm run preview   (en otra terminal)
//   node tests/smoke-browser.mjs [URL]
// URL por defecto: http://localhost:3002
// Si Playwright no está disponible, el script termina con SKIP (código 0).
import assert from "node:assert/strict";

let chromium;
try {
  ({ chromium } = await import("playwright"));
} catch {
  console.log("SKIP smoke-browser: Playwright no está instalado en este entorno.");
  process.exit(0);
}

const URL = process.argv[2] || process.env.SMOKE_BASE || "http://localhost:3002";
const results = [];
let failed = 0;

async function step(name, fn) {
  try {
    await fn();
    results.push(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    results.push(`FAIL ${name}: ${err.message}`);
  }
}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
page.setDefaultTimeout(15000);
const consoleErrors = [];
page.on("console", (m) => {
  if (m.type() === "error") consoleErrors.push(m.text());
});
page.on("pageerror", (e) => consoleErrors.push(String(e)));

await page.goto(URL, { waitUntil: "domcontentloaded" });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(900);

await step("1. App carga sin errores de consola, BSS y Akira Expanded", async () => {
  await page.waitForSelector("#view-home.active");
  const info = await page.evaluate(async () => {
    await document.fonts.ready;
    return {
      title: document.title,
      brand: document.querySelector(".bbs-logo")?.textContent,
      font: document.fonts.check('900 16px "Akira Expanded"'),
      family: getComputedStyle(document.querySelector(".bbs-logo")).fontFamily,
    };
  });
  assert.equal(info.brand, "BSS");
  assert.match(info.title, /BSS/);
  assert.ok(info.font);
  assert.match(info.family, /Akira Expanded/);
  assert.deepEqual(consoleErrors, []);
});

await step("2-4. Lectura: Génesis 1 (31 versículos), navegación y toggle con chips", async () => {
  await page.click("#home-resume-btn");
  await page.waitForSelector("#view-lectura.active #verses-container .verse");
  await page.waitForFunction(() => document.querySelectorAll("#verses-container .verse").length === 31);
  const verseNumbers = await page.$$eval("#verses-container .verse .verse-number", (els) => els.map((e) => e.textContent.trim()));
  assert.equal(verseNumbers.length, 31);
  assert.equal(verseNumbers[0], "1.");
  assert.equal(verseNumbers[30], "31.");
  assert.equal(await page.isDisabled("#dock-prev"), true);
  assert.equal(await page.isDisabled("#dock-next"), false);
  assert.equal(await page.locator(".read-dock .dock-btn").count(), 5);
  await page.click("#dock-next");
  await page.waitForFunction(() => /Génesis 2$/.test(document.getElementById("read-subbar")?.textContent || ""));
  assert.equal(await page.locator("#verses-container .verse").count(), 25);
  await page.click("#dock-prev");
  await page.waitForFunction(() => /Génesis 1$/.test(document.getElementById("read-subbar")?.textContent || ""));
  await page.click("#verses-container .verse:nth-child(2)");
  await page.waitForSelector("#verses-container .verse.selected .verse-actions .verse-tool-btn");
  const toolLabels = await page.$$eval("#verses-container .verse.selected .verse-tools .verse-tool-btn", (els) =>
    els.map((e) => e.getAttribute("aria-label"))
  );
  assert.deepEqual(toolLabels, ["Comentarios", "Interlineal", "Comparar versiones", "Nota"]);
  assert.equal(await page.locator("#verses-container .chip-plus").count(), 0, "sin botón +");
  assert.equal(await page.locator("#verses-container .verse.selected .chip").count(), 0, "sin chips de texto");
  assert.ok(!(await page.textContent("#verses-container")).includes("Versículos similares"));
});

await step("4b. Referencias: Génesis 1:1 muestra Referencias (16), va entre texto e iconos y salta a 1:3", async () => {
  await page.click("#verses-container .verse:nth-child(1)");
  await page.waitForSelector("#verses-container .verse.selected[data-segment-id='10001001001'] .xref-toggle");
  const toggle = page.locator("#verses-container .verse.selected .xref-toggle");
  assert.match((await toggle.textContent()).replace(/\s+/g, " ").trim(), /^Referencias \(16\)/);
  assert.equal(await page.locator("#verses-container .verse.selected .xref-list").isHidden(), true);
  await toggle.click();
  await page.waitForSelector("#verses-container .verse.selected .xref-list:not([hidden]) .xref-pill");
  const between = await page.evaluate(() => {
    const v = document.querySelector("#verses-container .verse.selected");
    const line = v.querySelector(".verse-line");
    const xrefs = v.querySelector(".verse-xrefs");
    const actions = v.querySelector(".verse-actions");
    return Boolean(line.compareDocumentPosition(xrefs) & 4 && xrefs.compareDocumentPosition(actions) & 4);
  });
  assert.ok(between, "referencias entre el texto y la fila de iconos");
  await page.click("#verses-container .verse.selected .xref-pill[data-verse='3']");
  await page.waitForSelector("#verses-container .verse.selected[data-segment-id='10001001003']");
  // Restaura la selección en 1:2 para el paso 5.
  await page.click("#verses-container .verse:nth-child(2)");
  await page.waitForSelector("#verses-container .verse.selected[data-segment-id='10001001002'] .verse-tools");
});

await step("5. Comentarios Génesis 1:2 en español y sin autores duplicados", async () => {
  await page.click("#verses-container .verse.selected [data-tool='comentarios']");
  await page.waitForSelector("#bottom-sheet.open .commentaries");
  const info = await page.evaluate(() => {
    const sheet = document.getElementById("bottom-sheet");
    const authors = [...sheet.querySelectorAll(".comm-author-name")].map((e) => e.textContent.trim());
    const eras = [...sheet.querySelectorAll(".comm-era-title")].map((e) => e.textContent.trim());
    const entries = [...sheet.querySelectorAll(".comm-entry")];
    const spanish = entries.filter((e) => !/en inglés/.test(e.closest(".comm-work-group")?.textContent || "")).length;
    const englishBlocks = [...sheet.querySelectorAll(".comm-work-group")].filter((g) =>
      /en inglés/.test(g.querySelector(".comm-work-meta")?.textContent || "")
    );
    const englishWithTranslate = englishBlocks.every((g) => !!g.querySelector("[data-action='translate-block']"));
    return {
      authors,
      text: sheet.textContent || "",
      title: document.getElementById("sheet-title")?.textContent,
      eras,
      spanish,
      englishWithTranslate,
    };
  });
  assert.match(info.title, /Comentarios — Génesis 1:2/);
  assert.ok(info.authors.length > 0);
  assert.equal(new Set(info.authors).size, info.authors.length);
  assert.ok(info.eras.length >= 3, `temporadas mostradas: ${info.eras.join(", ")}`);
  assert.ok(info.spanish > 0, "debe haber comentarios en español");
  assert.ok(info.englishWithTranslate, "los bloques solo en inglés deben tener un botón para traducir todo");
  await page.click("#bottom-sheet .sheet-close");
});

await step("5b. Comentarios Génesis 1:1: Hexaemeron agrupado y autores visibles; era vacía oculta en 1:10", async () => {
  await page.click("#verses-container .verse:nth-child(1)");
  await page.waitForSelector("#verses-container .verse.selected[data-segment-id='10001001001']");
  await page.click("#verses-container .verse.selected [data-tool='comentarios']");
  await page.waitForSelector("#bottom-sheet.open .commentaries");
  const g1 = await page.evaluate(() => {
    const sheet = document.getElementById("bottom-sheet");
    const works = [...sheet.querySelectorAll(".comm-work-group")];
    const hexa = works.find((w) => /^The Hexaemeron/.test(w.querySelector(".comm-work-title")?.textContent || ""));
    const authors = [...sheet.querySelectorAll(".comm-author-name")].map((e) => e.textContent.trim());
    return {
      authors,
      hexaCount: works.filter((w) => /^The Hexaemeron/.test(w.querySelector(".comm-work-title")?.textContent || "")).length,
      fragments: hexa ? hexa.querySelectorAll(".comm-entry.comm-fragment").length : 0,
      subtitles: hexa ? [...hexa.querySelectorAll(".comm-fragment-subtitle")].map((e) => e.textContent.trim()) : [],
      translateButtons: hexa ? hexa.querySelectorAll("[data-action='translate-block']").length : 0,
      metas: sheet.querySelectorAll(".comm-entry-meta").length,
    };
  });
  assert.ok(g1.authors.includes("Basilio de Cesarea"));
  assert.equal(g1.hexaCount, 1, "un solo bloque Hexaemeron");
  assert.equal(g1.fragments, 3, "tres fragmentos dentro del bloque");
  assert.ok(g1.subtitles[0].startsWith("Fragmento 1/3"));
  assert.ok(g1.subtitles[2].startsWith("Fragmento 3/3"));
  assert.equal(g1.translateButtons, 1, "un solo botón de traducción para todo el bloque");
  assert.equal(g1.metas, 0, "sin cabecera repetida por fragmento");
  await page.click("#bottom-sheet .sheet-close");

  await page.click("#verses-container .verse:nth-child(10)");
  await page.waitForSelector("#verses-container .verse.selected[data-segment-id='10001001010']");
  await page.click("#verses-container .verse.selected [data-tool='comentarios']");
  await page.waitForSelector("#bottom-sheet.open .commentaries");
  const eras = await page.$$eval("#bottom-sheet .comm-era-title", (els) => els.map((e) => e.textContent.trim()));
  assert.ok(eras.length > 0);
  assert.ok(!eras.includes("Reforma"), "la era Reforma vacía para 1:10 no se muestra");
  await page.click("#bottom-sheet .sheet-close");
});

await step("6. Interlineal Génesis 1:5 con tokens y glosa ES", async () => {
  await page.click("#verses-container .verse:nth-child(5)");
  await page.waitForSelector("#verses-container .verse.selected[data-segment-id='10001001005']");
  await page.click("#verses-container .verse.selected [data-tool='interlineal']");
  await page.waitForSelector("#bottom-sheet.open .interlinear-list .token-card");
  const info = await page.evaluate(() => {
    const sheet = document.getElementById("bottom-sheet");
    const cards = [...sheet.querySelectorAll(".token-card")];
    return {
      tokens: cards.length,
      strongs: [...sheet.querySelectorAll(".strong-pill")].map((e) => e.textContent.trim()),
      glosses: cards.map((c) => c.querySelector(".token-gloss")?.textContent || ""),
      english: /en inglés/.test(sheet.textContent || ""),
    };
  });
  assert.ok(info.tokens > 0);
  assert.ok(info.strongs.includes("H0430G"));
  assert.ok(info.glosses.some((g) => g.trim().length > 0));
  assert.equal(info.english, false);
});

await step("7. Strong V2: H0430G, g2980, XYZ y H0798 (sin ES), concordancia y salto a Lectura", async () => {
  await page.click("#bottom-sheet .token-card[data-strong='H0430G']");
  await page.waitForSelector("#bottom-sheet.open .strong-v2 .strong-fields");
  const h = await page.evaluate(() => {
    const sheet = document.getElementById("bottom-sheet");
    return {
      title: document.getElementById("sheet-title")?.textContent || "",
      labels: [...sheet.querySelectorAll(".strong-field-label")].map((e) => e.textContent.trim()),
      translated: [...sheet.querySelectorAll(".strong-translated-item")].map((e) => e.textContent.replace(/\s+/g, " ").trim()),
      actions: [...sheet.querySelectorAll(".strong-actions .action-pill")].map((e) => e.textContent.trim()),
      text: sheet.textContent || "",
    };
  });
  assert.equal(h.title, "Strong H0430G");
  assert.deepEqual(h.labels.slice(0, 3), ["Léxico", "Transliteración", "Clase de Palabra"]);
  assert.ok(h.labels.includes("Definición"));
  assert.ok(h.labels.includes("Traducido como"));
  assert.deepEqual(h.actions, ["COPIAR", "CERRAR", "CONCORDANCIA"]);
  assert.ok(h.translated.includes("seres celestiales(2088)"));
  assert.match(h.text, /אֱלֹהִים/);
  assert.match(h.text, /sust\. m\./);
  assert.match(h.text, /Door43 es-419 UHL/);

  // COPIAR muestra confirmación sin re-renderizar la ficha.
  await page.click("#bottom-sheet .strong-actions [data-action='copy']");
  await page.waitForFunction(
    () => document.querySelector("#bottom-sheet .strong-actions [data-action='copy']")?.textContent?.trim() === "COPIADO"
  );

  // «Traducido como» abre la concordancia filtrada por glosa; Volver regresa a la ficha.
  await page.click("#bottom-sheet .strong-translated-item");
  await page.waitForSelector("#bottom-sheet.open .concordance-row");
  const c1 = await page.evaluate(() => ({
    note: document.querySelector("#bottom-sheet .interlinear-note")?.textContent || "",
    rows: [...document.querySelectorAll("#bottom-sheet .concordance-row")].map((e) => e.textContent.replace(/\s+/g, " ").trim()),
  }));
  assert.match(c1.note, /2088 aparición/);
  assert.match(c1.note, /seres celestiales/);
  assert.ok(c1.rows[0].includes("Génesis 1:1"));
  assert.ok(c1.rows[0].includes("seres celestiales"));
  await page.click("#bottom-sheet [data-action='back']");
  await page.waitForSelector("#bottom-sheet.open .strong-v2 .strong-fields");

  // CONCORDANCIA y salto a Lectura desde la referencia.
  await page.click("#bottom-sheet .strong-actions [data-action='concordance']");
  await page.waitForSelector("#bottom-sheet.open .concordance-row");
  assert.match(await page.textContent("#bottom-sheet .interlinear-note"), /aparición/);
  await page.click("#bottom-sheet .concordance-row");
  await page.waitForFunction(() => !document.getElementById("bottom-sheet")?.classList.contains("open"));
  await page.waitForSelector("#view-lectura.active #verses-container .verse.selected");
  assert.equal(await page.locator("#view-lectura.active").count(), 1);

  // Interlineal → Strong → Volver funciona en una sola hoja (sin modales apiladas).
  await page.click("#verses-container .verse.selected [data-tool='interlineal']");
  await page.waitForSelector("#bottom-sheet.open .interlinear-list .token-card");
  await page.click("#bottom-sheet .token-card[data-strong='H0430G']");
  await page.waitForSelector("#bottom-sheet.open .strong-v2 .strong-fields");
  assert.equal(await page.textContent("#sheet-title"), "Strong H0430G");
  await page.click("#bottom-sheet [data-action='back']");
  await page.waitForSelector("#bottom-sheet.open .interlinear-list .token-card");
  await page.click("#bottom-sheet [data-action='back']");
  await page.waitForFunction(() => !document.getElementById("bottom-sheet")?.classList.contains("open"));
  assert.equal(await page.locator("#verses-container .verse.selected").count(), 1);
});

await step("8. Buscador «crio»: 30 resultados y salto a Lectura", async () => {
  await page.click("#read-search-btn");
  await page.waitForSelector("#view-buscador.active #search-input");
  await page.fill("#search-input", "crio");
  await page.click("#search-btn");
  await page.waitForFunction(() => /30 resultado/.test(document.getElementById("search-status")?.textContent || ""), null, {
    timeout: 20000,
  });
  assert.equal(await page.locator("#search-results .search-result").count(), 30);
  await page.click("#search-results .search-result");
  await page.waitForSelector("#view-lectura.active #verses-container .verse.selected");
  assert.match(await page.textContent("#read-subbar"), /Génesis/);
});

await step("8b. Cabecera despejada: hamburguesa + BSS, Buscar y subbarra centrada; sin selectores antiguos", async () => {
  await page.waitForSelector("#view-lectura.active");
  assert.equal(await page.locator("#read-menu-btn").count(), 0);
  assert.equal(await page.locator("#read-version-btn").count(), 0);
  assert.equal(await page.locator("#read-book-btn").count(), 0);
  assert.equal(await page.locator("#read-chapter-btn").count(), 0);
  assert.equal(await page.locator("#read-drawer-btn").count(), 1);
  assert.equal(await page.locator("#read-home-btn").count(), 1);
  assert.equal(await page.locator("#read-search-btn").count(), 1);
  assert.equal(await page.getAttribute("#read-search-btn", "aria-label"), "Buscar");
  assert.match(await page.textContent("#read-subbar"), /^RV1909 · Génesis \d+$/);
  const order = await page.evaluate(() =>
    ["read-drawer-btn", "read-home-btn", "read-search-btn"].map(
      (id) => document.getElementById(id)?.getBoundingClientRect().left ?? -1
    )
  );
  assert.deepEqual(order, [...order].sort((a, b) => a - b), "orden de cabecera: menú, BSS, Buscar");
  await page.click("#read-search-btn");
  await page.waitForSelector("#view-buscador.active #search-input");
  await page.click("#search-back-btn");
  await page.waitForSelector("#view-lectura.active");
});

await step("8c. Drawer y dock flotante: 5 iconos, selector central y cierre con Escape", async () => {
  assert.equal(await page.locator(".read-dock .dock-btn").count(), 5);
  const labels = await page.$$eval(".read-dock .dock-btn", (els) => els.map((e) => e.getAttribute("aria-label")));
  assert.deepEqual(labels, ["Menú de lectura", "Anterior", "Elegir versión, libro y capítulo", "Siguiente", "Lectura inmersiva"]);
  await page.click("#dock-menu");
  await page.waitForSelector("#read-tools-menu:not([hidden])");
  const readTools = await page.$$eval("#read-tools-menu [data-read-tool]", (els) => els.map((e) => e.getAttribute("data-read-tool")));
  assert.deepEqual(readTools, ["notas", "diccionario", "lectura-dividida"], "el menú de herramientas ofrece Notas, Diccionario y Lectura dividida");
  assert.equal(await page.locator("#bottom-sheet.open").count(), 0, "el menú de herramientas no abre la hoja inferior");
  await page.mouse.click(20, 130);
  await page.waitForFunction(() => document.getElementById("read-tools-menu")?.hidden === true);
  await page.click("#read-drawer-btn");
  await page.waitForSelector("#drawer-root.open");
  assert.equal(await page.locator("#drawer-root [data-drawer-nav='home']").count(), 1);
  assert.equal(await page.locator("#drawer-root [data-drawer-nav='lectura']").count(), 1);
  assert.equal(await page.locator("#drawer-root [data-drawer-nav='notas']").count(), 1);
  assert.equal(await page.locator("#drawer-root [data-drawer-nav='diccionario']").count(), 0);
  assert.deepEqual(
    await page.$$eval("#drawer-root .drawer-section-label", (els) => els.map((e) => e.textContent.trim())),
    ["Navegación principal", "Herramientas"]
  );
  assert.equal(await page.locator("#drawer-root [data-drawer-action='settings']").count(), 1);
  assert.equal(await page.locator("#drawer-exit").count(), 1);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.getElementById("drawer-root")?.classList.contains("open"));
  await page.click("#dock-selector");
  await page.waitForSelector("#picker-layer [data-picker-tab='version']");
  await page.click("#picker-layer [data-picker-tab='book']");
  await page.waitForSelector("#picker-layer [data-picker-book='01']");
  await page.click("#picker-layer [data-picker-tab='chapter']");
  await page.waitForSelector("#picker-layer [data-picker-chapter='1']");
  await page.click("#picker-layer .picker-close");
  await page.waitForFunction(() => !document.getElementById("picker-layer"));
  await page.click("#dock-immersive");
  await page.waitForSelector("#immersive-layer");
  await page.waitForSelector("#imm-text .imm-verse");
  const normalVerses = await page.locator("#verses-container .verse").count();
  assert.equal(await page.locator("#imm-text .imm-verse").count(), normalVerses);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.getElementById("immersive-layer"));
  await page.waitForSelector("#view-lectura.active #verses-container .verse");
});

await step("9. Notas: guardar por versículo, chip de versión y vista Notas", async () => {
  const note = "Nota smoke BSS " + Date.now();
  await page.click("#verses-container .verse.selected [data-tool='nota-verso']");
  await page.waitForSelector("#bottom-sheet.open textarea.note-input");
  await page.click("#bottom-sheet [data-action='back']");
  await page.waitForFunction(() => !document.getElementById("bottom-sheet")?.classList.contains("open"));
  await page.click("#verses-container .verse.selected [data-tool='nota-verso']");
  await page.waitForSelector("#bottom-sheet.open textarea.note-input");
  assert.equal(await page.locator("#bottom-sheet [data-note-mode='shared']").count(), 1);
  assert.equal(await page.locator("#bottom-sheet [data-note-mode='specific']").count(), 1);
  await page.fill("#bottom-sheet textarea.note-input", note);
  await page.waitForTimeout(150);
  await page.click("#bottom-sheet .sheet-close");
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForTimeout(900);
  await page.click('[data-nav-tab="lectura"]');
  await page.waitForSelector("#view-lectura.active");
  await page.click("#dock-menu");
  await page.waitForSelector("#read-tools-menu:not([hidden])");
  await page.click('#read-tools-menu [data-read-tool="notas"]');
  await page.waitForSelector("#view-vault.active .vault-note-item");
  await page.click("#view-vault [data-vault-tab='verse']");
  const texts = await page.$$eval("#view-vault .vault-note-excerpt", (els) => els.map((e) => e.textContent));
  assert.ok(texts.some((t) => t.includes(note)));
});

await step("10. Apocalipsis 22: botón Siguiente deshabilitado", async () => {
  await page.click("#vault-back-btn");
  await page.waitForSelector("#view-lectura.active #verses-container .verse");
  const beforePicker = await page.textContent("#read-subbar");
  await page.click("#dock-selector");
  await page.waitForSelector("#picker-layer [data-picker-tab='book']");
  await page.click("#picker-layer [data-picker-tab='book']");
  await page.waitForSelector("#picker-layer [data-picker-book='66']");
  await page.click("#picker-layer [data-picker-book='66']");
  await page.waitForSelector("#picker-layer [data-picker-chapter='22']");
  assert.equal(await page.locator("#picker-layer [data-picker-chapter]").count(), 22, "Apocalipsis tiene 22 capítulos");
  assert.equal(await page.textContent("#read-subbar"), beforePicker, "elegir libro no navega automáticamente");
  await page.click("#picker-layer [data-picker-chapter='22']");
  assert.equal(await page.textContent("#read-subbar"), beforePicker, "elegir capítulo no navega hasta confirmar");
  assert.equal(await page.isEnabled("#picker-layer [data-picker-confirm]"), true);
  await page.click("#picker-layer [data-picker-confirm]");
  await page.waitForFunction(() => /RV1909 · Apocalipsis 22$/.test(document.getElementById("read-subbar")?.textContent || ""));
  await page.waitForSelector("#view-lectura.active #verses-container .verse");
  assert.equal(await page.locator("#verses-container .verse").count(), 21);
  assert.equal(await page.isDisabled("#dock-next"), true);
  assert.equal(await page.isDisabled("#dock-prev"), false);
});

await step("Consola sin errores durante todo el recorrido", async () => {
  assert.deepEqual(consoleErrors, []);
});

await browser.close();
for (const line of results) console.log(line);
console.log(`\n${results.length - failed}/${results.length} PASS`);
process.exit(failed ? 1 : 0);
