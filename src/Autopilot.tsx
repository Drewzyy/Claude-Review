import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { bridgeInfo, bridgeTake, bridgeSetPlan, bridgeClearPlan } from "./core/bridge";
import type { ReviewState } from "./Review";
import { pretty } from "./core/study";

export interface InboxMsg { kind: string; [k: string]: any }
export interface FillReport { filled?: string[]; mismatched?: string[]; missing?: string[]; blank?: string[]; url?: string }

/** Polls the local bridge and routes what the Chrome extension sends. Mounted once in App so messages are never lost. */
export function useBridgeInbox(handle: (m: InboxMsg) => void) {
  const ref = useRef(handle); ref.current = handle; // keep latest handler without resubscribing the interval
  useEffect(() => {
    let on = true;
    const tick = async () => {
      let msgs: any[] = []; try { msgs = await bridgeTake(); } catch { return; } // bridge not running
      for (const m of msgs) { if (!m || typeof m !== "object") continue; try { ref.current(m.kind === "result" ? { ...(m.data ?? {}), kind: "result" } : m); } catch { /* one bad message must not drop the rest */ } }
    };
    const id = setInterval(() => on && tick(), 1500);
    return () => { on = false; clearInterval(id); };
  }, []);
}

export function Pairing() {
  const [info, setInfo] = useState<{ port: number; token: string; running: boolean } | null>(null), [msg, setMsg] = useState("");
  const [dir, setDir] = useState("");
  const [acc, setAcc] = useState<boolean | null>(null);
  useEffect(() => { bridgeInfo().then(setInfo).catch(() => setInfo(null)); }, []);
  useEffect(() => { if ("__TAURI_INTERNALS__" in window) { invoke<string>("ext_dir").then(setDir).catch(() => {}); invoke<[boolean, boolean, boolean]>("auto_status").then((s) => setAcc(s[2])).catch(() => {}); } }, []);
  return <>
    {acc !== null && <div className="card"><h3>Accessibility permission</h3>
      {acc ? <div className="ok small">Accessibility is on. Auto-find can click the tabs you teach it in Epic.</div>
        : <><div className="warn small">Accessibility is off. Auto-find cannot click until you turn it on.</div>
          <div className="row" style={{ marginTop: 6 }}><button className="primary" onClick={async () => { const t = await invoke<boolean>("request_accessibility").catch(() => false); setAcc(t); if (!t) setMsg("macOS was asked. If no dialog appeared, open System Settings > Privacy & Security > Accessibility, click +, add /Applications/ChartPilot.app, turn it on, then restart ChartPilot."); }}>Turn on Accessibility</button>
            <span className="muted small">This makes ChartPilot appear in the Accessibility list. If it still does not show, add it with the + button there, then restart ChartPilot.</span></div></>}
    </div>}
    <div className="card"><h3>Chrome extension connection</h3>
    {!info?.running ? <div className="muted small">The connection only runs in the installed Mac app.</div> : <>
      <div className="small">Pairing code: <span className="mono">{info.token}</span></div>
      <div className="row"><button className="primary" onClick={async () => { try { await navigator.clipboard.writeText(info.token); setMsg("Copied. In Chrome, click the ChartPilot extension, paste it in Pairing code, click Save."); } catch { setMsg("Select the code above and press Cmd+C."); } }}>Copy pairing code</button>
        <span className="muted small">The code changes each time ChartPilot opens, so pair again after a restart.</span></div>
      {msg && <div className="ok small">{msg}</div>}</>}
    {dir && <div className="small" style={{ marginTop: 8 }}>Extension folder: <span className="mono">{dir}</span>
      <div className="muted">Load the extension in Chrome from this folder once (chrome://extensions, Developer mode, Load unpacked). After that, app updates refresh it for you.</div>
      <div className="row"><button onClick={() => revealItemInDir(dir).catch(() => setMsg("Could not open the folder. Open it from the path above."))}>Open folder</button>
        <button onClick={async () => { try { await navigator.clipboard.writeText(dir); setMsg("Folder path copied. In Chrome: chrome://extensions, Developer mode, Load unpacked, paste it."); } catch { setMsg("Select the path above and press Cmd+C."); } }}>Copy path</button></div></div>}
    </div>
  </>;
}

/** Values the review has filled (POPULATED) become the plan the extension types into REDCap. */
export const planFrom = (study: string, r: ReviewState) => ({
  study, record: r.id, form: r.form,
  values: Object.fromEntries(Object.entries(r.entries).filter(([, e]) => e.state === "POPULATED" && e.value !== "").map(([k, e]) => [k, e.value])),
});

export function AutopilotPanel({ study, r, report }: { study: string; r: ReviewState | null; report: FillReport | null }) {
  const [msg, setMsg] = useState("");
  const plan = r ? planFrom(study, r) : null, n = plan ? Object.keys(plan.values).length : 0;
  return <div className="card"><h3>REDCap autopilot</h3>
    <ol className="small">
      <li>Open the patient in Epic (Citrix). Use Read Epic or Auto-find in the review below and accept the values.</li>
      <li>Click <b>Send to REDCap</b>.</li>
      <li>In Chrome open the same record in REDCap, click the ChartPilot extension, then <b>Autopilot on this tab</b>. The page turns orange while it fills. Move the mouse or press any key to take over.</li>
      <li>Questions that appear after an answer are filled as they show up. It never clicks Save: check the page and save it yourself.</li>
    </ol>
    <div className="row">
      <button className="primary" disabled={!n} onClick={async () => { try { await bridgeSetPlan({ plan }); setMsg(`Sent ${n} values for record ${plan!.record}.`); } catch (e) { setMsg(`Not sent: ${(e as Error).message}`); } }}>Send to REDCap ({n} values)</button>
      <button onClick={async () => { await bridgeClearPlan().catch(() => {}); setMsg("Cleared."); }}>Clear</button>
      {!r && <span className="muted small">Open a review first.</span>}
    </div>
    {msg && <div className="small">{msg}</div>}
    {report && <div className="small"><b>Last fill</b>: {report.filled?.length ?? 0} filled
      {!!report.mismatched?.length && <span className="err">, check: {report.mismatched.map(pretty).join(", ")}</span>}
      {!!report.missing?.length && <span className="muted">, not on that page: {report.missing.map(pretty).join(", ")}</span>}
      {!!report.blank?.length && <span className="muted">, left blank for you: {report.blank.join(", ")}</span>}</div>}
  </div>;
}
