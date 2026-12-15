import { useEffect, useRef, useState } from "react";
import { Obs, excludeRects, parseObs, Rect, toNorm } from "./core/extract";
import { findLabel, stepFromCursor, Route, runRoute, RunResult } from "./core/navigate";

const core = () => import("@tauri-apps/api/core");
const ev = () => import("@tauri-apps/api/event");
export const isTauri = () => "__TAURI_INTERNALS__" in window;
export const invoke = async <T,>(cmd: string, args: object = {}) => (await core()).invoke<T>(cmd, args as Record<string, unknown>);

/** Normalized rects of ChartPilot's own windows on the main display, so we never read or click ourselves. */
export async function ownRects(): Promise<Rect[]> {
  const { getAllWebviewWindows } = await import("@tauri-apps/api/webviewWindow");
  const { primaryMonitor } = await import("@tauri-apps/api/window");
  const m = await primaryMonitor(); if (!m) return [];
  const mon = { x: m.position.x, y: m.position.y, w: m.size.width, h: m.size.height };
  const out: Rect[] = [];
  for (const w of await getAllWebviewWindows()) {
    if (w.label === "overlay" || !(await w.isVisible()) || (await w.isMinimized())) continue;
    const p = await w.outerPosition(), s = await w.outerSize();
    out.push(toNorm({ x: p.x, y: p.y, w: s.width, h: s.height }, mon));
  }
  return out;
}
export async function cursorPos(): Promise<{ x: number; y: number }> {
  const [x, y] = await invoke<[number, number]>("cursor_pos");
  return { x, y };
}
export async function readScreen(onlyIfChanged = false): Promise<Obs[] | "UNCHANGED"> {
  const out = await invoke<string>("capture_text", { mode: "screen", onlyIfChanged });
  if (out === "UNCHANGED") return out;
  return excludeRects(parseObs(out), await ownRects());
}

/** Run a taught route with overlay + takeover. vars fill {{mrn}} / {{encounter_date}} templates. Resolves with what was read. */
export async function runWithOverlay(r: Route, status: (s: string) => void, vars: Record<string, string> = {}): Promise<RunResult> {
  const { listen, emit } = await ev();
  let stopped = false;
  const un = await listen<string>("cp-stop", () => { stopped = true; });
  try {
    await invoke("auto_set", { run: true });
    await invoke("overlay", { show: true });
    const say = (s: string) => { status(s); emit("cp-status", s); };
    return await runRoute(r, {
      read: async () => { const o = await readScreen(); return o === "UNCHANGED" ? [] : o; },
      click: (x, y) => invoke("auto_click", { x, y }),
      scroll: (lines) => invoke("auto_scroll", { lines }),
      type: (text, enter) => invoke("auto_type", { text, enter }),
      sleep: (ms) => new Promise((res) => setTimeout(res, ms)),
      stopped: () => stopped,
      status: say,
    }, 1500, vars);
  } catch (e) { return { ok: false, log: [String(e)], pages: [], error: String(e) }; }
  finally { un(); await invoke("auto_set", { run: false }).catch(() => {}); await invoke("overlay", { show: false }).catch(() => {}); }
}

export function Overlay() {
  useEffect(() => { document.documentElement.classList.add("clear"); }, []);
  return <div className="vignette" />; // no text: overlay must never be read as chart text
}

export function Control() {
  const [s, setS] = useState("Starting"), [halted, setHalted] = useState("");
  useEffect(() => {
    let a: () => void = () => {}, b: () => void = () => {};
    ev().then(async ({ listen }) => {
      a = await listen<string>("cp-status", (e) => setS(e.payload));
      b = await listen<string>("cp-stop", (e) => setHalted(e.payload));
    });
    return () => { a(); b(); };
  }, []);
  const stop = async (why: string) => { await invoke("auto_set", { run: false }); setHalted(why); };
  return <div className="control">
    <div className="small"><span className="dot" style={{ background: "var(--o)" }} />{halted ? "Stopped. You have control." : "ChartPilot is working"}</div>
    <div className="muted small" style={{ minHeight: 30 }}>{halted ? "Resume from the ChartPilot window." : s}</div>
    <div className="row" style={{ margin: 0 }}>
      <button className="takeover" onClick={() => stop("takeover")}>TAKEOVER</button>
      <button className="stop" onClick={() => stop("stop")}>STOP</button>
    </div>
    <div className="muted" style={{ fontSize: 10 }}>Cmd+Shift+. or move the mouse also stops it</div>
  </div>;
}

