import { useEffect, useMemo, useRef, useState } from "react";
import { findCandidates, parseOcrOutput, Candidate } from "./core/extract";
import { RuleSet, ranked } from "./core/learning";
import { Route } from "./core/navigate";
import { parseRegistry, patientVars } from "./core/registry";
import type { RegCfg } from "./Pages";
import { readScreen, runWithOverlay } from "./Auto";
import { Dictionary, RedcapField } from "./core/redcap";
import { visibility } from "./core/branching";
import { validateValue } from "./core/validate";
import { crossCheck } from "./core/crossfield";
import { Study, FieldState, resolveAbsence, pretty, cleanLabel } from "./core/study";
import { parseStamp, windowFrom } from "./core/time";
import { reconcile, TxEvent, EventKind } from "./core/transfusion";
import example from "../studies/default.json";

export type TxRow = Omit<TxEvent, "start"> & { startRaw: string; qtyRaw: string };
export interface ReviewState { id: string; form: string; entries: Record<string, Entry>; tx: TxRow[]; anchor: string; endH: string; updated: string }
export const newReview = (id: string, form: string): ReviewState => ({ id, form, entries: {}, tx: [], anchor: "", endH: "24", updated: new Date().toISOString() });
export type Entry = { state: FieldState | ""; value: string; source: string; time: string; excerpt: string; searched: string };
const blank = (): Entry => ({ state: "", value: "", source: "", time: "", excerpt: "", searched: "" });
const STATES: FieldState[] = ["POPULATED", "NOT_FOUND", "NOT_DOCUMENTED", "UNVERIFIED", "CONFLICT"];

export const exampleStudy = example as Study;
const STOP = new Set("the a an of in on at to for with and or was were did does is are any if patient pt date time number total value please".split(" "));
export const labelTerms = (label: string) => [...new Set(label.toLowerCase().replace(/<[^>]+>/g, " ").split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !STOP.has(w)))].slice(0, 4);
const isTauri = () => "__TAURI_INTERNALS__" in window;
async function capture(mode: "region" | "screen", onlyIfChanged: boolean): Promise<string> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<string>("capture_text", { mode, onlyIfChanged });
}

