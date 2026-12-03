import { useMemo, useState } from "react";
import { parseDictionary, Dictionary, RedcapField } from "./core/redcap";
import { visibility } from "./core/branching";
import Review from "./Review";

const NAV = ["Dashboard", "Setup", "REDCap Configuration", "Start Review", "Training Center", "Patient Registry",
  "Learning Center", "Obsidian Integration", "Activity History", "Settings"] as const;
type Page = (typeof NAV)[number];

export default function App() {
  const [page, setPage] = useState<Page>(localStorage.getItem("cp.setupDone") ? "Dashboard" : "Setup");
  const [dict, setDict] = useState<Dictionary | null>(null);
  return (
    <div className="app">
      <aside>
        <div className="brand">ChartPilot <span className="ver">0.3</span></div>
        {NAV.map((n) => <button key={n} className={n === page ? "nav on" : "nav"} onClick={() => setPage(n)}>{n}</button>)}
        <div className="local"><span className="dot" /> Local only. No network.</div>
      </aside>
      <main>
        {page === "Dashboard" && <Dashboard dict={dict} go={setPage} />}
        {page === "Setup" && <Setup done={() => { localStorage.setItem("cp.setupDone", "1"); setPage("Dashboard"); }} />}
        {page === "REDCap Configuration" && <RedcapConfig dict={dict} setDict={setDict} />}
        {page === "Start Review" && <Review dict={dict} />}
        {!["Dashboard", "Setup", "REDCap Configuration", "Start Review"].includes(page) && <NotBuilt name={page} />}
      </main>
    </div>
  );
}

function Dashboard({ dict, go }: { dict: Dictionary | null; go: (p: Page) => void }) {
  const stat = (k: string, v: string | number) => <div className="stat"><div className="k">{k}</div><div className="v">{v}</div></div>;
  return (<>
    <h1>Dashboard</h1>
    <div className="stats">
      {stat("REDCap config", dict ? `${dict.fields.length} fields` : "None loaded")}
      {stat("Forms", dict ? dict.forms.length : 0)}
      {stat("Registry", "Not connected")}
      {stat("Automation", "Off")}
    </div>
    <div className="card">
      <h2>Next step</h2>
      {dict ? <p>Dictionary loaded. <button className="primary" onClick={() => go("Start Review")}>Start review</button></p>
        : <p>Load your REDCap data dictionary to start. <button className="primary" onClick={() => go("REDCap Configuration")}>Load dictionary</button></p>}
    </div>
  </>);
}

const STEPS = [
  ["Move the app", "Drag ChartPilot into Applications and open it from there. If macOS blocks it, open System Settings > Privacy & Security, scroll down, and click Open Anyway."],
  ["Screen Recording", "System Settings > Privacy & Security > Screen & System Audio Recording. Turn on ChartPilot. Needed later to read the Citrix window, which only exists as pixels on your Mac."],
  ["Accessibility", "System Settings > Privacy & Security > Accessibility. Turn on ChartPilot. Needed later to click and type into REDCap. Turn it off any time to block all automated input."],
  ["Check your institution's rules", "Confirm screen capture and input automation are allowed on this computer and in your Citrix session. ChartPilot will not try to get around blocks."],
  ["Export your REDCap data dictionary", "In REDCap: Project Setup > Data Dictionary > Download the current Data Dictionary (CSV). It contains field definitions only, no patient data."],
  ["Load it", "Open REDCap Configuration here and choose that CSV."],
  ["Install the Chrome extension", "From the download page get ChartPilot-Chrome-Extension.zip and unzip it. In Chrome go to chrome://extensions, turn on Developer mode (top right), click Load unpacked, and pick the unzipped folder. Pin it from the puzzle icon."],
] as const;

function Setup({ done }: { done: () => void }) {
  const [ok, setOk] = useState<boolean[]>(STEPS.map(() => false));
  return (<>
    <h1>Setup</h1>
    <p className="muted">One time. Everything stays on this Mac.</p>
    {STEPS.map(([t, d], i) => (
      <label key={t} className="step">
        <input type="checkbox" checked={ok[i]} onChange={() => setOk(ok.map((x, j) => (j === i ? !x : x)))} />
        <div><b>{i + 1}. {t}</b><div className="muted">{d}</div></div>
      </label>))}
    <button className="primary" disabled={!ok.every(Boolean)} onClick={done}>Finish setup</button>
  </>);
}

function RedcapConfig({ dict, setDict }: { dict: Dictionary | null; setDict: (d: Dictionary) => void }) {
  const [err, setErr] = useState("");
  const [vals, setVals] = useState<Record<string, string>>({});
  const [form, setForm] = useState("");
  const load = async (f?: File) => {
    if (!f) return;
    try { const d = parseDictionary(await f.text()); setDict(d); setErr(""); setVals({}); setForm(d.forms[0] ?? ""); }
    catch (e) { setErr(String((e as Error).message)); }
  };
  const fields = useMemo(() => (dict?.fields ?? []).filter((f) => !form || f.form === form), [dict, form]);
  return (<>
    <h1>REDCap Configuration</h1>
    <div className="card">
      <input type="file" accept=".csv" onChange={(e) => load(e.target.files?.[0])} />
      {err && <p className="err">{err}</p>}
      {dict && <p className="muted">{dict.fields.length} fields across {dict.forms.length} forms. {dict.warnings.length} warnings.</p>}
      {dict?.warnings.map((w) => <div key={w} className="warn">{w}</div>)}
    </div>
    {dict && <>
      <div className="row">
        <select value={form} onChange={(e) => setForm(e.target.value)}>{dict.forms.map((f) => <option key={f}>{f}</option>)}</select>
        <span className="muted">Set test values to preview which conditional fields appear.</span>
      </div>
      <table>
        <thead><tr><th>Variable</th><th>Label</th><th>Type</th><th>Shows when</th><th>Test value</th></tr></thead>
        <tbody>{fields.map((f) => {
          const vis = visibility(f.branching, vals);
          return <tr key={f.variable} className={vis}>
            <td className="mono">{f.variable}{f.required && <span className="req"> *</span>}</td>
            <td>{f.label}</td><td>{f.type}</td>
            <td className="mono small">{f.branching || "always"}{vis === "unknown" && <span className="warn"> logic not supported yet</span>}</td>
            <td><TestInput f={f} vals={vals} set={setVals} /></td>
          </tr>;
        })}</tbody>
      </table>
    </>}
  </>);
}

function TestInput({ f, vals, set }: { f: RedcapField; vals: Record<string, string>; set: (v: Record<string, string>) => void }) {
  if (f.type === "checkbox") return <>{f.choices.map((c) => {
    const k = `${f.variable}___${c.code}`;
    return <label key={k} className="chk"><input type="checkbox" checked={vals[k] === "1"} onChange={(e) => set({ ...vals, [k]: e.target.checked ? "1" : "0" })} />{c.label}</label>;
  })}</>;
  if (f.choices.length) return <select value={vals[f.variable] ?? ""} onChange={(e) => set({ ...vals, [f.variable]: e.target.value })}>
    <option value="" />{f.choices.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}</select>;
  if (f.type === "descriptive" || f.type === "calc") return null;
  return <input value={vals[f.variable] ?? ""} onChange={(e) => set({ ...vals, [f.variable]: e.target.value })} />;
}

function NotBuilt({ name }: { name: string }) {
  return <><h1>{name}</h1><div className="card"><p>Not built yet. See DEVELOPMENT_STATUS.md for the milestone plan.</p></div></>;
}
