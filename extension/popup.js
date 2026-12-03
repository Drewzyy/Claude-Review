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

document.getElementById("go").onclick = async () => {
  const outEl = document.getElementById("out");
  let data;
  try { data = JSON.parse(document.getElementById("d").value); } catch { outEl.innerHTML = '<p class="bad">Not valid fill data.</p>'; return; }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: fillPage, args: [data, document.getElementById("ow").checked] });
    const bad = result.filter((r) => r.s !== "ok").length;
    outEl.innerHTML = `<p class="${bad ? "warn" : "ok"}">${result.length - bad} verified, ${bad} need attention. Nothing was saved.</p>` +
      result.map((r) => `<div class="r"><span class="${r.s}">${r.s === "ok" ? "OK" : r.s === "bad" ? "FAIL" : "CHECK"}</span> <b>${r.v}</b> <span class="m">${r.m}</span></div>`).join("");
  } catch (e) { outEl.innerHTML = `<p class="bad">${e.message}</p>`; }
};
