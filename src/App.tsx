import { useEffect, useMemo, useRef, useState } from "react";
import { parseDictionary, Dictionary, RedcapField } from "./core/redcap";
import { visibility } from "./core/branching";
import Review, { ReviewState, newReview, exampleStudy } from "./Review";
import { Study } from "./core/study";
import { deriveKey, newSalt, seal, open, saltOf, Sealed } from "./core/vault";

interface Vault { dict: Dictionary | null; study: Study; reviews: Record<string, ReviewState>; current: string; lockMin: number }
const VKEY = "cp.vault";
const emptyVault = (): Vault => ({ dict: null, study: exampleStudy, reviews: {}, current: "", lockMin: 15 });

const NAV = ["Dashboard", "Setup", "REDCap Configuration", "Start Review", "Training Center", "Patient Registry",
  "Learning Center", "Obsidian Integration", "Activity History", "Settings"] as const;
type Page = (typeof NAV)[number];

export default function App() {
  const [page, setPage] = useState<Page>(localStorage.getItem("cp.setupDone") ? "Dashboard" : "Setup");
  const [keyS, setKeyS] = useState<{ key: CryptoKey; salt: Uint8Array } | null>(null);
  const [v, setV] = useState<Vault>(emptyVault);
  // autosave, encrypted
  useEffect(() => {
    if (!keyS) return;
    const t = setTimeout(async () => localStorage.setItem(VKEY, JSON.stringify(await seal(keyS.key, keyS.salt, v))), 400);
    return () => clearTimeout(t);
  }, [v, keyS]);
  // inactivity lock: drop key and decrypted data from memory
  const last = useRef(Date.now());
  useEffect(() => {
    const bump = () => (last.current = Date.now());
    ["mousemove", "keydown", "mousedown"].forEach((ev) => window.addEventListener(ev, bump));
    const t = setInterval(() => { if (keyS && Date.now() - last.current > v.lockMin * 60000) { setKeyS(null); setV(emptyVault()); } }, 15000);
    return () => { clearInterval(t); ["mousemove", "keydown", "mousedown"].forEach((ev) => window.removeEventListener(ev, bump)); };
  }, [keyS, v.lockMin]);
  if (!keyS) return <Lock onUnlock={(k, data) => { setKeyS(k); setV(data); last.current = Date.now(); }} />;
  const dict = v.dict, setDict = (d: Dictionary) => setV((x) => ({ ...x, dict: d }));
  const r = v.reviews[v.current];
  const setR = (f: (r: ReviewState) => ReviewState) => setV((x) => ({ ...x, reviews: { ...x.reviews, [x.current]: { ...f(x.reviews[x.current]), updated: new Date().toISOString() } } }));
  const lock = () => { setKeyS(null); setV(emptyVault()); };
  return (
    <div className="app">
      <aside>
        <div className="brand">ChartPilot <span className="ver">0.4</span></div>
        {NAV.map((n) => <button key={n} className={n === page ? "nav on" : "nav"} onClick={() => setPage(n)}>{n}</button>)}
        <div className="local"><span className="dot" /> Local only. No network. Encrypted.<br /><button className="pill" onClick={lock}>Lock now</button></div>
      </aside>
      <main>
        {page === "Dashboard" && <Dashboard dict={dict} go={setPage} />}
        {page === "Setup" && <Setup done={() => { localStorage.setItem("cp.setupDone", "1"); setPage("Dashboard"); }} />}
        {page === "REDCap Configuration" && <RedcapConfig dict={dict} setDict={setDict} />}
        {page === "Start Review" && (r ? <><button className="pill" onClick={() => setV((x) => ({ ...x, current: "" }))}>All reviews</button>
          <Review dict={dict} study={v.study} setStudy={(study) => setV((x) => ({ ...x, study }))} r={r} setR={setR} /></>
          : <Reviews v={v} setV={setV} />)}
        {page === "Settings" && <Settings v={v} setV={setV} />}
        {!["Dashboard", "Setup", "REDCap Configuration", "Start Review", "Settings"].includes(page) && <NotBuilt name={page} />}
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

function Lock({ onUnlock }: { onUnlock: (k: { key: CryptoKey; salt: Uint8Array }, v: Vault) => void }) {
  const stored = localStorage.getItem(VKEY);
  const [p, setP] = useState(""), [p2, setP2] = useState(""), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true); setErr("");
    try {
      if (stored) {
        const s: Sealed = JSON.parse(stored), salt = saltOf(s), key = await deriveKey(p, salt);
        onUnlock({ key, salt }, { ...emptyVault(), ...(await open<Vault>(key, s)) });
      } else {
        if (p.length < 8) throw new Error("Use at least 8 characters");
        if (p !== p2) throw new Error("Passphrases do not match");
        const salt = newSalt(); onUnlock({ key: await deriveKey(p, salt), salt }, emptyVault());
      }
    } catch (e) { setErr(stored && !(e as Error).message.includes("characters") ? "Wrong passphrase" : (e as Error).message); }
    setBusy(false);
  };
  return <div className="lock"><div className="card" style={{ width: 360 }}>
    <h2>ChartPilot {stored ? "is locked" : ": create a passphrase"}</h2>
    <p className="muted small">{stored ? "Enter your passphrase." : "Your reviews are encrypted with this passphrase. There is no recovery if you forget it."}</p>
    <input type="password" autoFocus placeholder="passphrase" value={p} onChange={(e) => setP(e.target.value)} onKeyDown={(e) => e.key === "Enter" && go()} />
    {!stored && <input type="password" placeholder="repeat passphrase" value={p2} onChange={(e) => setP2(e.target.value)} onKeyDown={(e) => e.key === "Enter" && go()} />}
    {err && <div className="err small">{err}</div>}
    <div><button className="primary" disabled={busy} onClick={go}>{busy ? "Working" : stored ? "Unlock" : "Create"}</button></div>
    {stored && <p className="muted small">Forgot it? <button className="pill" onClick={() => { if (confirm("Delete all saved ChartPilot data on this Mac? This cannot be undone.")) { localStorage.removeItem(VKEY); location.reload(); } }}>Erase and start over</button></p>}
  </div></div>;
}

