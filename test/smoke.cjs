// Browser smoke test: create a project, update it, drop a file, visit every page and click every safe button.
// Run: npx vite --port 5181 & node test/smoke.cjs
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch(), p = await b.newPage(); const errs = [];
  p.on('pageerror', e => errs.push('PAGEERR ' + e.message)); p.on('dialog', d => { errs.push('DIALOG ' + d.message().slice(0, 60)); d.dismiss(); });
  await p.addInitScript(() => { window.prompt = () => null; }); // the Mac app's webview has no prompt()
  await p.goto('http://localhost:5181'); await p.waitForTimeout(1000);
  await p.fill('input[placeholder="New project name"]', 'Synthetic Proj'); await p.click('button:has-text("New project")');
  await p.fill('.tupdate textarea', 'IRB approved. Need to email Dr. Lee about the DUA by Friday.'); await p.click('text=Read update'); await p.click('.tprev button.primary');
  const eml = 'From: Pat Test <pat@example.org>\nSubject: Synthetic Proj DUA\n\nThe DUA is fully executed.';
  await p.evaluate((t) => { const dt = new DataTransfer(); dt.items.add(new File([t], 'note.eml')); const d = [...document.querySelectorAll('.drop')].pop(); d.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); }, eml);
  await p.waitForTimeout(600); console.log('toast:', (await p.textContent('.card.ok')).slice(0, 100));
  await p.click('button:has-text("Read them")'); console.log('preview:', (await p.textContent('.tprev')).slice(0, 160)); await p.click('.tprev button.primary');
  await p.click('button:has-text("Open chart review")'); console.log('study:', await p.$eval('.topbar select', s => s.value));
  for (const t of ['REDCap form', 'Registry', 'Autopilot', 'Reviews']) { await p.click(`button.pill:has-text("${t}")`); await p.waitForTimeout(150); }
  if (await p.$('input[placeholder^="Study ID"]')) { await p.fill('input[placeholder^="Study ID"]', 'R001'); await p.click('button:has-text("Open review")'); }
  for (const n of ['Projects', 'Chart Review', 'Training', 'Settings']) {
    await p.click(`button.nav:has-text("${n}")`); await p.waitForTimeout(200);
    const btns = await p.$$('main button:not([disabled])'); let c = 0;
    for (const bt of btns) { const t = ((await bt.textContent()) || '').trim(); if (/delete|remove|clear|sign out|finish/i.test(t) || !(await bt.isVisible().catch(() => false))) continue; try { await bt.click({ timeout: 1000 }); c++; } catch {} await p.waitForTimeout(50); }
    console.log(n, 'clicked', c, 'buttons');
    if (!(await p.$('aside'))) { console.log('APP CRASHED on', n); break; }
  }
  console.log(errs.length ? 'ERRORS: ' + errs.join(' | ') : 'no page errors'); await b.close();
  process.exit(errs.length ? 1 : 0);
})();
