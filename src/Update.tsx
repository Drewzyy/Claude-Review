// Circular update button. Network is used only here, only when clicked, and only to fetch signed releases.
import { useState } from "react";
const PAGE = "https://github.com/Drewzyy/Claude-Review/releases/latest";

export default function UpdateButton() {
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState("");
  const click = async () => {
    if (busy) return;
    if (!("__TAURI_INTERNALS__" in window)) { setMsg("Updates work in the installed app."); return; }
    setBusy(true); setMsg("Checking...");
    try {
      const { check } = await import("@tauri-apps/plugin-updater");
      const u = await check();
      if (!u) { setMsg(`You are on the latest version (${__APP_VERSION__}).`); return; }
      const { ask } = await import("@tauri-apps/plugin-dialog");
      const ok = await ask(`Version ${u.version} is available.\n\n${u.body ?? ""}\n\nDownload, install and restart now? Your saved work is kept. After updating, macOS may need Screen Recording and Accessibility turned on again for ChartPilot.`, { title: "Update ChartPilot", kind: "info" });
      if (!ok) { setMsg(""); return; }
      setMsg("Downloading and installing...");
      await u.downloadAndInstall(); // signature is verified before install
      const { relaunch } = await import("@tauri-apps/plugin-process");
      await relaunch();
    } catch (e) {
      const { ask } = await import("@tauri-apps/plugin-dialog");
      if (await ask(`Automatic update failed (${(e as Error)?.message ?? e}).\n\nOpen the download page instead?`, { title: "Update failed", kind: "warning" })) {
        const { openUrl } = await import("@tauri-apps/plugin-opener"); await openUrl(PAGE);
      }
      setMsg("");
    } finally { setBusy(false); }
  };
  return <span className="updwrap"><button className={`upd ${busy ? "spin" : ""}`} title="Check for updates" onClick={click}>&#x21bb;</button>
    {msg && <span className="muted small upmsg" onClick={() => setMsg("")}>{msg}</span>}</span>;
}
