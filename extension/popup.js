// Runs in the page via chrome.scripting. Self-contained: no network, no storage.
async function fillPage(data, overwrite) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const q = (s) => document.querySelector(s);
  const esc = (s) => CSS.escape(s);
  const fire = (el) => ["input", "change", "blur"].forEach((t) => el.dispatchEvent(new Event(t, { bubbles: true })));
  const setVal = (el, v) => {
    const proto = el.tagName === "SELECT" ? HTMLSelectElement : el.tagName === "TEXTAREA" ? HTMLTextAreaElement : HTMLInputElement;
    Object.getOwnPropertyDescriptor(proto.prototype, "value").set.call(el, v); fire(el);
  };
  const visible = (v) => { const tr = q(`#${esc(v)}-tr`); return !tr || tr.offsetParent !== null; };
  const read = (v, type) => {
    if (type === "checkbox") return [...document.querySelectorAll(`input[type=checkbox][name^="__chk__${esc(v)}_RC_"]`)].filter((c) => c.checked).map((c) => c.name.split("_RC_")[1]).sort().join(",");
    if (["radio", "yesno", "truefalse"].includes(type)) { const r = q(`input[type=radio][name="${esc(v)}___radio"]:checked`); return r ? r.value : (q(`input[name="${esc(v)}"]`)?.value ?? ""); }
    const el = q(`[name="${esc(v)}"]`); return el ? el.value : null;
  };
  if (!q("#form") && !document.querySelector('input[name="redcap_csrf_token"]')) return [{ v: "", s: "bad", m: "This does not look like a REDCap data entry form." }];
  const out = [], pending = Object.entries(data);
  for (let pass = 0; pass < 4 && pending.length; pass++) { // later passes catch fields revealed by branching
    for (let i = pending.length - 1; i >= 0; i--) {
      const [v, { type, value }] = pending[i];
      const cur = read(v, type);
      if (cur === null) continue;
      if (!visible(v)) continue;
      pending.splice(i, 1);
      const want = type === "checkbox" ? String(value).split(",").filter(Boolean).sort().join(",") : String(value);
      if (cur === want) { out.push({ v, s: "ok", m: "already set" }); continue; }
      if (cur && !overwrite) { out.push({ v, s: "warn", m: `has '${cur}', not changed (wanted '${want}')` }); continue; }
      if (type === "checkbox") {
        document.querySelectorAll(`input[type=checkbox][name^="__chk__${esc(v)}_RC_"]`).forEach((c) => {
          const on = want.split(",").includes(c.name.split("_RC_")[1]); if (c.checked !== on) c.click();
        });
      } else if (["radio", "yesno", "truefalse"].includes(type)) {
        const r = q(`input[type=radio][name="${esc(v)}___radio"][value="${esc(want)}"]`);
        if (!r) { out.push({ v, s: "bad", m: `option ${want} not on form` }); continue; }
        r.click();
      } else {
        const el = q(`[name="${esc(v)}"]`);
        if (el.tagName === "SELECT" && ![...el.options].some((o) => o.value === want)) { out.push({ v, s: "bad", m: `option ${want} not on form` }); continue; }
        el.focus(); setVal(el, want);
      }
      await sleep(150);
      const got = read(v, type);
      out.push(got === want ? { v, s: "ok", m: `filled ${want}, verified` } : { v, s: "bad", m: `entered '${want}' but field reads '${got}'` });
    }
    await sleep(300);
  }
  for (const [v] of pending) out.push({ v, s: "warn", m: "not on this page or hidden by branching" });
  return out;
}

function readPage() {
  const f = document.querySelector("#form") || document.body;
  const name = new URLSearchParams(location.search).get("page") || document.querySelector("#form")?.getAttribute("name") || "";
  if (!document.querySelector('input[name="redcap_csrf_token"]') && !f.querySelector('[name$="___radio"], [id$="-tr"]')) return null;
  return { form: name, html: f.outerHTML };
}
const outEl = document.getElementById("out");
const show = (cls, msg) => (outEl.innerHTML = `<p class="${cls}">${msg}</p>`);
async function tab() { const [t] = await chrome.tabs.query({ active: true, currentWindow: true }); return t; }

document.getElementById("read").onclick = async () => {
  try {
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: (await tab()).id }, func: readPage });
    if (!result) return show("bad", "No REDCap form found on this page. Open the record's form first.");
    await navigator.clipboard.writeText(JSON.stringify({ chartpilot: "form", form: result.form, html: result.html }));
    show("ok", `Copied form "${result.form || "unnamed"}". In ChartPilot, open REDCap Configuration and click Paste from clipboard.`);
  } catch (e) { show("bad", e.message); }
};

document.getElementById("go").onclick = async () => {
  let data;
  try { data = JSON.parse(await navigator.clipboard.readText()); } catch { return show("bad", "Clipboard does not have ChartPilot fill data. In ChartPilot: Review > Report > Copy fill data, then try again."); }
  if (!data || typeof data !== "object" || data.chartpilot) return show("bad", "Clipboard does not have ChartPilot fill data. In ChartPilot: Review > Report > Copy fill data.");
  try {
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: (await tab()).id }, func: fillPage, args: [data, document.getElementById("ow").checked] });
    const bad = result.filter((r) => r.s !== "ok").length;
    outEl.innerHTML = `<p class="${bad ? "warn" : "ok"}">${result.length - bad} verified, ${bad} need attention. Nothing was saved.</p>` +
      result.map((r) => `<div class="r"><span class="${r.s}">${r.s === "ok" ? "OK" : r.s === "bad" ? "FAIL" : "CHECK"}</span> <b>${r.v}</b> <span class="m">${r.m}</span></div>`).join("");
  } catch (e) { show("bad", e.message); }
};
