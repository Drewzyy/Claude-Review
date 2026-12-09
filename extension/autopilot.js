// Autopilot content script (injected on demand). Requires fill.js. Assigns globalThis.CPAutopilot.
// It only sets field values. It never clicks Save/Submit or any button on the page.
(function (g) {
  "use strict";
  if (g.CPAutopilot) return;
  const ORANGE = "#ff8c00";
  const S = { ctl: null, root: null, tint: null, status: null, list: null, btnTake: null, btnResume: null, plan: null, resume: false, finished: false };
  const send = (m) => { try { return chrome.runtime.sendMessage(m); } catch (_) { return Promise.resolve(null); } };

  function mk(tag, css, text) { const e = document.createElement(tag); if (css) e.style.cssText = css; if (text) e.textContent = text; return e; }
  function mount() {
    if (S.root && S.root.isConnected) return;
    S.tint = mk("div", `position:fixed;inset:0;z-index:2147483646;pointer-events:none;background:rgba(255,140,0,0.12);border:3px solid ${ORANGE};box-sizing:border-box`);
    S.tint.id = "cp-autopilot-tint";
    S.root = mk("div", `position:fixed;right:14px;bottom:14px;z-index:2147483647;width:300px;max-height:60vh;overflow:auto;background:#fff;color:#222;border:2px solid ${ORANGE};border-radius:8px;padding:10px;font:12px -apple-system,Segoe UI,sans-serif;box-shadow:0 4px 18px rgba(0,0,0,.3);pointer-events:auto`);
    S.root.id = "cp-autopilot-root";
    S.status = mk("div", "font-weight:600;margin-bottom:6px", "Autopilot");
    const btn = (label, bg) => mk("button", `background:${bg};color:#fff;border:0;border-radius:5px;padding:5px 10px;margin-right:6px;font-weight:700;cursor:pointer`, label);
    S.btnTake = btn("TAKEOVER", ORANGE); S.btnTake.type = "button";
    S.btnResume = btn("Resume", "#2e8b57"); S.btnResume.type = "button"; S.btnResume.style.display = "none";
    const stop = btn("Stop", "#777"); stop.type = "button";
    S.list = mk("div", "margin-top:8px;font-size:11px;color:#444;white-space:pre-wrap");
    S.btnTake.onclick = () => S.ctl && S.ctl.pause();
    S.btnResume.onclick = () => S.ctl && S.ctl.resume();
    stop.onclick = () => stopAll();
    S.root.append(S.status, S.btnTake, S.btnResume, stop, S.list);
    document.documentElement.append(S.tint, S.root);
  }
  const say = (t) => { if (S.status) S.status.textContent = t; };
  const inPanel = (e) => !!(S.root && e.target && S.root.contains(e.target));

  function onPause() { if (S.tint) S.tint.style.display = "none"; S.btnTake.style.display = "none"; S.btnResume.style.display = ""; say("Autopilot paused. You are in control."); }
  function onResume() { if (S.tint) S.tint.style.display = ""; S.btnTake.style.display = ""; S.btnResume.style.display = "none"; S.list.textContent = ""; execute(); }

  function stopAll() {
    if (S.ctl) { S.ctl.paused = true; S.ctl.token++; S.ctl.detach(); }
    if (S.root) S.root.remove();
    if (S.tint) S.tint.remove();
    S.root = S.tint = null; S.ctl = null;
    send({ type: "autopilot-off" });
  }

  async function loadPlan(plan) {
    if (plan && plan.values) return plan;
    const r = await send({ type: "bridge", path: "/plan" });
    return r && r.ok && r.data && r.data.plan ? r.data.plan : null;
  }

  async function start({ plan, resume } = {}) {
    S.resume = !!resume;
    if (!g.CPFill.isRedcapForm(document)) {
      if (!resume) { mount(); say("This does not look like a REDCap data entry form."); if (S.tint) S.tint.style.display = "none"; }
      return { ok: false, reason: "not-redcap" };
    }
    S.plan = await loadPlan(plan);
    if (!S.plan) { mount(); if (S.tint) S.tint.style.display = "none"; say("No plan from ChartPilot. Send a plan from the app (or copy fill data) and try again."); return { ok: false, reason: "no-plan" }; }
    if (S.ctl) S.ctl.detach();
    mount();
    S.ctl = g.CPFill.createController({ onPause, onResume, ignore: inPanel });
    execute();
    return { ok: true };
  }

  async function execute() {
    const ctl = S.ctl;
    S.list.textContent = "";
    say("Autopilot: starting");
    const res = await g.CPFill.run(S.plan, { controller: ctl, onProgress: (p) => { if (!ctl.paused) say(`Autopilot: filling ${p.done}/${p.total}`); } });
    if (res.paused) return;
    if (res.recordMismatch) {
      if (S.tint) S.tint.style.display = "none";
      S.btnTake.style.display = "none"; S.btnResume.style.display = "none";
      say(`Plan is for record ${res.recordMismatch.plan} but this page is record ${res.recordMismatch.page} — not filling`);
      S.list.textContent = "";
      send({ type: "autopilot-off" });
      return;
    }
    const attention = res.mismatched.length;
    const touched = res.filled.length + attention;
    if (touched === 0 && S.resume) { say("Autopilot is on. No planned fields on this page."); S.list.textContent = res.recordUnconfirmed ? "WARNING: Could not confirm the record on this page — check you are on the right patient." : ""; if (S.tint) S.tint.style.display = "none"; return; }
    if (S.tint) S.tint.style.display = "none";
    S.btnTake.style.display = "none";
    say("This page is done. Review it and click Save & Go To Next Page yourself; autopilot continues on the next page.");
    const lines = [`${res.filled.length} filled and verified, ${attention} need attention.`];
    for (const d of res.details) if (d.s === "bad") lines.push(`CHECK ${d.name}: ${d.m}`);
    if (res.missing.length) lines.push(`Not on this page: ${res.missing.join(", ")}`);
    if (res.blank.length) lines.push(`Left blank for you: ${res.blank.join(", ")}`);
    if (res.recordUnconfirmed) lines.unshift("WARNING: Could not confirm the record on this page — check you are on the right patient.");
    S.list.textContent = lines.join("\n");
    // No field values are ever sent: variable names only, and the URL without query string.
    send({ type: "bridge", path: "/result", method: "POST", body: { kind: "fill", url: location.origin + location.pathname, filled: res.filled, mismatched: res.mismatched, missing: res.missing, blank: res.blank } });
  }

  g.CPAutopilot = { start, stop: stopAll };
})(globalThis);
