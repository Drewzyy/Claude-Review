import { TrackerPage, TrackerImport } from "./Tracker";
import { Tracker, emptyTracker } from "./core/tracker";
import { useEffect, useMemo, useState } from "react";
import { parseDictionary, Dictionary, RedcapField } from "./core/redcap";
import { visibility } from "./core/branching";
import Review, { ReviewState, newReview, exampleStudy } from "./Review";
import { Study, cleanRules } from "./core/study";
import { seal, open, Sealed, deviceKey } from "./core/vault";

import { parsePasted, mergeForm } from "./core/pasteform";
import UpdateButton from "./Update";
import { Training, Activity, RegistryPage, Obsidian, RegCfg } from "./Pages";
import { Route } from "./core/navigate";
import { Routes } from "./Auto";
import { RuleSet, empty as emptyRules, propose, record } from "./core/learning";

interface StudyCfg { dict: Dictionary | null; rules: Study; learning?: RuleSet; registry?: RegCfg; routes?: Route[] }
interface Vault { studies: Record<string, StudyCfg>; active: string; reviews: Record<string, ReviewState>; current: string; activity?: { t: string; what: string }[]; obsidian?: string; tracker?: Tracker }
const VKEY = "cp.vault";
const emptyVault = (): Vault => ({ studies: {}, active: "", reviews: {}, current: "" });
// v0.4 saved one dict at top level: move it into a study
const cleanAll = (v: Vault): Vault => ({ ...v, studies: Object.fromEntries(Object.entries(v.studies).map(([k, c]) => [k, { ...c, rules: cleanRules(c.rules, exampleStudy) }])) });
const migrate = (x: any): Vault => x.studies ? cleanAll({ ...emptyVault(), ...x })
  : { ...emptyVault(), reviews: x.reviews ?? {}, studies: x.dict ? { "My study": { dict: x.dict, rules: cleanRules(x.study, exampleStudy) } } : {}, active: x.dict ? "My study" : "" };

const NAV = ["Research Tracker", "Dashboard", "Setup", "REDCap Configuration", "Start Review", "Training Center", "Patient Registry",
  "Obsidian Integration", "Activity History", "Settings"] as const;
type Page = (typeof NAV)[number];

