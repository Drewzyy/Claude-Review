// Service worker: proxies bridge calls for content scripts and re-arms autopilot on new pages of a tab.
importScripts("bridge.js");

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === "bridge") {
    CPBridge.req(msg.path, { method: msg.method || "GET", body: msg.body }).then(sendResponse, (e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }
  if (msg && msg.type === "autopilot-off" && sender.tab) {
    chrome.storage.session.remove("ap_" + sender.tab.id).then(() => sendResponse({ ok: true }));
    return true;
  }
});

chrome.tabs.onRemoved.addListener((tabId) => chrome.storage.session.remove("ap_" + tabId));

// A new page loaded in a tab where autopilot is on: inject again and continue on fields present in the plan.
chrome.tabs.onUpdated.addListener(async (tabId, info) => {
  if (info.status !== "complete") return;
  const key = "ap_" + tabId;
  const st = (await chrome.storage.session.get(key))[key];
  if (!st || !st.on) return;
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ["fill.js", "autopilot.js"] });
    await chrome.scripting.executeScript({ target: { tabId }, func: (plan) => globalThis.CPAutopilot && globalThis.CPAutopilot.start({ plan, resume: true }), args: [st.plan || null] });
  } catch (_) { /* no host permission for this page (e.g. navigated off-site): stay idle */ }
});