/** Teach and manage routes (Training Center). */
export function Routes({ routes, setRoutes }: { routes: Route[]; setRoutes: (r: Route[]) => void }) {
  const [name, setName] = useState(""), [label, setLabel] = useState(""), [expectT, setExpect] = useState(""), [msg, setMsg] = useState(""), [cur, setCur] = useState(-1), [searchText, setSearchText] = useState("");
  const [status, setStatus] = useState<[boolean, boolean, boolean] | null>(null);
  const [capturing, setCapturing] = useState(false);
  useEffect(() => { if (isTauri()) invoke<[boolean, boolean, boolean]>("auto_status").then(setStatus).catch(() => {}); }, []);
  const r = routes[cur];
  const upd = (p: Partial<Route>) => setRoutes(routes.map((x, i) => (i === cur ? { ...x, ...p, approved: p.approved ?? false } : x)));
  // Practice capture: point at a tab in Epic and press Cmd+Shift+K. We read the screen + cursor and record that label.
  const routesRef = useRef(routes), curRef = useRef(cur);
  routesRef.current = routes; curRef.current = cur;
  const captureStep = async () => {
    try {
      const i = curRef.current; if (i < 0) { setMsg("Pick or add a route first, then capture."); return; }
      const o = await readScreen(); if (o === "UNCHANGED") return;
      const { x, y } = await cursorPos();
      const step = stepFromCursor(o, x, y);
      if ("error" in step) { setMsg(step.error); return; }
      const rr = routesRef.current;
      setRoutes(rr.map((z, j) => (j === i ? { ...z, steps: [...z.steps, step], approved: false } : z)));
      setMsg(`Recorded "${step.label}". Click it yourself in Epic, point at the next one, then capture again.`);
    } catch (e) { setMsg(String(e)); }
  };
  const [countdown, setCountdown] = useState(0);
  const captureIn3 = () => {
    if (!isTauri()) return setMsg("Works in the installed Mac app.");
    if (cur < 0) return setMsg("Pick or add a route first.");
    let n = 3; setCountdown(n);
    const t = setInterval(() => { n -= 1; setCountdown(n); if (n <= 0) { clearInterval(t); setCountdown(0); captureStep(); } }, 1000);
  };
  useEffect(() => {
    if (!capturing || !isTauri()) return;
    let un = () => {};
    ev().then(async ({ listen }) => { un = await listen("cp-capture", () => { captureStep(); }); });
    return () => un();
  }, [capturing]);
  const addStep = async (openPatient = false) => {
    if (!isTauri()) return setMsg("Works in the installed Mac app.");
    try {
      const o = await readScreen(); if (o === "UNCHANGED") return;
      const at = findLabel(o, label);
      if ("error" in at) return setMsg(at.error);
      if (openPatient) {
        // Points at the patient-search box; at run time it types the MRN and waits for that patient to come up.
        upd({ steps: [...r.steps, { label, x: at.x, y: at.y, expect: expectT || undefined, kind: "search", text: "{{mrn}}", rebanner: true }] });
        setMsg(`Found "${label}". At run time ChartPilot types the patient's MRN here. Add the next step.`); setLabel(""); setExpect(""); setSearchText(""); return;
      }
      const kind = searchText.trim() ? "search" as const : "click" as const;
      upd({ steps: [...r.steps, { label, x: at.x, y: at.y, expect: expectT || undefined, kind, text: searchText.trim() || undefined }] });
      setMsg(`Found "${label}". Now ${kind === "search" ? "search it yourself in Epic" : "click it yourself in Epic"}, then add the next step.`); setLabel(""); setExpect(""); setSearchText("");
    } catch (e) { setMsg(String(e)); }
  };
  return <div className="card">
    <h2>Navigation routes</h2>
    <p className="muted small">Teach ChartPilot how to reach a place in Epic by naming the tabs or links to click, in order. It only clicks routes you approve, checks each step, stops if the patient banner changes, and refuses to type or click words like Sign, Order, Accept or Close. A search step types into a box you point to and presses Enter; it will not type action words.
      To work one patient at a time: add an open-patient step (point at the patient-search box; it types that patient's MRN and waits for the chart to come up), then an encounter-by-date step (it opens the encounter matching the date you enter), then the steps to read labs, notes and imaging. You log in to Epic yourself; ChartPilot never types your password and never stores the MRN or date.
      Run Citrix in a window (not full screen) on your main display, with ChartPilot beside it or on another display.</p>
    {status && <p className="small">{status[2] ? <span className="ok">Accessibility on.</span> : <span className="warn">Accessibility is off. Click the button below to ask macOS, then turn on ChartPilot in the pane that opens and restart.</span>}{" "}
      {status[1] ? <span className="ok">STOP hotkey Cmd+Shift+. ready.</span> : <span className="warn">STOP hotkey could not be registered. Use the STOP button or move the mouse.</span>}</p>}
    {status && !status[2] && <div className="row" style={{ margin: "0 0 8px" }}>
      <button className="pill" onClick={async () => { const t = await invoke<boolean>("request_accessibility").catch(() => false); setStatus((s) => s ? [s[0], s[1], t] : s); if (!t) setMsg("macOS was asked. If no dialog appeared, open System Settings > Privacy & Security > Accessibility, click +, add /Applications/ChartPilot.app, turn it on, then restart ChartPilot."); }}>Turn on Accessibility</button>
      <span className="muted small">This makes ChartPilot appear in the Accessibility list. If it still does not show, add it with the + button there.</span>
    </div>}
    <div className="row">
      <select value={cur} onChange={(e) => setCur(+e.target.value)}><option value={-1}>Pick a route</option>{routes.map((x, i) => <option key={i} value={i}>{x.name}{x.approved ? "" : " (not approved)"}</option>)}</select>
      <input placeholder="new route name, e.g. Labs" value={name} onChange={(e) => setName(e.target.value)} />
      <button className="pill" onClick={() => { if (name.trim()) { setRoutes([...routes, { name: name.trim(), steps: [], approved: false, scrollPages: 3 }]); setCur(routes.length); setName(""); } }}>Add route</button>
    </div>
    {r && <>
      <div className="row" style={{ margin: "0 0 6px" }}>
        {!capturing ? <button className="pill" disabled={!status?.[2]} title={status?.[2] ? "" : "Turn on Accessibility first"} onClick={() => { setCapturing(true); setMsg("Capture on. Point at a tab or link in Epic and press Cmd+Shift+K to record it. If the key does nothing (Citrix may catch it), use Capture in 3s. Click Done when finished."); }}>Practice capture</button>
          : <button className="stop" onClick={() => { setCapturing(false); setMsg("Capture off."); }}>Done capturing</button>}
        <button className="pill" disabled={!status?.[2] || countdown > 0 || cur < 0} onClick={captureIn3}>{countdown > 0 ? `Capturing in ${countdown}` : "Capture in 3s"}</button>
        <span className="muted small">{capturing ? "Point at each tab in Epic, press Cmd+Shift+K (or use Capture in 3s). Then mark one step as open-patient and add the encounter step if you want." : "Record steps by pointing instead of typing labels. Capture in 3s works even if Citrix catches the hotkey."}</span>
      </div>
      <ol className="small">{r.steps.map((s, i) => <li key={i}>{s.rebanner ? <>Open the patient (type the MRN into <b>{s.label}</b>)</> : s.kind === "row" ? <>Open the encounter matching the date</> : s.kind === "search" ? <>Search <b>{s.label}</b> for <b>{s.text}</b></> : s.kind === "scroll" ? <>Scroll</> : <>Click <b>{s.label}</b></>}{s.expect && <> then expect <b>{s.expect}</b></>} <button className="pill" onClick={() => upd({ steps: r.steps.filter((_, j) => j !== i) })}>remove</button></li>)}</ol>
      <div className="row">
        <input placeholder="text of the tab or link, exactly as on screen" value={label} onChange={(e) => setLabel(e.target.value)} />
        <input placeholder="text that appears after (optional)" value={expectT} onChange={(e) => setExpect(e.target.value)} />
        <input placeholder="type to search in that box (optional)" value={searchText} onChange={(e) => setSearchText(e.target.value)} />
        <button className="pill" disabled={!label} onClick={() => addStep(false)}>Find on screen and add</button>
        <button className="pill" disabled={!label} title="Point at the patient-search box; it will type the MRN at run time" onClick={() => addStep(true)}>Add as open-patient (MRN)</button>
        <button className="pill" disabled={!r} onClick={() => upd({ steps: [...r.steps, { label: "scroll", x: 0, y: 0, kind: "scroll", lines: -8 }] })}>Add scroll step</button>
        <button className="pill" disabled={!r} title="Clicks the encounter row that matches the date you enter per patient" onClick={() => upd({ steps: [...r.steps, { label: "encounter by date", x: 0, y: 0, kind: "row", text: "{{encounter_date}}" }] })}>Add encounter-by-date step</button>
      </div>
      <div className="row">
        <span className="small">Read</span><input style={{ width: 50 }} value={r.scrollPages} onChange={(e) => upd({ scrollPages: Math.max(0, Math.min(10, +e.target.value || 0)) })} /><span className="small">extra pages by scrolling</span>
        <label className="small"><input type="checkbox" checked={r.approved} disabled={!r.steps.length} onChange={() => upd({ approved: !r.approved })} /> Approved to run</label>
        <button className="pill" onClick={() => { setRoutes(routes.filter((_, i) => i !== cur)); setCur(-1); }}>Delete route</button>
      </div>
    </>}
    {msg && <p className="small">{msg}</p>}
  </div>;
}