function Reviews({ v, setV }: { v: Vault; setV: (f: (v: Vault) => Vault) => void }) {
  const [id, setId] = useState("");
  const list = Object.values(v.reviews).sort((a, b) => b.updated.localeCompare(a.updated));
  const looksLikeId = /^\d{6,}$/.test(id.trim());
  const start = () => { const k = id.trim(); if (!k || !v.dict) return; setV((x) => ({ ...x, current: k, reviews: x.reviews[k] ? x.reviews : { ...x.reviews, [k]: newReview(k, x.dict!.forms[0] ?? "") } })); };
  if (!v.dict) return <><h1>Start Review</h1><div className="card">Load a REDCap data dictionary first (REDCap Configuration).</div></>;
  return <><h1>Start Review</h1>
    <div className="card row">
      <input placeholder="Study ID / record ID (not MRN)" value={id} onChange={(e) => setId(e.target.value)} onKeyDown={(e) => e.key === "Enter" && start()} />
      <button className="primary" onClick={start}>Open review</button>
      {looksLikeId && <span className="warn">This looks like an MRN. Use the study record ID.</span>}
    </div>
    <table><thead><tr><th>Record</th><th>Form</th><th>Fields resolved</th><th>Last edit</th><th></th></tr></thead><tbody>
      {list.map((r) => <tr key={r.id}>
        <td className="mono"><button className="pill" onClick={() => setV((x) => ({ ...x, current: r.id }))}>{r.id}</button></td>
        <td>{r.form}</td><td>{Object.values(r.entries).filter((e) => e.state).length}</td><td className="muted small">{new Date(r.updated).toLocaleString()}</td>
        <td><button className="pill" onClick={() => confirm(`Delete review ${r.id}?`) && setV((x) => { const { [r.id]: _, ...rest } = x.reviews; return { ...x, reviews: rest }; })}>delete</button></td>
      </tr>)}
    </tbody></table></>;
}

function Settings({ v, setV }: { v: Vault; setV: (f: (v: Vault) => Vault) => void }) {
  return <><h1>Settings</h1><div className="card row">
    <span>Lock after</span>
    <select value={v.lockMin} onChange={(e) => setV((x) => ({ ...x, lockMin: Number(e.target.value) }))}>{[5, 10, 15, 30, 60].map((m) => <option key={m} value={m}>{m} minutes</option>)}</select>
    <span className="muted small">of no mouse or keyboard activity</span>
  </div></>;
}