export default function Review({ dict, study, setStudy, r, setR, rules, learn, log, routes, registry }: { dict: Dictionary | null; study: Study; setStudy: (s: Study) => void; r: ReviewState; setR: (f: (r: ReviewState) => ReviewState) => void;
  rules: RuleSet; learn: (variable: string, location: string, term: string) => void; log: (what: string) => void; routes: Route[]; registry?: RegCfg }) {
  const e = r.entries, form = r.form;
  const setForm = (form: string) => setR((x) => ({ ...x, form }));
  const [sel, setSel] = useState("");
  const [chart, setChart] = useState("");
  const [where, setWhere] = useState(""); // where the user is in Epic, e.g. "Results Review > Labs"
  const [watch, setWatch] = useState(false), [scanMsg, setScanMsg] = useState(""), [extra, setExtra] = useState("");
  const watchRef = useRef(false);
  const scan = async (mode: "region" | "screen", onlyIfChanged = false) => {
    if (!isTauri()) { setScanMsg("Screen reading works in the installed Mac app."); return; }
    try {
      let rows: string[], lowConf: number;
      if (mode === "screen") { // whole display: ignore ChartPilot's own windows
        const o = await readScreen(onlyIfChanged); if (o === "UNCHANGED") return;
        ({ rows, lowConf } = parseOcrOutput(o.map((b) => [b.y, b.x, b.h, b.conf, b.w ?? 0, b.text].join("\t")).join("\n")));
      } else { const out = await capture(mode, onlyIfChanged); if (out === "UNCHANGED") return; ({ rows, lowConf } = parseOcrOutput(out)); }
      if (!rows.length) { setScanMsg("No text found. If this keeps happening, turn on Screen Recording for ChartPilot in System Settings > Privacy & Security, then restart the app."); return; }
      setChart((c) => (mode === "region" && c ? c + "\n" : "") + rows.join("\n"));
      setScanMsg(`Read ${rows.length} lines${lowConf ? `, ${lowConf} hard to read (check them)` : ""}. The screenshot was deleted.`);
    } catch (err) { setScanMsg(String(err) === "cancelled" ? "" : `Could not read the screen: ${err}`); }
  };
  useEffect(() => {
    watchRef.current = watch; document.body.classList.toggle("watch", watch); if (!watch) return;
    log("Watch mode started");
    let alive = true;
    const loop = async () => { while (alive && watchRef.current) { await scan("screen", true); await new Promise((res) => setTimeout(res, 3000)); } };
    loop();
    const esc = (ev: KeyboardEvent) => { if (ev.key === "Escape") setWatch(false); };
    window.addEventListener("keydown", esc);
    return () => { alive = false; window.removeEventListener("keydown", esc); log("Watch mode stopped"); };
  }, [watch]);
  const [tab, setTab] = useState<"fields" | "transfusion" | "report">("fields");
  const [copied, setCopied] = useState(""), [ruleErr, setRuleErr] = useState("");
  const lines = useMemo(() => chart.split(/\r?\n/).filter((l) => l.trim()), [chart]);
  const [route, setRoute] = useState(""), [running, setRunning] = useState(false), [runLog, setRunLog] = useState<string[]>([]);
  const [mrn, setMrn] = useState(""), [encDate, setEncDate] = useState(""); // filled per patient; never saved, only used to open the chart
  const [fromReg, setFromReg] = useState(false);
  // Prefill MRN and encounter date from the registry row for this record, so the right patient is guaranteed and you don't retype.
  useEffect(() => {
    let off = false;
    (async () => {
      if (!isTauri() || !registry?.path || !(registry.mrnCol || registry.dateCol)) return;
      if (/mrn|dob|birth/i.test(registry.idCol)) return; // don't auto-match patients on an identifier column
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const isX = /\.xlsx?$/i.test(registry.path);
        let text: string;
        if (isX) { const X = await import("xlsx"); const wb = X.read(await invoke<string>("read_b64", { path: registry.path }), { type: "base64" }); text = X.utils.sheet_to_csv(wb.Sheets[wb.SheetNames[0]], { blankrows: false }); }
        else text = await invoke<string>("read_text", { path: registry.path });
        const pv = patientVars(parseRegistry(text, isX ? "," : undefined), registry, r.id);
        if (off || !pv.found) return;
        if (pv.mrn) setMrn(pv.mrn); if (pv.encounter_date) setEncDate(pv.encounter_date);
        if (pv.mrn || pv.encounter_date) setFromReg(true);
      } catch { /* leave the fields for manual entry */ }
    })();
    return () => { off = true; };
  }, [registry?.path, registry?.mrnCol, registry?.dateCol, r.id]);
  if (!dict) return <><h2>Reviews</h2><div className="card">Add the REDCap form first: open the REDCap form tab, or drop the data dictionary into the project.</div></>;

  // values REDCap would hold, for branching (checkbox values expand to var___code)
  const vals: Record<string, string> = {};
  for (const f of dict.fields) {
    const x = e[f.variable]; if (!x?.value || x.state === "NOT_FOUND") continue;
    if (f.type === "checkbox") x.value.split(",").forEach((c) => (vals[`${f.variable}___${c.trim()}`] = "1"));
    else vals[f.variable] = validateValue(f, x.value).value ?? x.value;
  }
  const formFields = dict.fields.filter((f) => f.form === form && !["descriptive", "calc", "file", "sql"].includes(f.type));
  const shown = formFields.filter((f) => visibility(f.branching, vals) !== "hidden");
  const upd = (v: string, p: Partial<Entry>) => setR((x) => ({ ...x, entries: { ...x.entries, [v]: { ...(x.entries[v] ?? blank()), ...p } } }));
  const strat = study.fields.find((s) => s.variable === sel);
  const selField = dict.fields.find((f) => f.variable === sel);
  const learned = ranked(rules, sel).filter((x) => x.approved);
  const termsFor = (f: RedcapField) => {
    const st = study.fields.find((s) => s.variable === f.variable);
    if (st?.terms.length) return st.terms;
    const t = [...labelTerms(f.label), ...ranked(rules, f.variable).flatMap((x) => x.terms)];
    // No label or learned terms yet: fall back to the words in the variable name (surgery_date -> surgery, date).
    return t.length ? t : labelTerms(pretty(f.variable));
  };
  const candFor = (f: RedcapField) => findCandidates(lines, f, { variable: f.variable, primary: [], secondary: [], terms: termsFor(f), exclude: study.fields.find((s) => s.variable === f.variable)?.exclude }, f.variable === sel ? extra.split(",").map((t) => t.trim()) : []);
  const cands = selField ? candFor(selField) : [];
  const okRoutes = routes.filter((x) => x.approved);
  const suggestedRoute = okRoutes.find((x) => learned.some((l) => l.location.toLowerCase() === x.name.toLowerCase()))?.name ?? "";
  const needsPatient = (rt: Route) => rt.steps.some((s) => s.rebanner || s.kind === "row");
  const autoFind = async () => {
    const rt = okRoutes.find((x) => x.name === (route || suggestedRoute)); if (!rt) return;
    if (rt.steps.some((s) => s.rebanner) && !mrn.trim()) { setScanMsg("This route opens a patient. Enter the MRN first."); return; }
    if (rt.steps.some((s) => s.kind === "row") && !encDate.trim()) { setScanMsg("This route opens an encounter by date. Enter the encounter date first."); return; }
    setRunning(true); setWatch(false); setRunLog([]); log(`Auto-find ran route ${rt.name}`);
    const res = await runWithOverlay(rt, (st) => setScanMsg(st), { mrn: mrn.trim(), encounter_date: encDate.trim() });
    setRunning(false); setRunLog(res.log);
    if (res.pages.length) { setChart(res.pages.map((p) => p.join("\n")).join("\n")); setWhere(rt.name); setScanMsg(`Read ${res.pages.length} page(s) from ${rt.name}. Check the suggestions.`); }
    else setScanMsg(res.error ? `Stopped: ${res.error}. Nothing was entered. Fix the screen and run again when ready.` : "");
  };
  // One place that turns an on-screen candidate into an entry, so single-click and bulk stay in step.
  const entryFrom = (f: RedcapField, c: Candidate, forceReview: boolean): Partial<Entry> => {
    const chk = validateValue(f, c.value);
    return { value: chk.ok ? chk.value! : c.value, source: where || e[f.variable]?.source || "", time: c.time ?? "", excerpt: c.line, state: (forceReview || c.negated) ? "UNVERIFIED" : "POPULATED" };
  };
  const use = (c: Candidate) => {
    if (!selField) return;
    upd(sel, entryFrom(selField, c, false));
    if (where) { const term = termsFor(selField).find((t) => c.line.toLowerCase().includes(t.toLowerCase())) ?? ""; learn(sel, where, term); }
  };
  // One click: put the top unused on-screen match into every empty field, marked unverified so you review them.
  const fillBest = () => {
    const used = new Set<string>();
    const fills: [string, Partial<Entry>][] = [];
    for (const f of shown) {
      if (e[f.variable]?.state) continue;
      const c = candFor(f).find((x) => !used.has(x.line)); if (!c) continue;
      used.add(c.line);
      fills.push([f.variable, entryFrom(f, c, true)]);
    }
    if (!fills.length) { setScanMsg("Nothing new on screen matches an empty field. Read more of the chart."); return; }
    setR((x) => { const entries = { ...x.entries }; for (const [v, p] of fills) entries[v] = { ...(entries[v] ?? blank()), ...p }; return { ...x, entries } as ReviewState; });
    setScanMsg(`Auto-filled ${fills.length} field(s) from the screen, marked unverified. Check each one. Nothing is saved.`);
  };
  const issues = crossCheck(formFields, vals, []);
  // UNVERIFIED is not resolved: bulk-fill must not make the count look done.
  const done = shown.filter((f) => { const s = e[f.variable]?.state; return s && s !== "UNVERIFIED"; }).length;

  const fillJson = () => JSON.stringify(Object.fromEntries(shown.flatMap((f) => {
    const x = e[f.variable]; if (!x || !["POPULATED", "NOT_DOCUMENTED"].includes(x.state)) return [];
    const c = validateValue(f, x.value); return c.ok ? [[f.variable, { type: f.type, value: c.value }]] : [];
  })));
  const copy = async (t: string, what: string) => { try { await navigator.clipboard.writeText(t); setCopied(what); log(what === "fill" ? "Fill data copied" : "Report copied"); setTimeout(() => setCopied(""), 2000); } catch { setCopied("Copy blocked: select the text in the box and press Cmd+C."); setTimeout(() => setCopied(""), 4000); } };

  return (<>
    <div className="row" style={{ justifyContent: "space-between" }}>
      <h1 style={{ margin: 0 }}>Review: {r.id}</h1>
      <div className="row" style={{ margin: 0 }}>
        <label className="muted small">Study rules <input type="file" accept=".json" onChange={async (ev) => {
          const f = ev.target.files?.[0]; if (f) try { setStudy(JSON.parse(await f.text())); setRuleErr(""); } catch { setRuleErr("That file is not valid study-rules JSON."); } }} /></label>
        {ruleErr && <span className="err small">{ruleErr}</span>}
        <select value={form} onChange={(ev) => setForm(ev.target.value)}>{dict.forms.map((f) => <option key={f}>{f}</option>)}</select>
      </div>
    </div>
    <p className="muted small">Rules: {study.name}. {done}/{shown.length} fields resolved. Saved encrypted on this Mac as you type. Screen text is never saved.</p>
    <div className="tabs">{(["fields", "transfusion", "report"] as const).map((t) => <button key={t} className={t === tab ? "nav on" : "nav"} onClick={() => setTab(t)}>{t[0].toUpperCase() + t.slice(1)}</button>)}</div>

    {tab === "fields" && <div className="split">
      <div className="col">
        {shown.map((f) => <FieldRow key={f.variable} f={f} x={e[f.variable] ?? blank()} on={sel === f.variable}
          pick={() => setSel(f.variable)} upd={(p) => upd(f.variable, p)} study={study} hits={lines.length ? candFor(f).length : 0} />)}
        {issues.length > 0 && <div className="card">{issues.map((i) => <div key={i} className="warn">{i}</div>)}</div>}
      </div>
      <div className="col side">
        <div className="card">
          <h2>{sel || "Select a field"}</h2>
          {strat ? <div className="small">
            <div><b>Look first:</b> {strat.primary.join(", ")}</div>
            <div><b>Then:</b> {strat.secondary.join(", ") || "none"}</div>
            <div><b>Terms:</b> {strat.terms.join(", ")}</div>
            {strat.verify && <div><b>Check:</b> {strat.verify.join("; ")}</div>}
            {strat.window && <div><b>Window:</b> {strat.window.startMin} to {strat.window.endMin} min from {strat.window.anchor}</div>}
          </div> : sel && <div className="muted small">Searching for: {selField && termsFor(selField).join(", ")}</div>}
          {learned.length > 0 && <div className="small"><b>You found it before in:</b> {learned.map((x) => x.location).join(", ")}</div>}
          {sel && <input className="wide" placeholder="extra search words, comma separated" value={extra} onChange={(ev) => setExtra(ev.target.value)} />}
          {cands.length > 0 && <div style={{ marginTop: 8 }}>{cands.slice(0, 8).map((c, i) => <div key={i} className="cand">
            <div className="row" style={{ margin: 0 }}><b>{c.value}</b>{c.time && <span className="muted small">{c.time}</span>}<span className={c.negated ? "warn" : "muted small"}>{c.why}</span>
              <button className="pill" style={{ marginLeft: "auto" }} onClick={() => use(c)}>Use</button></div>
            <div className="mono small muted">{c.line}</div></div>)}</div>}
          {sel && lines.length > 0 && !cands.length && <div className="muted small" style={{ marginTop: 6 }}>Nothing on screen matches. Scroll or switch tabs in Epic, or add search words.</div>}
        </div>
        <div className={`card ${watch ? "watching" : ""}`}>
          <h2>Read Epic {watch && <span className="warn">watching</span>}</h2>
          <input className="wide" placeholder="Where you are in Epic (e.g. Results Review > Labs)" value={where} onChange={(ev) => setWhere(ev.target.value)} />
          <div className="row" style={{ margin: "8px 0" }}>
            <button className="primary" onClick={() => scan("region")}>Read part of screen</button>
            {!watch ? <button className="pill" onClick={() => setWatch(true)}>Watch screen</button>
              : <button className="stop" onClick={() => setWatch(false)}>STOP (Esc)</button>}
            {chart && <button className="pill" onClick={() => setChart("")}>Clear</button>}
          </div>
          {okRoutes.length > 0 && <div className="row" style={{ margin: "0 0 8px" }}>
            <select value={route || suggestedRoute} onChange={(ev) => setRoute(ev.target.value)}><option value="">Pick a route</option>{okRoutes.map((x) => <option key={x.name}>{x.name}</option>)}</select>
            <button className="primary" disabled={running || !(route || suggestedRoute)} onClick={autoFind}>{running ? "Working" : "Auto-find in Epic"}</button>
          </div>}
          {okRoutes.some(needsPatient) && (route || suggestedRoute) && needsPatient(okRoutes.find((x) => x.name === (route || suggestedRoute))!) && <div className="row" style={{ margin: "0 0 8px" }}>
            <input style={{ width: 130 }} placeholder="patient MRN" value={mrn} onChange={(ev) => { setMrn(ev.target.value); setFromReg(false); }} />
            <input style={{ width: 130 }} placeholder="encounter date" value={encDate} onChange={(ev) => { setEncDate(ev.target.value); setFromReg(false); }} />
            <span className="muted small">{fromReg ? "From your registry for this record. Used only to open the chart, not saved." : "Used only to open the chart. Not saved."}</span>
          </div>}
          {lines.length > 0 && <div className="row" style={{ margin: "0 0 8px" }}>
            <button onClick={fillBest}>Fill best matches</button>
            <span className="muted small">Puts the top on-screen match into every empty field at once. Marked unverified. Check each, nothing is saved.</span>
          </div>}
          {scanMsg && <p className="muted small">{scanMsg}</p>}
          {runLog.length > 0 && <details className="small"><summary className="muted">What it did</summary>{runLog.map((l, i) => <div key={i}>{l}</div>)}</details>}
          <p className="muted small">Text stays in memory only. You can also paste text below.</p>
          <textarea value={chart} onChange={(ev) => setChart(ev.target.value)} rows={6} />
        </div>
      </div>
    </div>}

    {tab === "transfusion" && <Transfusion study={study} r={r} setR={setR} />}

    {tab === "report" && <Report fields={shown} e={e} issues={issues} copy={copy} copied={copied} fill={fillJson()} />}
  </>);
}

