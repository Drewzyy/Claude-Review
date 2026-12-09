// ChartPilot fill engine. Plain script: injected as a content script file and imported by tests.
// Assigns globalThis.CPFill. Never clicks anything except radio/checkbox inputs.
(function (g) {
  "use strict";
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const norm = (s) => String(s == null ? "" : s).replace(/\s+/g, " ").trim().toLowerCase();
  const truthy = (v) => v === true || ["1", "true", "yes", "checked", "on"].includes(norm(v));
  const isNum = (s) => s !== "" && !isNaN(Number(s));

  // plan.values -> items [{name, value} | {name, map:{code:bool}}]. varname___code keys describe checkbox codes.
  function normalize(values) {
    const items = new Map();
    for (const [k, v] of Object.entries(values || {})) {
      const i = k.lastIndexOf("___");
      if (i > 0 && i + 3 < k.length) {
        const name = k.slice(0, i), code = k.slice(i + 3);
        const it = items.get(name) || { name, map: {} };
        if (!it.map) it.map = {};
        it.map[code] = truthy(v);
        items.set(name, it);
      } else {
        const prev = items.get(k);
        items.set(k, Object.assign(prev || { name: k }, { value: v }));
      }
    }
    return [...items.values()];
  }

  function isVisible(el) {
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      if (n.hidden) return false;
      const st = (n.ownerDocument.defaultView || g).getComputedStyle(n);
      if (st.display === "none" || st.visibility === "hidden") return false;
    }
    return true;
  }

  // CSS.escape with a fallback for environments that lack it. Variable names are never trusted in selectors.
  const esc = (s) => (g.CSS && g.CSS.escape ? g.CSS.escape(String(s)) : String(s).replace(/[^\w-]/g, (c) => "\\" + c));

  // Only a real REDCap data-entry row counts. No whole-document fallback: generic names must never match unrelated inputs.
  function rowOf(name, doc) {
    return doc.querySelector(`tr[sq_id="${esc(name)}"]`) || doc.getElementById(`${name}-tr`);
  }

  // Record id shown on the page: URL ?id=, else REDCap's record selector/field. Returns "" when it cannot be determined.
  function pageRecord(doc) {
    doc = doc || g.document;
    try {
      const u = new URL((doc.defaultView && doc.defaultView.location ? doc.defaultView : g).location.href).searchParams.get("id");
      if (u && u.trim()) return u.trim();
    } catch (_) {}
    for (const sel of ["select#record", "input#record", "input[name=record_id]", "#record_id"]) {
      const e = doc.querySelector(sel);
      const v = e && (e.value || "").trim();
      if (v) return v;
    }
    return "";
  }

  function labelOf(el) {
    const d = el.ownerDocument;
    let lab = el.id ? d.querySelector(`label[for="${esc(el.id)}"]`) : null;
    if (!lab) lab = el.closest("label");
    if (lab) return norm(lab.textContent);
    // REDCap often renders: <input> <label>text</label> or bare text after the input
    const sib = el.nextSibling;
    if (sib && sib.nodeType === 3) return norm(sib.textContent);
    if (sib && sib.nodeType === 1 && sib.tagName === "LABEL") return norm(sib.textContent);
    return "";
  }

  // Find the control(s) for a variable. Returns null when not present on the page.
  function locate(name, doc) {
    const row = rowOf(name, doc);
    if (!row) return null;
    const scope = row;
    const all = (sel) => [...scope.querySelectorAll(sel)];
    const chk = all("input[type=checkbox]").filter((c) => c.name.startsWith(`__chk__${name}_RC_`));
    if (chk.length) return { type: "checkbox", els: chk, row, anchor: row };
    const rad = all("input[type=radio]").filter((r) => r.name === `${name}___radio` || r.name === name);
    if (rad.length) return { type: "radio", els: rad, row, anchor: row };
    const sel = scope.querySelector(`select[name="${esc(name)}"]`);
    if (sel) return { type: "select", els: [sel], row, anchor: row };
    const ta = scope.querySelector(`textarea[name="${esc(name)}"]`);
    if (ta) return { type: "text", els: [ta], row, anchor: row };
    const inp = all(`input[name="${esc(name)}"]`).find((i) => !["hidden", "radio", "checkbox", "button", "submit"].includes(i.type));
    if (inp) return { type: "text", els: [inp], row, anchor: row };
    return null;
  }

  const codeOf = (cb, name) => cb.name.slice(`__chk__${name}_RC_`.length);

  function safeClick(el) {
    if (!(el && el.tagName === "INPUT" && (el.type === "radio" || el.type === "checkbox"))) throw new Error("CPFill refuses to click anything but radio/checkbox inputs");
    el.click();
  }
  function fire(el, types) {
    const W = el.ownerDocument.defaultView || g;
    for (const t of types) el.dispatchEvent(new W.Event(t, { bubbles: true }));
  }
  function nativeSet(el, v) {
    const W = el.ownerDocument.defaultView || g;
    const proto = el.tagName === "SELECT" ? W.HTMLSelectElement : el.tagName === "TEXTAREA" ? W.HTMLTextAreaElement : W.HTMLInputElement;
    const d = Object.getOwnPropertyDescriptor(proto.prototype, "value");
    if (d && d.set) d.set.call(el, v); else el.value = v;
  }

  // Current state helpers
  function currentOf(loc, name) {
    if (loc.type === "checkbox") return loc.els.filter((c) => c.checked).map((c) => codeOf(c, name)).sort().join(",");
    if (loc.type === "radio") { const r = loc.els.find((x) => x.checked); return r ? r.value : ""; }
    return loc.els[0].value;
  }

  // Apply one item. Returns {changed, ok, reason, verify()} ; verify re-reads the DOM.
  function applyItem(loc, item, name, overwrite) {
    const el = loc.els[0];
    if (loc.type === "checkbox") {
      let want; // code -> bool, plus whether unspecified codes must be off
      const codes = loc.els.map((c) => codeOf(c, name));
      const byLabel = (x) => { const i = loc.els.findIndex((c) => labelOf(c) === norm(x)); return i >= 0 ? codes[i] : String(x); };
      if (item.map) { want = {}; for (const [c, on] of Object.entries(item.map)) want[byLabel(c)] = on; }
      else {
        const arr = Array.isArray(item.value) ? item.value : String(item.value ?? "").split(",").filter((s) => s !== "");
        want = {}; for (const c of codes) want[c] = false;
        for (const x of arr) want[byLabel(String(x).trim())] = true;
      }
      for (const c of Object.keys(want)) if (!codes.includes(c) && want[c]) return { ok: false, reason: `option ${c} not on form` };
      const verify = () => { const l = locate(name, el.ownerDocument); return !!l && l.els.every((c) => !(codeOf(c, name) in want) || c.checked === want[codeOf(c, name)]); };
      if (verify()) return { changed: false, ok: true, verify };
      const anyChecked = loc.els.some((c) => c.checked);
      if (anyChecked && !overwrite && !item.map) return { ok: false, reason: "has a different existing value, not changed" };
      for (const c of loc.els) { const code = codeOf(c, name); if (code in want && c.checked !== want[code]) safeClick(c); }
      return { changed: true, ok: true, verify };
    }
    const wantRaw = Array.isArray(item.value) ? item.value[0] : item.value;
    const want = String(wantRaw == null ? "" : wantRaw);
    if (loc.type === "radio") {
      let r = loc.els.find((x) => x.value === want) || loc.els.find((x) => labelOf(x) && labelOf(x) === norm(want));
      if (!r) return { ok: false, reason: `option ${want} not on form` };
      const val = r.value;
      const verify = () => { const l = locate(name, el.ownerDocument); return !!l && currentOf(l, name) === val; };
      if (r.checked) return { changed: false, ok: true, verify };
      if (currentOf(loc, name) && !overwrite) return { ok: false, reason: "has a different existing value, not changed" };
      safeClick(r);
      if (!r.checked) { r.checked = true; fire(r, ["input", "change"]); }
      fire(r, ["blur"]);
      return { changed: true, ok: true, verify };
    }
    if (loc.type === "select") {
      const opt = [...el.options].find((o) => o.value === want) || [...el.options].find((o) => norm(o.textContent) === norm(want));
      if (!opt) return { ok: false, reason: `option ${want} not on form` };
      const val = opt.value;
      const verify = () => { const l = locate(name, el.ownerDocument); return !!l && l.els[0].value === val; };
      if (el.value === val) return { changed: false, ok: true, verify };
      if (el.value && !overwrite) return { ok: false, reason: "has a different existing value, not changed" };
      el.focus(); nativeSet(el, val); fire(el, ["input", "change", "blur"]);
      return { changed: true, ok: true, verify };
    }
    const same = (a, b) => a === b || (isNum(a) && isNum(b) && Number(a) === Number(b));
    const verify = () => { const l = locate(name, el.ownerDocument); return !!l && same(l.els[0].value, want); };
    if (same(el.value, want)) return { changed: false, ok: true, verify };
    if (el.value && !overwrite) return { ok: false, reason: "has a different existing value, not changed" };
    el.focus(); nativeSet(el, want); fire(el, ["input", "change", "blur"]);
    return { changed: true, ok: true, verify };
  }

  // Resolves when the DOM has been quiet for `quiet` ms (or `max` ms elapsed, or the run was interrupted).
  function settle(doc, { quiet = 300, max = 3000, interrupted = () => false } = {}) {
    const W = doc.defaultView || g;
    return new Promise((res) => {
      let last = Date.now(); const start = last;
      const mo = new W.MutationObserver(() => { last = Date.now(); });
      mo.observe(doc.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
      const step = Math.max(5, Math.min(50, quiet));
      const tick = () => {
        const now = Date.now();
        if (interrupted() || now - last >= quiet || now - start >= max) { mo.disconnect(); res(); } else setTimeout(tick, step);
      };
      setTimeout(tick, step);
    });
  }

  // Pause controller. Real user input (isTrusted) pauses; our own synthetic events never do.
  function createController(opts = {}) {
    const doc = opts.document || g.document;
    const isUser = opts.isUser || ((e) => e.isTrusted === true);
    const ignore = opts.ignore || (() => false);
    const ctl = { paused: false, token: 0, pause() { if (ctl.paused) return; ctl.paused = true; ctl.token++; opts.onPause && opts.onPause(); }, resume() { if (!ctl.paused) return; ctl.paused = false; ctl.token++; opts.onResume && opts.onResume(); }, detach() { for (const t of ["mousedown", "keydown"]) doc.removeEventListener(t, handler, true); } };
    const handler = (e) => { if (isUser(e) && !ignore(e)) ctl.pause(); };
    for (const t of ["mousedown", "keydown"]) doc.addEventListener(t, handler, true);
    return ctl;
  }

  function isRedcapForm(doc) {
    doc = doc || g.document;
    return !!doc.querySelector("tr[sq_id]");
  }

  // Main loop. plan = {values:{...}}. Returns {paused, filled, mismatched, missing, blank, details}.
  async function run(plan, opts = {}) {
    const doc = opts.document || g.document;
    const items = normalize(plan && plan.values);
    const ctl = opts.controller || { paused: false, token: 0 };
    const myToken = ctl.token;
    const stop = () => ctl.paused || ctl.token !== myToken;
    const overwrite = !!opts.overwrite;
    // Wrong-patient guard: never fill when the page's record differs from the plan's record.
    const pr = pageRecord(doc), want = plan && plan.record != null ? String(plan.record).trim() : "";
    if (pr && want && pr.toLowerCase() !== want.toLowerCase()) {
      return { paused: false, filled: [], mismatched: [], missing: [], blank: [], details: [], recordMismatch: { plan: want, page: pr } };
    }
    const recordUnconfirmed = !pr || !want;
    const done = new Map(); // name -> {ok, reason, verify}
    const progress = () => opts.onProgress && opts.onProgress({ done: done.size, total: items.length });
    progress();
    let attempted;
    do {
      attempted = 0;
      for (const it of items) {
        if (stop()) return finish(true);
        if (done.has(it.name)) continue;
        let loc = null;
        try { loc = locate(it.name, doc); } catch (_) { done.set(it.name, { ok: false, reason: "invalid variable name", verify: () => false }); attempted++; continue; }
        if (!loc || !isVisible(loc.anchor)) continue;
        attempted++;
        let r;
        try { r = applyItem(loc, it, it.name, overwrite); } catch (e) { r = { ok: false, reason: String(e.message || e) }; }
        done.set(it.name, r);
        progress();
        if (r.changed) await settle(doc, { quiet: opts.quietMs ?? 300, max: opts.maxMs ?? 3000, interrupted: stop });
      }
    } while (attempted > 0);
    if (stop()) return finish(true);
    return finish(false);

    function finish(paused) {
      const filled = [], mismatched = [], details = [];
      for (const [name, r] of done) {
        if (r.ok && r.verify()) { filled.push(name); details.push({ name, s: "ok", m: r.changed ? "filled, verified" : "already set" }); }
        else { mismatched.push(name); details.push({ name, s: "bad", m: r.ok ? "field does not read back the planned value" : r.reason }); }
      }
      const planned = new Set(items.map((i) => i.name));
      const missing = paused ? [] : items.filter((i) => !done.has(i.name)).map((i) => i.name);
      for (const n of missing) details.push({ name: n, s: "warn", m: "not on this page" });
      const blank = [];
      doc.querySelectorAll("tr[sq_id]").forEach((tr) => { const n = tr.getAttribute("sq_id"); if (!planned.has(n) && isVisible(tr)) blank.push(n); });
      return { paused, filled, mismatched, missing, blank, details, recordUnconfirmed };
    }
  }

  g.CPFill = { run, normalize, locate, isVisible, settle, createController, isRedcapForm, safeClick, pageRecord };
})(globalThis);
