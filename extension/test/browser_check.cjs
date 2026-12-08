// Real-browser check (not part of vitest): node extension/test/browser_check.cjs
const { chromium } = require("playwright");
const path = require("path");
const assert = require("assert");
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto("file://" + path.join(__dirname, "fixture_redcap.html"));
  await page.evaluate(() => { window.__clicks = 0; document.querySelectorAll("button,input[type=button],input[type=submit]").forEach((b) => b.addEventListener("click", () => window.__clicks++)); });
  await page.addScriptTag({ path: path.join(__dirname, "..", "fill.js") });
  const res = await page.evaluate(() => CPFill.run({ values: { subj_note: "hi", visit_type: "Screening", has_event: "1", event_desc: "d", event_sev: "1", symptoms___1: "1", symptoms___3: "1", initials: "ab", not_here: "x" } }));
  console.log(JSON.stringify(res));
  assert.deepStrictEqual(res.filled.sort(), ["event_desc", "event_sev", "has_event", "subj_note", "symptoms", "visit_type"]);
  assert.deepStrictEqual(res.mismatched, ["initials"]);
  assert.deepStrictEqual(res.missing, ["not_here"]);
  assert.deepStrictEqual(res.blank, ["notes_extra"]);
  assert.strictEqual(await page.inputValue('[name="event_sev"]'), "1");
  assert.strictEqual(await page.isChecked('[name="__chk__symptoms_RC_3"]'), true);
  assert.strictEqual(await page.isChecked('[name="__chk__symptoms_RC_2"]'), false);
  assert.strictEqual(await page.evaluate(() => window.__clicks), 0);
  // a real (trusted) mouse press pauses a controller
  const paused = await page.evaluate(() => { window.c = CPFill.createController(); return window.c.paused; });
  await page.mouse.move(5, 5); await page.mouse.down(); await page.mouse.up();
  assert.strictEqual(paused, false);
  assert.strictEqual(await page.evaluate(() => window.c.paused), true);
  await page.keyboard.press("a"); // already paused, still fine
  await browser.close();
  console.log("browser check OK");
})().catch((e) => { console.error(e); process.exit(1); });
