// Client for the ChartPilot local bridge. Used by the popup and the service worker. Assigns globalThis.CPBridge.
(function (g) {
  "use strict";
  const PORTS = [47823, 47824, 47825, 47826, 47827, 47828, 47829, 47830];
  // Strictly newer by numeric major.minor.patch.
  function semverNewer(a, b) {
    const n = (v) => String(v || "").split(".").map((x) => parseInt(x, 10) || 0);
    const x = n(a), y = n(b);
    for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); }
    return false;
  }
  // App is newer than this extension: the app probably refreshed the folder on disk, so reload once per target version.
  async function maybeReload(pj) {
    try {
      if (!pj || !pj.version || !semverNewer(pj.version, chrome.runtime.getManifest().version)) return;
      const { cpReloadedFor } = await chrome.storage.local.get("cpReloadedFor");
      if (cpReloadedFor === pj.version) return;
      await chrome.storage.local.set({ cpReloadedFor: pj.version });
      chrome.runtime.reload();
    } catch (_) {}
  }
  async function req(path, { method = "GET", body } = {}) {
    const { cpToken, cpPort } = await chrome.storage.local.get(["cpToken", "cpPort"]);
    if (!cpToken) return { ok: false, error: "no-token" };
    const ports = cpPort ? [cpPort, ...PORTS.filter((p) => p !== cpPort)] : PORTS;
    for (const p of ports) {
      try {
        // Confirm this is ChartPilot before sending the token or any body to it.
        const pr = await fetch(`http://127.0.0.1:${p}/ping`, { signal: AbortSignal.timeout(1500) });
        if (!pr.ok) continue;
        let pj = null; try { pj = await pr.json(); } catch (_) {}
        if (!pj || pj.app !== "ChartPilot") continue;
        await maybeReload(pj);
        const res = await fetch(`http://127.0.0.1:${p}${path}`, {
          method,
          headers: Object.assign({ "X-CP-Token": cpToken }, body !== undefined ? { "Content-Type": "application/json" } : {}),
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(1500),
        });
        if (res.status === 401 || res.status === 403) return { ok: false, error: "bad-token", port: p };
        if (!res.ok) return { ok: false, error: "http-" + res.status, port: p };
        if (p !== cpPort) await chrome.storage.local.set({ cpPort: p });
        let data = null; try { data = await res.json(); } catch (_) {}
        return { ok: true, port: p, data, appVersion: pj.version };
      } catch (_) { /* try next port */ }
    }
    return { ok: false, error: "unreachable" };
  }
  g.CPBridge = { req, semverNewer, ping: () => req("/ping"), getPlan: () => req("/plan"), post: (path, body) => req(path, { method: "POST", body }) };
})(globalThis);
