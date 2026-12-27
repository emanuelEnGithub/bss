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
  await page.click("#home-last-btn");
  await page.waitForSelector("#bottom-sheet.open [data-nav='genesis']");
  await page.click("#bottom-sheet.open [data-nav='genesis']");
  await page.waitForSelector("#view-lectura.active #verses-container .verse");
  await page.waitForFunction(() => document.querySelectorAll("#verses-container .verse").length === 31);
  assert.equal(await page.isDisabled("#dock-prev"), true);
  assert.equal(await page.isDisabled("#dock-next"), false);
  assert.equal(await page.locator(".read-dock .dock-btn").count(), 5);
  assert.equal(await page.locator("#read-version-btn").count(), 1);
  assert.equal(await page.locator(".read-selectors .pill-select").count(), 3);
  await page.click("#dock-next");
  await page.waitForFunction(() => document.getElementById("read-chapter-btn")?.textContent?.startsWith("2"));
  assert.equal(await page.locator("#verses-container .verse").count(), 25);
  await page.click("#dock-prev");
  await page.waitForFunction(() => document.getElementById("read-chapter-btn")?.textContent?.startsWith("1"));
  await page.click("#verses-container .verse:nth-child(2)");
  await page.waitForSelector("#verses-container .verse.selected .verse-actions");
  const chips = await page.$$eval("#verses-container .verse.selected .chip", (els) => els.map((e) => e.textContent.trim()));
  assert.deepEqual(chips, ["Comentarios", "Interlineal", "+"]);
});

