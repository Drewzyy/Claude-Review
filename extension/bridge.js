// Client for the ChartPilot local bridge. Used by the popup and the service worker. Assigns globalThis.CPBridge.
(function (g) {
  "use strict";
  const PORTS = [47823, 47824, 47825, 47826, 47827, 47828, 47829, 47830];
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
        return { ok: true, port: p, data };
      } catch (_) { /* try next port */ }
    }
    return { ok: false, error: "unreachable" };
  }
  g.CPBridge = { req, ping: () => req("/ping"), getPlan: () => req("/plan"), post: (path, body) => req(path, { method: "POST", body }) };
})(globalThis);