function FieldRow({ f, x, on, pick, upd, study, hits }: { f: RedcapField; x: Entry; on: boolean; pick: () => void; upd: (p: Partial<Entry>) => void; study: Study; hits: number }) {
  const chk = x.value ? validateValue(f, x.value) : null;
  const strat = study.fields.find((s) => s.variable === f.variable);
  const [note, setNote] = useState("");
  const setState = (s: FieldState) => {
    setNote("");
    if (s === "NOT_DOCUMENTED") {
      if (!strat) return setNote("Study rules have no absence rule for this field. Use NOT FOUND.");
      const r = resolveAbsence(strat, x.searched.split(",").map((t) => t.trim()).filter(Boolean));
      if (r.state !== "NOT_DOCUMENTED") return setNote(r.reason ?? "This field cannot be marked Not Documented yet.");
      return upd({ state: "NOT_DOCUMENTED", value: r.value ?? "" });
    }
    upd({ state: s, ...(s === "NOT_FOUND" ? { value: "" } : {}) });
  };
  return <div className={`field ${on ? "on" : ""} ${x.state}`} onClick={pick}>
    <div className="row" style={{ margin: 0 }}>
      <span className="fname" title={f.variable}>{pretty(f.variable)}{f.required && <span className="req"> *</span>}</span>
      <span style={{ flex: 1 }} />
      {hits > 0 && !x.state && <span className="badge">{hits} found</span>}
      {STATES.map((s) => <button key={s} className={`pill ${x.state === s ? "on" : ""}`} onClick={() => setState(s)}>{s.replace("_", " ").toLowerCase()}</button>)}
    </div>
    {cleanLabel(f.label) && <div className="muted small flbl" title={cleanLabel(f.label)}>{cleanLabel(f.label)}</div>}
    <div className="row meta" style={{ margin: "6px 0 0" }}>
      {f.choices.length && f.type !== "checkbox"
        ? <select className="val" value={x.value} onChange={(ev) => upd({ value: ev.target.value, state: x.state || "POPULATED" })}><option value="" />{f.choices.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}</select>
        : <input className="val" placeholder={f.type === "checkbox" ? `codes: ${f.choices.map((c) => `${c.code}=${c.label}`).join(", ")}` : f.validation || "value"} value={x.value} onChange={(ev) => upd({ value: ev.target.value, state: x.state || "POPULATED" })} />}
      <input placeholder="source (e.g. MAR)" value={x.source} onChange={(ev) => upd({ source: ev.target.value })} />
      <input placeholder="source time" value={x.time} onChange={(ev) => upd({ time: ev.target.value })} />
      <input placeholder="locations searched, comma sep" value={x.searched} onChange={(ev) => upd({ searched: ev.target.value })} />
    </div>
    {note && <div className="warn small">{note}</div>}
    <input className="wide" placeholder="evidence excerpt" value={x.excerpt} onChange={(ev) => upd({ excerpt: ev.target.value })} />
    {chk && !chk.ok && <div className="err small">{chk.error}</div>}
    {chk?.ok && chk.value !== x.value && <div className="muted small">Will enter as: {chk.value}</div>}
    {chk?.warnings.map((w) => <div key={w} className="warn">{w}</div>)}
    {x.state === "POPULATED" && !x.source && <div className="warn">No source recorded</div>}
  </div>;
}

