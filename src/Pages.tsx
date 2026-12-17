import { useState } from "react";
import { Dictionary } from "./core/redcap";
import { RuleSet, approve, rollback, isLearned } from "./core/learning";
import { parseRegistry, findRow, previewChanges, applyChanges, serialize, verifySaved, suggestMap, guessColumns, Registry, Change } from "./core/registry";
import { validateValue } from "./core/validate";
import { Study, pretty, cleanLabel } from "./core/study";
import type { ReviewState } from "./Review";

const tauri = () => "__TAURI_INTERNALS__" in window;
const invoke = async <T,>(cmd: string, args: object) => (await import("@tauri-apps/api/core")).invoke<T>(cmd, args as Record<string, unknown>);
const pick = async (directory: boolean) => (await import("@tauri-apps/plugin-dialog")).open({ directory, multiple: false, filters: directory ? undefined : [{ name: "Spreadsheet", extensions: ["csv", "tsv", "txt", "xlsx", "xls"] }] }) as Promise<string | null>;

export function Training({ rules, setRules, reviews, dict }: { rules: RuleSet; setRules: (r: RuleSet) => void; reviews: ReviewState[]; dict: Dictionary | null }) {
  // a practice patient counts once most of its form is resolved
  const done = reviews.filter((r) => { const n = Object.values(r.entries).filter((e) => e.state).length; return n >= 3; });
  const vars = dict?.fields.filter((f) => !["descriptive", "calc", "file", "sql"].includes(f.type)) ?? [];
  const summary = vars.map((f) => {
    const rs = rules.rules.filter((r) => r.variable === f.variable);
    const seen = done.filter((r) => r.entries[f.variable]?.state).length;
    const manual = done.filter((r) => r.entries[f.variable]?.state && !r.entries[f.variable]?.excerpt).length;
    const status = rs.some((r) => isLearned(r)) ? "learned" : seen && manual === seen ? "entered by hand every time" : rs.length ? "needs more examples" : seen ? "no location recorded" : "not seen yet";
    return { v: f.variable, status, seen };
  });
  const byVar = [...new Set(rules.rules.map((r) => r.variable))];
  const learned = rules.rules.filter((r) => isLearned(r)).length;
  return <><h1>Training Center</h1>
    <div className="card small">
      ChartPilot learns where you find each field. In Review, type where you are in Epic, then click <b>Use</b> on a suggestion: that place is recorded.
      Approve a place to have it shown first next time. A place counts as learned after you approve it and it works on at least 3 patients with few corrections.
      Only locations and search words are stored, never patient answers.
    </div>
    <div className="card">
      <h2>Practice patients: {Math.min(done.length, 10)} of 10</h2>
      <div className="bar"><div style={{ width: `${Math.min(done.length, 10) * 10}%` }} /></div>
      <p className="muted small">Ten is a starting point, not proof of reliability. Keep checking suggestions after training.</p>
      {done.length >= 1 && <details open={done.length >= 10}><summary className="small">Summary by field</summary>
        <table><tbody>{summary.map((x) => <tr key={x.v}><td className="mono">{x.v}</td><td className={x.status === "learned" ? "ok" : x.status === "not seen yet" ? "muted" : "warn"}>{x.status}</td><td className="muted small">in {x.seen} patient(s)</td></tr>)}</tbody></table></details>}
    </div>
    <div className="stats"><div className="stat"><div className="k">Fields with a known place</div><div className="v">{byVar.length}</div></div>
      <div className="stat"><div className="k">Places learned</div><div className="v">{learned}</div></div>
      <div className="stat"><div className="k">Waiting for approval</div><div className="v">{rules.rules.filter((r) => !r.approved).length}</div></div>
      <div className="stat"><div className="k">Rule version</div><div className="v">{rules.version}</div></div></div>
    <table><thead><tr><th>Field</th><th>Where</th><th>Search word</th><th>Found</th><th>Last used</th><th>Status</th><th></th></tr></thead><tbody>
      {rules.rules.map((r) => <tr key={r.variable + r.location}>
        <td title={r.variable}>{pretty(r.variable)}</td><td>{r.location}</td><td>{r.terms.join(", ")}</td><td>{r.stats.success}</td>
        <td className="muted small">{r.stats.lastUsed ? new Date(r.stats.lastUsed).toLocaleDateString() : ""}</td>
        <td>{isLearned(r) ? <span className="ok">learned</span> : r.approved ? "approved, needs more patients" : "suggested"}</td>
        <td>{!r.approved && <button className="pill" onClick={() => setRules(approve(rules, r.variable, r.location))}>Approve</button>}
          <button className="pill" onClick={() => setRules({ ...rules, version: rules.version + 1, history: [...rules.history, { version: rules.version, rules: rules.rules, note: "remove" }], rules: rules.rules.filter((x) => x !== r) })}>Remove</button></td>
      </tr>)}
    </tbody></table>
    {rules.history.length > 0 && <div className="card"><h2>Undo</h2>
      {rules.history.slice(-5).reverse().map((h) => <div key={h.version} className="row small" style={{ margin: "2px 0" }}>
        <span className="muted">v{h.version}: before "{h.note || "change"}"</span>
        <button className="pill" onClick={() => setRules(rollback(rules, h.version))}>Go back to this</button></div>)}
    </div>}
  </>;
}

