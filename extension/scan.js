// Page scanners used by the popup ("Send this page to ChartPilot"). Assigns globalThis.CPScan.
(function (g) {
  "use strict";
  const cleanUrl = (loc) => loc.origin + loc.pathname;
  const cap = (s) => (s || "").slice(0, 500000);
  const q = (root, sels) => { for (const s of sels) { try { const e = root.querySelector(s); if (e && e.innerText && e.innerText.trim()) return e.innerText.trim(); } catch (_) {} } return ""; };

  function isRedcap(doc) {
    return !!(doc.querySelector('input[name="redcap_csrf_token"]') || (doc.querySelector("#form") && doc.querySelector("tr[sq_id]")) || doc.querySelector('[name$="___radio"], [id$="-tr"]'));
  }
  const isOutlook = (loc) => /(^|\.)(outlook\.office\.com|outlook\.office365\.com|outlook\.live\.com)$/.test(loc.hostname);

  // Same approach as the original readPage: serialize #form (or body) plus the form name.
  function readForm(doc, loc) {
    const f = doc.querySelector("#form") || doc.body;
    const name = new URLSearchParams(loc.search).get("page") || (doc.querySelector("#form") && doc.querySelector("#form").getAttribute("name")) || "";
    const fields = [];
    f.querySelectorAll("tr[sq_id]").forEach((tr) => {
      const n = tr.getAttribute("sq_id");
      const type = tr.querySelector('input[type=checkbox][name^="__chk__"]') ? "checkbox" : tr.querySelector("input[type=radio]") ? "radio" : tr.querySelector("select") ? "dropdown" : tr.querySelector("textarea") ? "textarea" : "text";
      const lab = tr.querySelector(".labelrc, td.labelrc, label");
      fields.push({ name: n, type, label: lab ? lab.textContent.replace(/\s+/g, " ").trim().slice(0, 300) : "" });
    });
    return { kind: "redcap_form", url: cleanUrl(loc), form: name, fields, html: f.outerHTML };
  }

  function readEmail(doc, loc) {
    const pane = doc.querySelector('[aria-label="Reading pane"], [data-app-section="ConversationContainer"], [role="region"][aria-label*="eading"]') || null;
    const root = pane || doc;
    const subject = q(root, ['[data-testid="subject"]', '[data-testid="SubjectText"]', '[role="heading"][aria-level="2"]', '[role="heading"]', "h1", "h2"]) || doc.title || "";
    const from = q(root, ['[data-testid="SenderPersona"]', '[data-testid="sender"]', '[aria-label^="From"]', "span[title*='@']"]);
    const date = q(root, ['[data-testid="SentReceivedSavedTime"]', "time", '[aria-label^="Sent"]', '[aria-label^="Received"]']);
    let text = "";
    if (pane && pane.innerText && pane.innerText.trim()) text = pane.innerText;
    if (!text.trim()) { const sel = g.getSelection && g.getSelection().toString(); if (sel && sel.trim()) text = sel; }
    if (!text.trim()) { const main = doc.querySelector('[role="main"]') || doc.body; text = main.innerText || ""; }
    return { kind: "email", subject: subject.replace(/\s+/g, " ").slice(0, 500), from: from.replace(/\s+/g, " ").slice(0, 300), date: date.replace(/\s+/g, " ").slice(0, 100), text: cap(text) };
  }

  function readPage(doc, loc) {
    return { kind: "page", url: cleanUrl(loc), title: doc.title || "", text: cap(doc.body ? doc.body.innerText : "") };
  }

  function collect(doc, loc) {
    doc = doc || g.document; loc = loc || g.location;
    if (isOutlook(loc)) return readEmail(doc, loc);
    if (isRedcap(doc)) return readForm(doc, loc);
    return readPage(doc, loc);
  }
  g.CPScan = { collect, isRedcap, isOutlook, readForm, readEmail, readPage };
})(globalThis);