function Transfusion({ study, r, setR }: { study: Study; r: ReviewState; setR: (f: (r: ReviewState) => ReviewState) => void }) {
  const R = study.transfusion;
  const { tx: ev, anchor, endH } = r;
  const setEv = (tx: TxRow[]) => setR((x) => ({ ...x, tx }));
  const setAnchor = (anchor: string) => setR((x) => ({ ...x, anchor }));
  const setEndH = (endH: string) => setR((x) => ({ ...x, endH }));
  const a = parseStamp(anchor);
  const res = useMemo(() => a && R ? reconcile(ev.map((x) => ({ ...x, start: parseStamp(x.startRaw), quantity: x.qtyRaw ? Number(x.qtyRaw) : undefined })), R, windowFrom(a, 0, Number(endH) * 60)) : null, [ev, anchor, endH, R]);
  if (!R) return <div className="card">Study rules have no transfusion section.</div>;
  const add = () => setEv([...ev, { id: String(Date.now()), kind: "administration", product: Object.keys(R.products)[0], source: R.confirmingSources[0], excerpt: "", startRaw: "", qtyRaw: "", qtyUnit: "unit" }]);
  const set = (i: number, p: object) => setEv(ev.map((x, j) => (j === i ? { ...x, ...p } : x)));
  return <>
    <div className="row">
      <span className="muted small">Window start (arrival)</span><input placeholder="12/01/2026 1432" value={anchor} onChange={(x) => setAnchor(x.target.value)} />
      <span className="muted small">hours</span><input style={{ width: 60 }} value={endH} onChange={(x) => setEndH(x.target.value)} />
      {anchor && !a && <span className="err small">Unreadable time</span>}
      <button className="primary" onClick={add}>Add event</button>
    </div>
    <table><thead><tr><th>Kind</th><th>Product</th><th>Source</th><th>Unit #</th><th>Qty</th><th></th><th>Admin time</th><th></th></tr></thead><tbody>
      {ev.map((x, i) => <tr key={x.id}>
        <td><select value={x.kind} onChange={(v) => set(i, { kind: v.target.value as EventKind })}>{["administration", "order", "issue", "returned", "mention"].map((k) => <option key={k}>{k}</option>)}</select></td>
        <td><select value={x.product} onChange={(v) => set(i, { product: v.target.value })}>{Object.keys(R.products).map((p) => <option key={p}>{p}</option>)}</select></td>
        <td><select value={x.source} onChange={(v) => set(i, { source: v.target.value })}>{study.sourceRank.map((s) => <option key={s}>{s}</option>)}</select></td>
        <td><input style={{ width: 90 }} value={x.unitNumber ?? ""} onChange={(v) => set(i, { unitNumber: v.target.value || undefined })} /></td>
        <td><input style={{ width: 50 }} value={x.qtyRaw} onChange={(v) => set(i, { qtyRaw: v.target.value })} /></td>
        <td><select value={x.qtyUnit} onChange={(v) => set(i, { qtyUnit: v.target.value })}><option>unit</option><option>mL</option></select></td>
        <td><input style={{ width: 130 }} value={x.startRaw} onChange={(v) => set(i, { startRaw: v.target.value })} /></td>
        <td><button className="pill" onClick={() => setEv(ev.filter((_, j) => j !== i))}>remove</button></td>
      </tr>)}
    </tbody></table>
    {res && <div className="stats" style={{ marginTop: 14 }}>{res.totals.map((t) => <div key={t.product} className="stat">
      <div className="k">{t.product} in window</div>
      <div className="v">{t.count ?? (t.found ? "unverified" : "none found")}</div>
      {t.reasons.map((r) => <div key={r} className="warn">{r}</div>)}
    </div>)}</div>}
    {res && <table><thead><tr><th>Unit</th><th>Status</th><th>Window</th><th>Flags</th></tr></thead><tbody>
      {res.units.map((u) => <tr key={u.key}><td className="mono small">{u.key.replace(/@\d+$/, " (no unit #)")}</td><td>{u.status}</td><td>{u.placement}</td><td className="warn">{u.flags.join("; ")}</td></tr>)}
    </tbody></table>}
  </>;
}