export default function App() {
  const [page, setPage] = useState<Page>(localStorage.getItem("cp.setupDone") ? "Dashboard" : "Setup");
  const [key, setKey] = useState<CryptoKey | null>(null);
  const [v, setV] = useState<Vault>(emptyVault);
  const [loadErr, setLoadErr] = useState("");
  const [addingStudy, setAddingStudy] = useState(false), [studyName, setStudyName] = useState("");
  useEffect(() => { (async () => {
    try {
      const k = await deviceKey(), stored = localStorage.getItem(VKEY);
      if (stored) { try { setV(migrate(await open<any>(k, JSON.parse(stored) as Sealed))); }
        catch { localStorage.setItem(VKEY + ".unreadable", stored); setLoadErr("Older saved data could not be opened and was set aside. Starting fresh."); } }
      setKey(k);
    } catch (e) { setLoadErr(`Secure storage unavailable: ${(e as Error).message}. Nothing will be saved.`); }
  })(); }, []);
  useEffect(() => {
    if (!key) return;
    const t = setTimeout(async () => localStorage.setItem(VKEY, JSON.stringify(await seal(key, new Uint8Array(0), v))), 400);
    return () => clearTimeout(t);
  }, [v, key]);
  if (!key && !loadErr) return <div className="lock muted">Loading</div>;
  const cfg = v.studies[v.active], dict = cfg?.dict ?? null;
  const setCfg = (f: (c: StudyCfg) => StudyCfg) => setV((x) => ({ ...x, studies: { ...x.studies, [x.active]: f(x.studies[x.active]) } }));
  const log = (what: string) => setV((x) => ({ ...x, activity: [...(x.activity ?? []).slice(-499), { t: new Date().toISOString(), what }] }));
  const rules = cfg?.learning ?? emptyRules();
  const setRules = (l: RuleSet) => setCfg((c) => ({ ...c, learning: l }));
  const learn = (variable: string, location: string, term: string) => setCfg((c) => {
    const l = c.learning ?? emptyRules(), ex = l.rules.find((r) => r.variable === variable && r.location === location);
    try { return { ...c, learning: ex ? record(l, variable, location, "success", new Date().toISOString()) : propose(l, { variable, location, terms: term ? [term] : [] }, `found ${variable} in ${location}`) }; }
    catch { return c; } // rule text looked like an identifier: not stored
  });
  const studyReviews = Object.entries(v.reviews).filter(([k]) => k.startsWith(v.active + "/")).map(([, r]) => r);
  const newStudy = () => { setAddingStudy(true); };
  const saveStudy = () => { const n = studyName.trim(); if (n) setV((x) => ({ ...x, active: n, current: "", studies: x.studies[n] ? x.studies : { ...x.studies, [n]: { dict: null, rules: exampleStudy } } })); setStudyName(""); setAddingStudy(false); };
  const setT = (f: (t: Tracker) => Tracker) => setV((x) => ({ ...x, tracker: f(x.tracker ?? emptyTracker()) }));
  const r = v.reviews[v.current];
  const setR = (f: (r: ReviewState) => ReviewState) => setV((x) => ({ ...x, reviews: { ...x.reviews, [x.current]: { ...f(x.reviews[x.current]), updated: new Date().toISOString() } } }));
  return (
    <div className="app">
      <aside>
        <div className="brand">ChartPilot <span className="ver">{__APP_VERSION__}</span> <UpdateButton /></div>
        {NAV.map((n) => <button key={n} className={n === page ? "nav on" : "nav"} onClick={() => setPage(n)}>{n}</button>)}
        <div className="local"><span className="dot" /> Local only. No network. Saved encrypted.</div>
      </aside>
      <main>
        <div className="topbar">
          <span className="muted small">Study</span>
          <select value={v.active} onChange={(e) => e.target.value === "+" ? newStudy() : setV((x) => ({ ...x, active: e.target.value, current: "" }))}>
            {!v.active && <option value="">None yet</option>}
            {Object.keys(v.studies).map((n) => <option key={n}>{n}</option>)}
            <option value="+">+ New study</option>
          </select>
          {addingStudy && <><input autoFocus placeholder="Study name (e.g. COBTT)" value={studyName} onChange={(e) => setStudyName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") saveStudy(); if (e.key === "Escape") setAddingStudy(false); }} />
            <button className="primary" disabled={!studyName.trim()} onClick={saveStudy}>Create</button><button onClick={() => setAddingStudy(false)}>Cancel</button></>}
          {dict && <span className="muted small">{dict.fields.length} variables, {dict.forms.length} forms</span>}
        </div>
        {loadErr && <div className="card err">{loadErr}</div>}
        {page === "Dashboard" && <Dashboard dict={dict} go={setPage} />}
        {page === "Setup" && <Setup done={() => { localStorage.setItem("cp.setupDone", "1"); setPage("Dashboard"); }} />}
        {page === "REDCap Configuration" && (v.active ? <RedcapConfig dict={dict} setDict={(d) => setCfg((c) => ({ ...c, dict: d }))} />
          : <><h1>REDCap Configuration</h1><div className="card">Create a study first. <button className="primary" onClick={newStudy}>New study</button></div></>)}
        {page === "Start Review" && (r ? <><button className="pill" onClick={() => setV((x) => ({ ...x, current: "" }))}>All reviews</button>
          <Review dict={dict} study={cfg?.rules ?? exampleStudy} setStudy={(rules) => setCfg((c) => ({ ...c, rules }))} r={r} setR={setR} rules={rules} learn={learn} log={log} routes={cfg?.routes ?? []} /></>
          : <Reviews v={v} setV={setV} dict={dict} />)}
        {page === "Research Tracker" && <TrackerPage t={v.tracker ?? emptyTracker()} setT={setT} studies={Object.keys(v.studies)} />}
        {page === "Settings" && <><Settings /><TrackerImport t={v.tracker ?? emptyTracker()} setT={setT} /></>}
        {page === "Training Center" && <><Training rules={rules} setRules={setRules} reviews={studyReviews} dict={dict} />
          {cfg && <Routes routes={cfg.routes ?? []} setRoutes={(routes) => setCfg((c) => ({ ...c, routes }))} />}</>}
        {page === "Activity History" && <Activity items={v.activity ?? []} />}
        {page === "Patient Registry" && (cfg ? <RegistryPage dict={dict} reviews={studyReviews} cfg={cfg.registry ?? { path: "", idCol: "", map: {} }} setCfg={(registry) => setCfg((c) => ({ ...c, registry }))} log={log} />
          : <><h1>Patient Registry</h1><div className="card">Create a study first.</div></>)}
        {page === "Obsidian Integration" && (cfg ? <Obsidian study={cfg.rules} name={v.active} rules={rules} vaultPath={v.obsidian ?? ""} setVaultPath={(obsidian) => setV((x) => ({ ...x, obsidian }))} log={log} />
          : <><h1>Obsidian Integration</h1><div className="card">Create a study first.</div></>)}
        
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
  ["Screen Recording", "System Settings > Privacy & Security > Screen & System Audio Recording. Turn on ChartPilot. Lets ChartPilot read the Epic/Citrix window with on-device text recognition. Restart ChartPilot after turning it on."],
  ["Accessibility", "System Settings > Privacy & Security > Accessibility. Turn on ChartPilot. Needed only for Auto-find, which clicks tabs you taught it in Epic. Turn it off any time to block all automated clicks."],
  ["After every ChartPilot update", "macOS may forget the two permissions above after an update. If screen reading finds no text or Auto-find says Accessibility is off: in both lists, select ChartPilot, click minus, add it again, then restart ChartPilot."],
  ["Run Citrix in a window", "Keep the Citrix/Epic window on your main display, not in full screen, with ChartPilot beside it or on another display."],
  ["Check your institution's rules", "Confirm screen capture and input automation are allowed on this computer and in your Citrix session. ChartPilot will not try to get around blocks."],
  ["Create your study", "Use the Study menu at the top and pick + New study (for example COBTT)."],
  ["Install the Chrome extension (do this before adding forms)", "From the download page get ChartPilot-Chrome-Extension.zip and unzip it. In Chrome go to chrome://extensions, turn on Developer mode (top right), click Load unpacked, and pick the unzipped folder. Pin it from the puzzle icon."],
  ["Add your forms", "Open each REDCap form in Chrome, click the extension, click Read this form, then in ChartPilot go to REDCap Configuration and click Paste from clipboard. If you can get the data dictionary CSV, load it too: it adds the branching logic."],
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
    try { const d = parseDictionary(await f.text()); setDict(d); setErr(""); setVals({}); setForm(d.forms[0] ?? ""); setMsg(""); }
    catch (e) { setErr(String((e as Error).message)); }
  };
  const fields = useMemo(() => (dict?.fields ?? []).filter((f) => !form || f.form === form), [dict, form]);
  const [msg, setMsg] = useState("");
  const take = (html: string, text: string) => {
    try {
      const name = (dict?.forms.length ?? 0) ? `form_${(dict?.forms.length ?? 0) + 1}` : "form_1";
      const fromExt = text.trim().startsWith('{"chartpilot"'), isDict = /^\uFEFF?"?Variable \/ Field Name/i.test(text.trim());
      const add = parsePasted(html, text, fromExt || isDict ? name : (name));
      const d = isDict ? add : mergeForm(dict, add);
      setDict(d); setForm(add.forms[0]); setErr(""); setVals({});
      setMsg(`Saved ${add.fields.length} variables from ${add.forms.join(", ")}.`);
    } catch (e) { setErr((e as Error).message); setMsg(""); }
  };
  const fromClipboard = async () => {
    try {
      const items = await navigator.clipboard.read(); let html = "", text = "";
      for (const it of items) {
        if (it.types.includes("text/html")) html = await (await it.getType("text/html")).text();
        if (it.types.includes("text/plain")) text = await (await it.getType("text/plain")).text();
      }
      take(html, text);
    } catch { setErr("Could not read the clipboard. Click in the box below and press Cmd+V instead."); }
  };
  return (<>
    <h1>REDCap Configuration</h1>
    <div className="card" tabIndex={0} onPaste={(e) => { e.preventDefault(); take(e.clipboardData.getData("text/html"), e.clipboardData.getData("text/plain")); }}>
      <h2>Add a form from REDCap</h2>
      <p className="muted small">Open the form in REDCap in Chrome and click <b>Read this form</b> in the ChartPilot extension. Then click Paste here. You can also copy the page yourself (Cmd+A, Cmd+C) or paste the data dictionary. Each paste adds or replaces that form.</p>
      <button className="primary" onClick={fromClipboard}>Paste from clipboard</button>
      <span className="muted small"> or click here and press Cmd+V</span>
      {msg && <p className="ok small">{msg}</p>}
    </div>
    <div className="card">
      <h2>Or load the data dictionary CSV</h2>
      <p className="muted small">Best option when you have it: includes branching logic, so conditional fields show only when they should.</p>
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

function Reviews({ v, setV, dict }: { v: Vault; setV: (f: (v: Vault) => Vault) => void; dict: Dictionary | null }) {
  const [id, setId] = useState("");
  const list = Object.entries(v.reviews).filter(([k]) => k.startsWith(v.active + "/") || (!k.includes("/") && v.active === "My study")).map(([k, r]) => ({ ...r, key: k })).sort((a, b) => b.updated.localeCompare(a.updated));
  const looksLikeId = /^\d{6,}$/.test(id.trim());
  const start = () => { const rid = id.trim(), k = `${v.active}/${rid}`; if (!rid || !dict) return; setV((x) => ({ ...x, current: k, reviews: x.reviews[k] ? x.reviews : { ...x.reviews, [k]: newReview(rid, dict.forms[0] ?? "") } })); };
  if (!dict) return <><h1>Start Review</h1><div className="card">Load a REDCap data dictionary first (REDCap Configuration).</div></>;
  return <><h1>Start Review</h1>
    <div className="card row">
      <input placeholder="Study ID / record ID (not MRN)" value={id} onChange={(e) => setId(e.target.value)} onKeyDown={(e) => e.key === "Enter" && start()} />
      <button className="primary" onClick={start}>Open review</button>
      {looksLikeId && <span className="warn">This looks like an MRN. Use the study record ID.</span>}
    </div>
    <table><thead><tr><th>Record</th><th>Form</th><th>Fields resolved</th><th>Last edit</th><th></th></tr></thead><tbody>
      {list.map((r) => <tr key={r.id}>
        <td className="mono"><button className="pill" onClick={() => setV((x) => ({ ...x, current: r.key }))}>{r.id}</button></td>
        <td>{r.form}</td><td>{Object.values(r.entries).filter((e) => e.state).length}</td><td className="muted small">{new Date(r.updated).toLocaleString()}</td>
        <td><button className="pill" onClick={() => confirm(`Delete review ${r.id}?`) && setV((x) => { const { [r.key]: _, ...rest } = x.reviews; return { ...x, reviews: rest }; })}>delete</button></td>
      </tr>)}
    </tbody></table></>;
}

function Settings() {
  return <><h1>Settings</h1><div className="card muted">Reviews are saved encrypted with a key kept on this Mac. Anyone who can log into your Mac account can open them, so keep your Mac's login password and screen lock on, and FileVault turned on.</div></>;
}