await step("5. Comentarios Génesis 1:2 en español y sin autores duplicados", async () => {
  await page.click("#verses-container .verse.selected [data-tool='comentarios']");
  await page.waitForSelector("#bottom-sheet.open .commentaries");
  const info = await page.evaluate(() => {
    const sheet = document.getElementById("bottom-sheet");
    const authors = [...sheet.querySelectorAll(".comm-author-name")].map((e) => e.textContent.trim());
    const eras = [...sheet.querySelectorAll(".comm-era-title")].map((e) => e.textContent.trim());
    const entries = [...sheet.querySelectorAll(".comm-entry")];
    const spanish = entries.filter((e) => !/en inglés/.test(e.textContent || "")).length;
    const englishWithTranslate = entries
      .filter((e) => /en inglés/.test(e.textContent || ""))
      .every((e) => !!e.querySelector("[data-action='translate']"));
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
  assert.ok(info.englishWithTranslate, "los comentarios solo en inglés deben tener botón Traducir");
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

  // g2980 desde el menú + → Strong y ficha Strong V2.
  await page.click("#verses-container .verse.selected .chip-plus");
  await page.waitForSelector("#bottom-sheet.open [data-tool='strong']");
  await page.click("#bottom-sheet [data-tool='strong']");
  await page.waitForSelector("#bottom-sheet.open #lex-search-input");
  await page.fill("#bottom-sheet #lex-search-input", "g2980");
  await page.click("#bottom-sheet [data-action='search']");
  await page.waitForSelector("#bottom-sheet.open #lex-search-result .lex-lemma");
  const g = await page.textContent("#bottom-sheet #lex-search-result");
  assert.match(g, /G2980/);
  assert.match(g, /hablar/);
  assert.match(g, /Door43 es-419 UGL/);
  await page.click("#bottom-sheet #lex-search-result [data-strong='G2980']");
  await page.waitForSelector("#bottom-sheet.open .strong-v2 .strong-fields");
  assert.equal(await page.textContent("#sheet-title"), "Strong G2980");
  const gv = await page.evaluate(() => {
    const sheet = document.getElementById("bottom-sheet");
    return {
      labels: [...sheet.querySelectorAll(".strong-field-label")].map((e) => e.textContent.trim()),
      translated: [...sheet.querySelectorAll(".strong-translated-item")].map((e) => e.textContent.replace(/\s+/g, " ").trim()),
      text: sheet.textContent || "",
    };
  });
  assert.ok(gv.labels.includes("Clase de Palabra"));
  assert.ok(gv.labels.includes("Traducido como"));
  assert.ok(gv.translated.includes("hablar(274)"));
  assert.match(gv.text, /verbo/);
  // CERRAR conserva Lectura sin re-renderizar.
  await page.click("#bottom-sheet .strong-actions [data-action='close']");
  await page.waitForFunction(() => !document.getElementById("bottom-sheet")?.classList.contains("open"));
  assert.equal(await page.locator("#verses-container .verse.selected").count(), 1);

  // XYZ (inexistente: el buscador de códigos lo rechaza con aviso) y H0798 (sin datos ES → respaldo en inglés).
  await page.click("#verses-container .verse.selected .chip-plus");
  await page.waitForSelector("#bottom-sheet.open [data-tool='strong']");
  await page.click("#bottom-sheet [data-tool='strong']");
  await page.waitForSelector("#bottom-sheet.open #lex-search-input");
  await page.fill("#bottom-sheet #lex-search-input", "XYZ");
  await page.click("#bottom-sheet [data-action='search']");
  await page.waitForFunction(() => /Código no válido/.test(document.getElementById("lex-search-result")?.textContent || ""));

  await page.fill("#bottom-sheet #lex-search-input", "H0798");
  await page.click("#bottom-sheet [data-action='search']");
  await page.waitForSelector("#bottom-sheet.open #lex-search-result .lex-lemma");
  const en = await page.textContent("#bottom-sheet #lex-search-result");
  assert.match(en, /en inglés/);
  assert.match(en, /Pisgah/);
  await page.click("#bottom-sheet #lex-search-result [data-strong='H0798']");
  await page.waitForSelector("#bottom-sheet.open .strong-v2 .strong-fields");
  assert.equal(await page.textContent("#sheet-title"), "Strong H0798");
  const enText = await page.textContent("#bottom-sheet");
  assert.match(enText, /no tiene datos en español/);
  assert.match(enText, /laderas/);
  await page.click("#bottom-sheet .strong-actions [data-action='close']");
  await page.waitForFunction(() => !document.getElementById("bottom-sheet")?.classList.contains("open"));
});

await step("8. Buscador «crio»: 30 resultados y salto a Lectura", async () => {
  await page.click("#read-home-btn");
  await page.waitForSelector("#view-home.active");
  await page.click("#home-tools-btn");
  await page.waitForSelector("#bottom-sheet.open [data-general='buscador']");
  await page.click("#bottom-sheet [data-general='buscador']");
  await page.waitForSelector("#view-buscador.active #search-input");
  await page.fill("#search-input", "crio");
  await page.click("#search-btn");
  await page.waitForFunction(() => /30 resultado/.test(document.getElementById("search-status")?.textContent || ""), null, {
    timeout: 20000,
  });
  assert.equal(await page.locator("#search-results .search-result").count(), 30);
  await page.click("#search-results .search-result");
  await page.waitForSelector("#view-lectura.active #verses-container .verse.selected");
  assert.match(await page.textContent("#read-book-btn"), /Génesis/);
});

await step("9. Notas: guardar por segment.id y recuperar tras recarga", async () => {
  const note = "Nota smoke BSS " + Date.now();
  await page.click("#verses-container .verse.selected .chip-plus");
  await page.waitForSelector("#bottom-sheet.open [data-tool='notas']");
  await page.click("#bottom-sheet [data-tool='notas']");
  await page.waitForSelector("#bottom-sheet.open textarea.note-input");
  await page.fill("#bottom-sheet textarea.note-input", note);
  await page.waitForTimeout(150);
  await page.click("#bottom-sheet .sheet-close");
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForTimeout(900);
  await page.click("#home-notes-btn");
  await page.waitForSelector("#bottom-sheet.open .note-item");
  const texts = await page.$$eval("#bottom-sheet .note-item-text", (els) => els.map((e) => e.textContent));
  assert.ok(texts.includes(note));
});

await step("10. Apocalipsis 22: botón Siguiente deshabilitado", async () => {
  await page.click("#bottom-sheet .sheet-close");
  await page.click("#home-tools-btn");
  await page.waitForSelector("#bottom-sheet.open [data-general='buscador']");
  await page.click("#bottom-sheet [data-general='buscador']");
  await page.waitForSelector("#view-buscador.active #search-input");
  await page.click("#search-back-btn");
  await page.waitForSelector("#view-home.active");
  await page.click("#hero-read-btn");
  await page.waitForSelector("#view-lectura.active #verses-container .verse");
  await page.click("#read-book-btn");
  await page.waitForSelector("#bottom-sheet.open [data-chooser-file='66']");
  await page.click("#bottom-sheet [data-chooser-file='66']");
  await page.waitForSelector("#bottom-sheet.open [data-chooser-chapter='22']");
  await page.click("#bottom-sheet [data-chooser-chapter='22']");
  await page.waitForFunction(() => document.getElementById("read-chapter-btn")?.textContent?.startsWith("22"));
  await page.waitForSelector("#view-lectura.active #verses-container .verse");
  assert.equal(await page.locator("#verses-container .verse").count(), 21);
  assert.equal(await page.isDisabled("#dock-next"), true);
  assert.equal(await page.isDisabled("#dock-prev"), false);
});

await step("11. Referencias cruzadas: Génesis 1:1 muestra 16 y salta a Juan 1:1", async () => {
  await page.click("#read-book-btn");
  await page.waitForSelector("#bottom-sheet.open [data-chooser-file='01']");
  await page.click("#bottom-sheet [data-chooser-file='01']");
  await page.waitForSelector("#bottom-sheet.open [data-chooser-chapter='1']");
  await page.click("#bottom-sheet [data-chooser-chapter='1']");
  await page.waitForFunction(
    () => document.getElementById("read-book-btn")?.textContent?.includes("Génesis") && document.getElementById("read-chapter-btn")?.textContent?.startsWith("1")
  );
  await page.waitForSelector("#verses-container .verse");
  await page.click("#verses-container .verse:nth-child(1)");
  await page.waitForSelector("#verses-container .verse.selected[data-segment-id='10001001001'] .xref-toggle");
  assert.equal(await page.textContent("#verses-container .verse.selected .xref-toggle"), "Referencias cruzadas (16) ▾");
  await page.click("#verses-container .verse.selected .xref-toggle");
  assert.equal(await page.locator("#verses-container .verse.selected .xref-list .xref-pill").count(), 16);
  assert.equal(
    await page.evaluate(() => !document.querySelector("#verses-container .verse.selected .xref-list")?.hasAttribute("hidden")),
    true
  );
  await page.click("#verses-container .verse.selected .xref-pill[data-file='43'][data-chapter='1'][data-verse='1']");
  await page.waitForFunction(() => document.getElementById("read-book-btn")?.textContent?.includes("Juan"));
  await page.waitForSelector("#verses-container .verse.selected[data-segment-id='10043001001']");
});

await step("12. Comentarios Mateo 11:1 sin Catena Aurea ni JFB en inglés duplicados", async () => {
  await page.click("#read-book-btn");
  await page.waitForSelector("#bottom-sheet.open [data-chooser-file='40']");
  await page.click("#bottom-sheet [data-chooser-file='40']");
  await page.waitForSelector("#bottom-sheet.open [data-chooser-chapter='11']");
  await page.click("#bottom-sheet [data-chooser-chapter='11']");
  await page.waitForFunction(
    () => document.getElementById("read-book-btn")?.textContent?.includes("Mateo") && document.getElementById("read-chapter-btn")?.textContent?.startsWith("11")
  );
  await page.waitForSelector("#verses-container .verse");
  await page.click("#verses-container .verse:nth-child(1)");
  await page.waitForSelector("#verses-container .verse.selected[data-segment-id='10040011001']");
  await page.click("#verses-container .verse.selected [data-tool='comentarios']");
  await page.waitForSelector("#bottom-sheet.open .commentaries");
  const info = await page.evaluate(() => {
    const sheet = document.getElementById("bottom-sheet");
    return {
      authors: [...sheet.querySelectorAll(".comm-author-name")].map((e) => e.textContent.trim()),
      text: sheet.textContent || "",
    };
  });
  assert.equal(new Set(info.authors).size, info.authors.length);
  assert.ok(info.authors.includes("Tomás de Aquino"));
  assert.ok(info.authors.includes("Robert Jamieson, A. R. Fausset y David Brown"));
  assert.ok(!info.authors.includes("David Brown"));
  assert.ok(!info.authors.includes("A. R. Fausset"));
  assert.ok(!/Catena Aurea: Commentary on the Four Gospels/.test(info.text));
  assert.ok(!/A Commentary, Critical and Explanatory/.test(info.text));
  await page.click("#bottom-sheet .sheet-close");
});

await step("13. Notas: abrir y cerrar sin escribir no crea nota vacía", async () => {
  await page.click("#read-book-btn");
  await page.waitForSelector("#bottom-sheet.open [data-chooser-file='01']");
  await page.click("#bottom-sheet [data-chooser-file='01']");
  await page.waitForSelector("#bottom-sheet.open [data-chooser-chapter='1']");
  await page.click("#bottom-sheet [data-chooser-chapter='1']");
  await page.waitForFunction(
    () => document.getElementById("read-book-btn")?.textContent?.includes("Génesis") && document.getElementById("read-chapter-btn")?.textContent?.startsWith("1")
  );
  await page.waitForSelector("#verses-container .verse");
  await page.click("#verses-container .verse:nth-child(2)");
  await page.waitForSelector("#verses-container .verse.selected[data-segment-id='10001001002']");
  await page.click("#verses-container .verse.selected .chip-plus");
  await page.waitForSelector("#bottom-sheet.open [data-tool='notas']");
  await page.click("#bottom-sheet [data-tool='notas']");
  await page.waitForSelector("#bottom-sheet.open textarea.note-input");
  await page.click("#bottom-sheet .sheet-close");
  await page.waitForTimeout(600);
  await page.click("#read-home-btn");
  await page.waitForSelector("#view-home.active");
  await page.click("#home-notes-btn");
  await page.waitForSelector("#bottom-sheet.open");
  await page.waitForTimeout(300);
  const items = await page.$$eval("#bottom-sheet .note-item-text", (els) => els.map((e) => e.textContent || ""));
  assert.equal(items.length, 1);
  assert.ok(!items.some((t) => /Nota vacía/.test(t)));
  await page.click("#bottom-sheet .sheet-close");
});

await step("14. Limpiar cachés en Lectura conserva selección y herramientas", async () => {
  await page.click("#home-last-btn");
  await page.waitForSelector("#view-lectura.active #verses-container .verse");
  await page.click("#verses-container .verse:nth-child(2)");
  await page.waitForSelector("#verses-container .verse.selected[data-segment-id='10001001002']");
  await page.click("#dock-settings");
  await page.waitForSelector("#bottom-sheet.open [data-action='clear-cache']");
  await page.click("#bottom-sheet [data-action='clear-cache']");
  await page.waitForFunction(() => /Cachés limpiadas/.test(document.getElementById("cache-status")?.textContent || ""), null, {
    timeout: 20000,
  });
  await page.click("#bottom-sheet .sheet-close");
  await page.waitForTimeout(300);
  assert.equal(await page.getAttribute("#verses-container .verse.selected", "data-segment-id"), "10001001002");
  assert.equal(await page.locator("#verses-container .verse").count(), 31);
  await page.click("#verses-container .verse:nth-child(3)");
  await page.waitForSelector("#verses-container .verse.selected[data-segment-id='10001001003']");
  await page.click("#verses-container .verse.selected [data-tool='comentarios']");
  await page.waitForSelector("#bottom-sheet.open .commentaries");
  assert.equal(await page.textContent("#sheet-title"), "Comentarios — Génesis 1:3");
  await page.click("#bottom-sheet .sheet-close");
});

await step("15. Reintentar carga fallida abre el capítulo solicitado (Juan 3)", async () => {
  const errorsBefore = consoleErrors.length;
  await page.route("**/data/rv1909/spa/chapters/43_3.json", (route) => route.abort());
  await page.click("#read-book-btn");
  await page.waitForSelector("#bottom-sheet.open [data-chooser-file='43']");
  await page.click("#bottom-sheet [data-chooser-file='43']");
  await page.waitForSelector("#bottom-sheet.open [data-chooser-chapter='3']");
  await page.click("#bottom-sheet [data-chooser-chapter='3']");
  await page.waitForSelector("#verses-container .reading-error [data-action='retry-reading']");
  await page.unroute("**/data/rv1909/spa/chapters/43_3.json");
  await page.click("#verses-container .reading-error [data-action='retry-reading']");
  await page.waitForSelector("#verses-container .verse");
  await page.waitForFunction(
    () => document.getElementById("read-book-btn")?.textContent?.includes("Juan") && document.getElementById("read-chapter-btn")?.textContent?.startsWith("3")
  );
  assert.equal(await page.locator("#verses-container .verse").count(), 36);
  for (let i = consoleErrors.length - 1; i >= errorsBefore; i--) {
    if (/Failed to fetch|ERR_FAILED/.test(consoleErrors[i])) consoleErrors.splice(i, 1);
  }
});

await step("16. Vault: embeds BES/RV1865 y trigger @ se cierra tras texto", async () => {
  await page.click("#read-home-btn");
  await page.waitForSelector("#view-home.active");
  await page.click("#home-tools-btn");
  await page.waitForSelector("#bottom-sheet.open [data-general='vault']");
  await page.click("#bottom-sheet [data-general='vault']");
  await page.waitForSelector("#view-vault.active");
  await page.waitForSelector("#vault-new-btn");
  await page.click("#vault-new-btn");
  await page.waitForSelector("#vault-editor-input");
  await page.fill("#vault-editor-title", "Prueba versiones");
  await page.fill("#vault-editor-input", "![[Gn 1:1|BES]]\n\n![[Gn 1:1|RV1865]]");
  await page.waitForTimeout(700);
  await page.waitForSelector("#vault-preview .vault-embed-verse");
  await page.waitForTimeout(1200);
  const vault = await page.evaluate(() => {
    const preview = document.getElementById("vault-preview");
    return {
      embeds: [...preview.querySelectorAll(".vault-embed")].map((e) => ({
        version: e.getAttribute("data-embed-version"),
        text: e.textContent.replace(/\s+/g, " ").trim(),
      })),
      unavailable: preview.querySelectorAll(".vault-embed-unavailable").length,
    };
  });
  assert.equal(vault.unavailable, 0);
  assert.ok(vault.embeds.some((e) => e.version === "BES" && /Al principio Dios hizo/.test(e.text)));
  assert.ok(vault.embeds.some((e) => e.version === "RV1865" && /En el principio creó Dios/.test(e.text)));
  await page.fill("#vault-editor-input", "@Gn 1:1 hola");
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => document.getElementById("trigger-popover")?.hidden), true);
});

await step("Consola sin errores durante todo el recorrido", async () => {
  assert.deepEqual(consoleErrors, []);
});

await browser.close();
for (const line of results) console.log(line);
console.log(`\n${results.length - failed}/${results.length} PASS`);
process.exit(failed ? 1 : 0);