function Report({ fields, e, issues, copy, copied, fill }: { fields: RedcapField[]; e: Record<string, Entry>; issues: string[]; copy: (t: string, w: string) => void; copied: string; fill: string }) {
  const [excerpts, setExcerpts] = useState(false);
  const count = (s: string) => fields.filter((f) => (e[f.variable]?.state ?? "") === s).length;
  const csv = () => {
    const q = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const rows = fields.map((f) => { const x = e[f.variable] ?? blank(); return [f.variable, x.value, x.state || "UNRESOLVED", x.source, x.time, x.searched, excerpts ? x.excerpt : ""].map(q).join(","); });
    return ["variable,value,state,source,source_time,searched,excerpt", ...rows].join("\n");
  };
  return <>
    <div className="stats">
      {[["Completed", "POPULATED"], ["Not documented", "NOT_DOCUMENTED"], ["Not found", "NOT_FOUND"], ["Unverified", "UNVERIFIED"], ["Conflict", "CONFLICT"], ["Unresolved", ""]].map(([k, s]) =>
        <div key={k} className="stat"><div className="k">{k}</div><div className="v">{count(s)}</div></div>)}
    </div>
    {issues.map((i) => <div key={i} className="warn">{i}</div>)}
    <div className="card">
      <h2>Fill REDCap</h2>
      <p className="muted small">Copies only completed and not-documented values that passed checks. Paste into the ChartPilot Chrome extension on the REDCap form. It fills, re-reads every field, and never clicks Save.</p>
      <button className="primary" onClick={() => copy(fill, "fill")}>{copied === "fill" ? "Copied" : "Copy fill data"}</button>
    </div>
    <div className="card">
      <h2>Export report</h2>
      <label className="small"><input type="checkbox" checked={excerpts} onChange={() => setExcerpts(!excerpts)} /> Include evidence excerpts (may contain patient information)</label>
      <div style={{ marginTop: 8 }}><button className="primary" onClick={() => copy(csv(), "csv")}>{copied === "csv" ? "Copied" : "Copy report as CSV"}</button></div>
    </div>
  </>;
}
