import { useMemo, useState } from "react";
import { Dictionary, RedcapField } from "./core/redcap";
import { visibility } from "./core/branching";
import { validateValue } from "./core/validate";
import { crossCheck } from "./core/crossfield";
import { Study, FieldState, resolveAbsence } from "./core/study";
import { parseStamp, windowFrom } from "./core/time";
import { reconcile, TxEvent, EventKind } from "./core/transfusion";
import example from "../studies/example.json";

export type TxRow = Omit<TxEvent, "start"> & { startRaw: string; qtyRaw: string };
export interface ReviewState { id: string; form: string; entries: Record<string, Entry>; tx: TxRow[]; anchor: string; endH: string; updated: string }
export const newReview = (id: string, form: string): ReviewState => ({ id, form, entries: {}, tx: [], anchor: "", endH: "24", updated: new Date().toISOString() });
export type Entry = { state: FieldState | ""; value: string; source: string; time: string; excerpt: string; searched: string };
const blank = (): Entry => ({ state: "", value: "", source: "", time: "", excerpt: "", searched: "" });
const STATES: FieldState[] = ["POPULATED", "NOT_FOUND", "NOT_DOCUMENTED", "UNVERIFIED", "CONFLICT"];

export const exampleStudy = example as Study;
export default function Review({ dict, study, setStudy, r, setR }: { dict: Dictionary | null; study: Study; setStudy: (s: Study) => void; r: ReviewState; setR: (f: (r: ReviewState) => ReviewState) => void }) {
  const e = r.entries, form = r.form;
  const setForm = (form: string) => setR((x) => ({ ...x, form }));
  const [sel, setSel] = useState("");
  const [chart, setChart] = useState("");
  const [tab, setTab] = useState<"fields" | "transfusion" | "report">("fields");
  const [copied, setCopied] = useState("");
  if (!dict) return <><h1>Start Review</h1><div className="card">Load a REDCap data dictionary first (REDCap Configuration).</div></>;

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
  const issues = crossCheck(formFields, vals, []);
  const done = shown.filter((f) => e[f.variable]?.state).length;

  const fillJson = () => JSON.stringify(Object.fromEntries(shown.flatMap((f) => {
    const x = e[f.variable]; if (!x || !["POPULATED", "NOT_DOCUMENTED"].includes(x.state)) return [];
    const c = validateValue(f, x.value); return c.ok ? [[f.variable, { type: f.type, value: c.value }]] : [];
  })));
  const copy = async (t: string, what: string) => { await navigator.clipboard.writeText(t); setCopied(what); setTimeout(() => setCopied(""), 2000); };

  return (<>
    <div className="row" style={{ justifyContent: "space-between" }}>
      <h1 style={{ margin: 0 }}>Review: {r.id}</h1>
      <div className="row" style={{ margin: 0 }}>
        <label className="muted small">Study rules <input type="file" accept=".json" onChange={async (ev) => {
          const f = ev.target.files?.[0]; if (f) try { setStudy(JSON.parse(await f.text())); } catch { alert("Not valid study JSON"); } }} /></label>
        <select value={form} onChange={(ev) => setForm(ev.target.value)}>{dict.forms.map((f) => <option key={f}>{f}</option>)}</select>
      </div>
    </div>
    <p className="muted small">Study: {study.name}. {done}/{shown.length} fields resolved. Saved encrypted on this Mac as you type. Chart text is never saved.</p>
    <div className="tabs">{(["fields", "transfusion", "report"] as const).map((t) => <button key={t} className={t === tab ? "nav on" : "nav"} onClick={() => setTab(t)}>{t[0].toUpperCase() + t.slice(1)}</button>)}</div>

    {tab === "fields" && <div className="split">
      <div className="col">
        {shown.map((f) => <FieldRow key={f.variable} f={f} x={e[f.variable] ?? blank()} on={sel === f.variable}
          pick={() => setSel(f.variable)} upd={(p) => upd(f.variable, p)} study={study} />)}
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
          </div> : sel && <div className="muted small">No search strategy in study rules for this field yet.</div>}
        </div>
        <div className="card">
          <h2>Chart text</h2>
          <p className="muted small">Paste text copied from Epic. Kept in memory only.</p>
          <textarea value={chart} onChange={(ev) => setChart(ev.target.value)} rows={6} />
          <Hits text={chart} terms={strat?.terms ?? []} />
        </div>
      </div>
    </div>}

    {tab === "transfusion" && <Transfusion study={study} r={r} setR={setR} />}

    {tab === "report" && <Report fields={shown} e={e} issues={issues} copy={copy} copied={copied} fill={fillJson()} />}
  </>);
}

