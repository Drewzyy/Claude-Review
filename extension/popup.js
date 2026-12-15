const $ = (id) => document.getElementById(id);
const outEl = $("out");
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const show = (cls, msg) => (outEl.innerHTML = `<p class="${cls}">${esc(msg)}</p>`);
async function tab() { const [t] = await chrome.tabs.query({ active: true, currentWindow: true }); return t; }

async function refreshConn() {
  const { cpToken } = await chrome.storage.local.get("cpToken");
  const c = $("conn");
  if (!cpToken) { c.className = "m"; c.textContent = "Not paired. Paste the token shown in ChartPilot, then Save."; return false; }
  const r = await CPBridge.ping();
  if (r.ok) { c.className = "ok"; c.textContent = `Connected (port ${r.port})`;
    if (r.appVersion) {
      const mine = chrome.runtime.getManifest().version;
      c.textContent += `. Extension v${mine}, app v${r.appVersion}`;
      if (CPBridge.semverNewer(r.appVersion, mine)) c.textContent += ". A newer ChartPilot is installed. Reopen the app, then reload the extension.";
    }
    return true; }
  c.className = "bad";
  c.textContent = r.error === "bad-token" ? "ChartPilot rejected this token. Paste it again." : "ChartPilot is not reachable. Is the app running? (Clipboard mode still works.)";
  return false;
}
$("save").onclick = async () => { await chrome.storage.local.set({ cpToken: $("token").value.trim() }); $("token").value = ""; await refreshConn(); };
refreshConn();

// Legacy clipboard format {var:{type,value}} or {plan:{...}} / {values:{...}} -> plan
function toPlan(data) {
  if (!data || typeof data !== "object" || data.chartpilot) return null;
  if (data.plan && data.plan.values) return data.plan;
  if (data.values && typeof data.values === "object") return data;
  const values = {};
  for (const [v, d] of Object.entries(data)) {
    if (!d || typeof d !== "object" || !("value" in d)) return null;
    values[v] = d.type === "checkbox" ? String(d.value).split(",").filter(Boolean) : String(d.value);
  }
  return Object.keys(values).length ? { values } : null;
}
async function clipboardPlan() { try { return toPlan(JSON.parse(await navigator.clipboard.readText())); } catch { return null; } }

$("auto").onclick = async () => {
  try {
    const t = await tab();
    const origin = new URL(t.url).origin;
    // Needed so autopilot can continue on the next page of a multi-page form (activeTab expires on navigation).
    try { if (!(await chrome.permissions.contains({ origins: [origin + "/*"] }))) await chrome.permissions.request({ origins: [origin + "/*"] }); } catch {}
    let plan = null, via = "ChartPilot";
    const r = await CPBridge.getPlan();
    if (r.ok && r.data && r.data.plan) plan = null; // content script fetches the live plan itself
    else { plan = await clipboardPlan(); via = "clipboard"; if (!plan) return show("bad", r.ok ? "ChartPilot has no plan ready, and the clipboard has no fill data." : "ChartPilot is not reachable and the clipboard has no fill data."); }
    await chrome.scripting.executeScript({ target: { tabId: t.id }, files: ["fill.js", "autopilot.js"] });
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: t.id }, func: (p) => globalThis.CPAutopilot.start({ plan: p }), args: [plan] });
    if (result && result.ok) await chrome.storage.session.set({ ["ap_" + t.id]: { on: true, plan } });
    else await chrome.storage.session.remove("ap_" + t.id);
    if (result && result.ok) show("ok", `Autopilot started from ${via} plan. Watch the page; move the mouse or press a key to take over.`);
    else show("bad", result && result.reason === "not-redcap" ? "This does not look like a REDCap data entry form." : "No plan available.");
  } catch (e) { try { await chrome.storage.session.remove("ap_" + (await tab()).id); } catch {} show("bad", e.message); }
};

$("send").onclick = async () => {
  try {
    const t = await tab();
    await chrome.scripting.executeScript({ target: { tabId: t.id }, files: ["scan.js"] });
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: t.id }, func: () => globalThis.CPScan.collect() });
    const r = await CPBridge.post("/inbox", result);
    const what = result.kind === "redcap_form" ? `REDCap form "${result.form || "unnamed"}" (${result.fields.length} fields)`
      : result.kind === "email" ? `email "${result.subject || "(no subject)"}" (${result.text.length.toLocaleString()} characters)`
      : `page "${result.title || result.url}" (${result.text.length.toLocaleString()} characters of text)`;
    if (r.ok) show("ok", `Sent to ChartPilot: ${what}.`);
    else show("bad", `Not sent (${r.error === "unreachable" ? "ChartPilot is not reachable" : r.error === "no-token" ? "not paired" : r.error}). Would have sent: ${what}.`);
  } catch (e) { show("bad", e.message); }
};

$("read").onclick = async () => {
  try {
    const t = await tab();
    await chrome.scripting.executeScript({ target: { tabId: t.id }, files: ["scan.js"] });
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: t.id }, func: () => (globalThis.CPScan.isRedcap(document) ? globalThis.CPScan.readForm(document, location) : null) });
    if (!result) return show("bad", "No REDCap form found on this page. Open the record's form first.");
    await navigator.clipboard.writeText(JSON.stringify({ chartpilot: "form", form: result.form, html: result.html }));
    show("ok", `Copied form "${result.form || "unnamed"}". In ChartPilot, open REDCap Configuration and click Paste from clipboard.`);
  } catch (e) { show("bad", e.message); }
};

$("practice").onclick = async () => {
  const r = await CPBridge.post("/inbox", { kind: "practice" });
  if (r.ok) show("ok", "Opened the practice run in ChartPilot. Switch to the app, pick a route, and use Practice capture.");
  else show("bad", r.error === "unreachable" ? "ChartPilot is not reachable. Start the app, then try again." : r.error === "no-token" ? "Not paired yet." : r.error);
};

$("go").onclick = async () => {
  const plan = await clipboardPlan();
  if (!plan) return show("bad", "Clipboard does not have ChartPilot fill data. In ChartPilot: Review > Report > Copy fill data, then try again.");
  try {
    const t = await tab();
    await chrome.scripting.executeScript({ target: { tabId: t.id }, files: ["fill.js"] });
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: t.id }, func: (p, ow) => (globalThis.CPFill.isRedcapForm(document) ? globalThis.CPFill.run(p, { overwrite: ow }) : null), args: [plan, $("ow").checked] });
    if (!result) return show("bad", "This does not look like a REDCap data entry form.");
    const rows = result.details.concat(result.blank.map((n) => ({ name: n, s: "m", m: "left blank for you" })));
    const bad = result.mismatched.length + result.missing.length;
    outEl.innerHTML = `<p class="${bad ? "warn" : "ok"}">${result.filled.length} verified, ${bad} need attention. Nothing was saved.</p>` +
      rows.map((r) => `<div class="r"><span class="${r.s}">${r.s === "ok" ? "OK" : r.s === "bad" ? "FAIL" : r.s === "warn" ? "CHECK" : "-"}</span> <b>${esc(r.name)}</b> <span class="m">${esc(r.m)}</span></div>`).join("");
  } catch (e) { show("bad", e.message); }
};