export function Activity({ items }: { items: { t: string; what: string }[] }) {
  return <><h1>Activity History</h1><p className="muted small">Local only. Records actions, not patient data.</p>
    <table><tbody>{[...items].reverse().map((a, i) => <tr key={i}><td className="muted small" style={{ width: 180 }}>{new Date(a.t).toLocaleString()}</td><td>{a.what}</td></tr>)}</tbody></table></>;
}

export interface RegCfg { path: string; idCol: string; map: Record<string, string>; mrnCol?: string; dateCol?: string } // column -> REDCap variable
export function RegistryPage({ dict, reviews, cfg, setCfg, log }: { dict: Dictionary | null; reviews: ReviewState[]; cfg: RegCfg; setCfg: (c: RegCfg) => void; log: (w: string) => void }) {
  const [reg, setReg] = useState<Registry | null>(null), [err, setErr] = useState(""), [msg, setMsg] = useState("");
  const [rid, setRid] = useState(""), [prev, setPrev] = useState<{ row: number; changes: Change[]; errors: string[] } | null>(null);
  const [allowId, setAllowId] = useState(false);
  const isX = (p: string) => /\.xlsx?$/i.test(p);
  const readAny = async (path: string) => {
    if (!isX(path)) return invoke<string>("read_text", { path });
    const X = await import("xlsx"); const wb = X.read(await invoke<string>("read_b64", { path }), { type: "base64" });
    return X.utils.sheet_to_csv(wb.Sheets[wb.SheetNames[0]], { blankrows: false });
  };
  const load = async (path = cfg.path) => {
    try {
      setErr(""); const r = parseRegistry(await readAny(path), isX(path) ? "," : undefined); setReg(r);
      // Auto-detect the key columns and propose mappings so nothing has to be picked by hand. You can still change any of it.
      const g = guessColumns(r.headers);
      const next = { ...cfg, path, idCol: cfg.idCol || g.idCol || (r.headers.find((h) => h.trim()) ?? ""), mrnCol: cfg.mrnCol ?? (g.mrnCol || undefined), dateCol: cfg.dateCol ?? (g.dateCol || undefined) };
      if (dict && Object.keys(next.map).length === 0) next.map = suggestMap(r.headers, dict.fields, {}, next.idCol);
      setCfg(next);
      // A registry with no study-ID column is keyed by MRN. Turn on identifier matching so lookups
      // work, and say so, instead of leaving the user with silent "no row found" errors.
      const keyedByMrn = /mrn|dob|birth/i.test(next.idCol);
      if (keyedByMrn) setAllowId(true);
      const guessed = [g.mrnCol && "MRN", g.dateCol && "encounter date", Object.keys(next.map).length && `${Object.keys(next.map).length} columns`].filter(Boolean);
      const base = guessed.length ? `Auto-detected ${guessed.join(", ")} from the headers. ` : "";
      const mrnNote = keyedByMrn ? `This registry has no study-ID column, so patients are looked up by MRN (${next.idCol}), which is already approved below. ` : "";
      if (base || mrnNote) setMsg(`${base}${mrnNote}Check each one below. Nothing is written to your registry file until you preview and save per patient.`);
    } catch (e) { setErr(String(e)); }
  };
  if (!tauri()) return <><h1>Patient Registry</h1><div className="card">Works in the installed Mac app.</div></>;
  const build = () => {
    if (!reg || !dict) return;
    const f = findRow(reg, cfg.idCol, rid, allowId); if ("error" in f) { setErr(f.error); setPrev(null); return; }
    const rv = reviews.find((r) => r.id === rid); if (!rv) { setErr(`No review for ${rid} in this study`); return; }
    const updates: Record<string, string> = {};
    for (const [col, v] of Object.entries(cfg.map)) {
      const x = rv.entries[v], fd = dict.fields.find((d) => d.variable === v);
      if (!x || !fd || !["POPULATED", "NOT_DOCUMENTED"].includes(x.state)) continue;
      const c = validateValue(fd, x.value); if (c.ok) updates[col] = c.value!;
    }
    setErr(""); setPrev({ row: f.index, ...previewChanges(reg, f.index, updates, Object.keys(cfg.map)) });
  };
  const save = async () => {
    if (!reg || !prev) return;
    const next = applyChanges(reg, prev.row, prev.changes), text = serialize(next);
    try {
      let bak = "", target = cfg.path, newPath = "";
      if (isX(cfg.path)) { // never rewrite the original workbook: formatting and formulas would be lost
        const X = await import("xlsx"), ws = X.utils.aoa_to_sheet([next.headers, ...next.rows]), wb = X.utils.book_new();
        X.utils.book_append_sheet(wb, ws, "Registry");
        const d = new Date(), stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}${String(d.getSeconds()).padStart(2, "0")}`;
        // Strip any existing "(ChartPilot ...)" so repeated saves don't nest the name. Each save is a
        // full snapshot of the accumulated registry in a new file; the original is never touched.
        const base = cfg.path.replace(/ \(ChartPilot[^)]*\)(?=\.xlsx?$)/i, "");
        target = base.replace(/\.xlsx?$/i, ` (ChartPilot ${stamp}).xlsx`);
        newPath = target;
        await invoke("write_b64", { path: target, data: X.write(wb, { type: "base64", bookType: "xlsx" }) });
        bak = "original left unchanged";
      } else bak = await invoke<string>("write_text", { path: cfg.path, content: text, backup: true });
      const problems = verifySaved(reg, await readAny(target), prev.row, prev.changes);
      if (problems.length) setErr(`Saved file does not match: ${problems.join("; ")}. ${bak}`);
      else {
        // Point the active file at the newest copy so reopening later continues from your updated
        // data, not the untouched original. The original keeps its formatting; the copy does not.
        if (newPath) setCfg({ ...cfg, path: newPath });
        setMsg(isX(cfg.path) ? `Saved and verified as a new file: ${target}. This copy is now the one ChartPilot keeps updating; your original workbook was not changed.` : `Saved and verified. Backup: ${bak || "none (new file)"}`);
        log(`Registry updated (${prev.changes.filter((c) => c.kind === "fill").length} cells)`); setReg(next); setPrev(null);
      }
    } catch (e) { setErr(String(e)); }
  };
  return <><h1>Patient Registry</h1>
    <div className="card row">
      <button className="primary" onClick={async () => { const p = await pick(false); if (p) load(p); }}>Choose registry file</button>
      <span className="muted small">{cfg.path || "CSV, TSV or Excel. Excel updates are saved as a new copy so your original keeps its formatting."}</span>
      {cfg.path && !reg && <button className="pill" onClick={() => load()}>Reopen</button>}
    </div>
    {err && <div className="card err">{err}</div>}{msg && <div className="card ok">{msg}</div>}
    {reg && dict && <>
      <div className="card">
        <div className="row"><span>Match rows by</span><select value={cfg.idCol} onChange={(e) => setCfg({ ...cfg, idCol: e.target.value })}>{reg.headers.map((h) => <option key={h}>{h}</option>)}</select>
          {/mrn|dob|birth/i.test(cfg.idCol) && <label className="warn small"><input type="checkbox" checked={allowId} onChange={() => setAllowId(!allowId)} /> I approve matching on this identifier</label>}</div>
        <div className="row"><span className="small">For opening charts in Epic:</span>
          <span className="small">MRN column</span><select value={cfg.mrnCol ?? ""} onChange={(e) => setCfg({ ...cfg, mrnCol: e.target.value || undefined })}><option value="">(none)</option>{reg.headers.map((h) => <option key={h}>{h}</option>)}</select>
          <span className="small">Encounter date</span><select value={cfg.dateCol ?? ""} onChange={(e) => setCfg({ ...cfg, dateCol: e.target.value || undefined })}><option value="">(none)</option>{reg.headers.map((h) => <option key={h}>{h}</option>)}</select>
          <span className="muted small">ChartPilot uses these to open the right patient and encounter. They are never written back.</span></div>
        <h2>Which REDCap field fills each column</h2>
        <div className="row" style={{ margin: "4px 0" }}>
          <button className="pill" onClick={() => {
            const s = suggestMap(reg.headers, dict.fields, cfg.map, cfg.idCol);
            const n = Object.keys(s).length;
            setCfg({ ...cfg, map: { ...s, ...cfg.map } }); // never override what you already chose
            setMsg(n ? `Suggested ${n} match${n === 1 ? "" : "es"}. Check each one before saving.` : "No new matches to suggest. Columns you already mapped were left alone.");
          }}>Suggest matches</button>
          <span className="muted small">Proposes a field for each unmapped column by name. Always review before you save.</span>
        </div>
        <p className="muted small">Only mapped columns are ever written. Existing values are never overwritten.</p>
        <table><tbody>{reg.headers.filter((h) => h !== cfg.idCol).map((h) => <tr key={h}><td>{h}</td><td>
          <select value={cfg.map[h] ?? ""} onChange={(e) => { const map = { ...cfg.map }; if (e.target.value) map[h] = e.target.value; else delete map[h]; setCfg({ ...cfg, map }); }}>
            <option value="">(do not write)</option>{dict.fields.map((f) => <option key={f.variable} value={f.variable}>{f.label ? `${pretty(f.variable)}: ${cleanLabel(f.label).slice(0, 60)}` : pretty(f.variable)}</option>)}</select></td></tr>)}</tbody></table>
      </div>
      <div className="card row">
        <select value={rid} onChange={(e) => setRid(e.target.value)}><option value="">Pick a review</option>{reviews.map((r) => <option key={r.id}>{r.id}</option>)}</select>
        <button className="primary" disabled={!rid} onClick={build}>Preview changes</button>
      </div>
      {prev && <div className="card">
        <table><thead><tr><th>Column</th><th>Now</th><th>New</th><th></th></tr></thead><tbody>
          {prev.changes.map((c) => <tr key={c.column}><td>{c.column}</td><td>{c.from}</td><td>{c.to}</td>
            <td className={c.kind === "fill" ? "ok" : c.kind === "mismatch" ? "warn" : "muted"}>{c.kind === "fill" ? "will fill" : c.kind === "mismatch" ? "different, not changed" : "same"}</td></tr>)}
        </tbody></table>
        {prev.errors.map((e) => <div key={e} className="warn small">{e}</div>)}
        <button className="primary" disabled={!prev.changes.some((c) => c.kind === "fill")} onClick={save}>Back up and save</button>
      </div>}
    </>}
  </>;
}

export function Obsidian({ study, name, rules, vaultPath, setVaultPath, log }: { study: Study; name: string; rules: RuleSet; vaultPath: string; setVaultPath: (p: string) => void; log: (w: string) => void }) {
  const [msg, setMsg] = useState("");
  if (!tauri()) return <><h1>Obsidian Integration</h1><div className="card">Works in the installed Mac app.</div></>;
  const exportAll = async () => {
    const base = `${vaultPath}/ChartPilot`, sd = `${base}/Studies/${name.replace(/[\\/:]/g, "-")}`, files: [string, string][] = [];
    files.push([`${base}/Dashboard.md`, `# ChartPilot\n\nGenerated procedures only. No patient data.\n\n- [[Studies/${name}/Study-Rules]]\n`]);
    files.push([`${sd}/Study-Rules.md`, `# ${name} study rules\n\n${study.protocolNote}\n\nSource ranking: ${study.sourceRank.join(" > ")}\n`]);
    const vars = [...new Set([...study.fields.map((f) => f.variable), ...rules.rules.map((r) => r.variable)])];
    for (const v of vars) {
      const s = study.fields.find((f) => f.variable === v), rs = rules.rules.filter((r) => r.variable === v);
      files.push([`${sd}/Variable-Lookup/${v}.md`, [`# ${v}`, "",
        s ? `Primary location: ${s.primary.join(", ")}\nAlternative locations: ${s.secondary.join(", ")}\nSearch terms: ${s.terms.join(", ")}${s.window ? `\nTime rule: ${s.window.startMin} to ${s.window.endMin} min from ${s.window.anchor}` : ""}${s.verify ? `\nVerification: ${s.verify.join("; ")}` : ""}` : "",
        rs.length ? `\n## Learned locations\n${rs.map((r) => `- ${r.location} (${r.approved ? "approved" : "suggested"}, found ${r.stats.success}x, failed ${r.stats.fail}x, corrected ${r.stats.corrected}x)${r.terms.length ? ` terms: ${r.terms.join(", ")}` : ""}`).join("\n")}` : ""].join("\n")]);
    }
    files.push([`${sd}/Version-History/rules-v${rules.version}.md`, `# Rule version ${rules.version}\n\n${rules.history.map((h) => `- v${h.version}: ${h.note}`).join("\n")}\n`]);
    try { for (const [p, c] of files) await invoke("write_text", { path: p, content: c, backup: false }); setMsg(`Wrote ${files.length} notes to ${base}`); log(`Obsidian export (${files.length} notes)`); }
    catch (e) { setMsg(`Export failed: ${e}`); }
  };
  return <><h1>Obsidian Integration</h1>
    <div className="card small">Exports study rules and learned search locations as notes in your Obsidian vault. Never exports patient names, MRNs, dates of birth, values or screenshots.</div>
    <div className="card row">
      <button className="primary" onClick={async () => { const p = await pick(true); if (p) setVaultPath(p); }}>Choose vault folder</button>
      <span className="muted small">{vaultPath || "No vault chosen"}</span>
      {vaultPath && <button className="primary" onClick={exportAll}>Export now</button>}
    </div>
    {msg && <div className="card">{msg}</div>}
  </>;
}