function FieldRow({ f, x, on, pick, upd, study }: { f: RedcapField; x: Entry; on: boolean; pick: () => void; upd: (p: Partial<Entry>) => void; study: Study }) {
  const chk = x.value ? validateValue(f, x.value) : null;
  const strat = study.fields.find((s) => s.variable === f.variable);
  const setState = (s: FieldState) => {
    if (s === "NOT_DOCUMENTED") {
      if (!strat) return alert("Study rules have no absence rule for this field. Use NOT FOUND.");
      const r = resolveAbsence(strat, x.searched.split(",").map((t) => t.trim()).filter(Boolean));
      if (r.state !== "NOT_DOCUMENTED") return alert(r.reason);
      return upd({ state: "NOT_DOCUMENTED", value: r.value ?? "" });
    }
    upd({ state: s, ...(s === "NOT_FOUND" ? { value: "" } : {}) });
  };
  return <div className={`field ${on ? "on" : ""} ${x.state}`} onClick={pick}>
    <div className="row" style={{ margin: 0 }}>
      <span className="mono">{f.variable}{f.required && <span className="req"> *</span>}</span>
      <span className="muted small" style={{ flex: 1 }}>{f.label}</span>
      {STATES.map((s) => <button key={s} className={`pill ${x.state === s ? "on" : ""}`} onClick={() => setState(s)}>{s.replace("_", " ").toLowerCase()}</button>)}
    </div>
    <div className="row" style={{ margin: "6px 0 0" }}>
      {f.choices.length && f.type !== "checkbox"
        ? <select value={x.value} onChange={(ev) => upd({ value: ev.target.value, state: x.state || "POPULATED" })}><option value="" />{f.choices.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}</select>
        : <input placeholder={f.type === "checkbox" ? `codes: ${f.choices.map((c) => `${c.code}=${c.label}`).join(", ")}` : f.validation || "value"} value={x.value} onChange={(ev) => upd({ value: ev.target.value, state: x.state || "POPULATED" })} />}
      <input placeholder="source (e.g. MAR)" value={x.source} onChange={(ev) => upd({ source: ev.target.value })} />
      <input placeholder="source time" value={x.time} onChange={(ev) => upd({ time: ev.target.value })} />
      <input placeholder="locations searched, comma sep" value={x.searched} onChange={(ev) => upd({ searched: ev.target.value })} />
    </div>
    <input className="wide" placeholder="evidence excerpt" value={x.excerpt} onChange={(ev) => upd({ excerpt: ev.target.value })} />
    {chk && !chk.ok && <div className="err small">{chk.error}</div>}
    {chk?.ok && chk.value !== x.value && <div className="muted small">Will enter as: {chk.value}</div>}
    {chk?.warnings.map((w) => <div key={w} className="warn">{w}</div>)}
    {x.state === "POPULATED" && !x.source && <div className="warn">No source recorded</div>}
  </div>;
}

function Hits({ text, terms }: { text: string; terms: string[] }) {
  if (!text || !terms.length) return null;
  const lines = text.split(/\r?\n/).map((l, i) => ({ l, i })).filter(({ l }) => terms.some((t) => l.toLowerCase().includes(t.toLowerCase())));
  return <div className="small" style={{ marginTop: 8 }}>{lines.length ? lines.slice(0, 50).map(({ l, i }) => <div key={i} className="hit"><span className="muted">L{i + 1}</span> {l}</div>) : <span className="muted">No lines match the search terms.</span>}</div>;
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
