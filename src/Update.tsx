// Circular update button. Network is used only here, only when clicked, and only to fetch signed releases.
import { useState } from "react";
const PAGE = "https://github.com/Drewzyy/Claude-Review/releases/latest";

export default function UpdateButton() {
  const [busy, setBusy] = useState(false);
  const click = async () => {
    if (busy) return;
    if (!("__TAURI_INTERNALS__" in window)) return alert("Updates work in the installed app.");
    setBusy(true);
    try {
      const { check } = await import("@tauri-apps/plugin-updater");
      const u = await check();
      if (!u) { alert(`You are on the latest version (${__APP_VERSION__}).`); return; }
      if (!confirm(`Version ${u.version} is available.\n\n${u.body ?? ""}\n\nDownload, install and restart now? Your saved reviews are kept.\n\nAfter updating, macOS may need Screen Recording and Accessibility turned on again for ChartPilot (remove it from each list and add it back).`)) return;
      await u.downloadAndInstall(); // signature is verified before install
      const { relaunch } = await import("@tauri-apps/plugin-process");
      await relaunch();
    } catch (e) {
      if (confirm(`Automatic update failed (${(e as Error)?.message ?? e}).\n\nOpen the download page instead?`)) {
        const { openUrl } = await import("@tauri-apps/plugin-opener"); await openUrl(PAGE);
      }
    } finally { setBusy(false); }
  };
  return <button className={`upd ${busy ? "spin" : ""}`} title="Check for updates" onClick={click}>&#x21bb;</button>;
}
