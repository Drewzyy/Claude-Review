import { useState, ReactNode } from "react";
import { ConfirmButton } from "./ui";
import { saveTextFile } from "./core/files";
import { PHASES, STATUS, STEPS, Tracker, Project, Task, Parsed, newProject, parseUpdate, applyUpdate, importInto, daysBetween, ymd, uid } from "./core/tracker";

const tone = (v: string) => /Approved|Executed|Complete|Access Granted|Data Entry/.test(v) ? "ok" : /N\/A|Not Started/.test(v) ? "" : "wait";
function Rail({ phase, onPick, big }: { phase: number; onPick?: (n: number) => void; big?: boolean }) {
  return <div className={big ? "trail big" : "trail"}>{PHASES.map((ph, i) => <span key={ph} title={ph} onClick={onPick ? () => onPick(i + 1) : undefined}
    className={"tn " + (i + 1 < phase ? "done" : i + 1 === phase ? "cur" : "")}>{big ? ph : ""}</span>)}</div>;
}
const Pills = ({ p }: { p: Project }) => <div className="tpills">{(["irb", "dua", "redcap"] as const).map((k) =>
  <span key={k} className={"tpill " + tone(p[k])}>{k === "redcap" ? "REDCap" : k.toUpperCase()} · {p[k]}</span>)}</div>;

function TaskCol({ title, kind, t, setT, projects }: { title: string; kind: Task["kind"]; t: Tracker; setT: (f: (t: Tracker) => Tracker) => void; projects: Project[] }) {
  const [who, setWho] = useState(""), [what, setWhat] = useState(""), [date, setDate] = useState(ymd(new Date()));
  const today = ymd(new Date()), list = t.tasks.filter((k) => k.kind === kind).sort((a, b) => a.date.localeCompare(b.date));
  const pname = (id: string | null) => projects.find((p) => p.id === id)?.name ?? "";
  return <div className="card tcol"><h3>{title}</h3>
    {list.map((k) => { const d = daysBetween(k.date, today);
      return <div key={k.id} className={"trow " + (kind === "email" ? (d > 0 ? "late" : "") : d >= 14 ? "late" : d >= 7 ? "warn" : "")}>
        <input type="checkbox" title="Done" onChange={() => setT((x) => ({ ...x, tasks: x.tasks.filter((y) => y.id !== k.id) }))} />
        <div><b>{k.who}</b> {k.what}<div className="muted small">{pname(k.projectId)} · {kind === "email" ? (d > 0 ? `${d} days overdue` : d === 0 ? "today" : `due ${k.date}`) : `waiting ${d} days`}</div></div></div>; })}
    {!list.length && <div className="muted small">Nothing here.</div>}
    <div className="tadd"><input placeholder="Who" value={who} onChange={(e) => setWho(e.target.value)} /><input placeholder="What" value={what} onChange={(e) => setWhat(e.target.value)} />
      <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      <button disabled={!who} onClick={() => { setT((x) => ({ ...x, tasks: [...x.tasks, { id: uid(), projectId: null, who, what, date, kind }] })); setWho(""); setWhat(""); }}>Add</button></div>
  </div>;
}

export interface TrackerHooks { onApplied?: (p: Project, applied: string[]) => void; extra?: (p: Project) => ReactNode }
export function TrackerPage({ t, setT, studies, hooks = {} }: { t: Tracker; setT: (f: (t: Tracker) => Tracker) => void; studies: string[]; hooks?: TrackerHooks }) {
  const [open, setOpen] = useState<string>(""), [q, setQ] = useState(""), [newName, setNewName] = useState("");
  const create = () => { const name = newName.trim(); if (!name) return; const np = newProject({ name }); setT((x) => ({ ...x, projects: [np, ...x.projects] })); setNewName(""); setOpen(np.id); };
  const p = t.projects.find((x) => x.id === open);
  if (p) return <ProjectView p={p} t={t} setT={setT} back={() => setOpen("")} studies={studies} hooks={hooks} />;
  const shown = t.projects.filter((x) => (x.name + x.shortId + x.pi + x.leadCenter).toLowerCase().includes(q.toLowerCase())).sort((a, b) => b.updated.localeCompare(a.updated));
  return <><h1>Research Tracker</h1>
    <div className="row"><input placeholder="Search projects" value={q} onChange={(e) => setQ(e.target.value)} />
      <input placeholder="New project name" value={newName} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") create(); }} />
      <button className="primary" disabled={!newName.trim()} onClick={create}>New project</button></div>
    {!t.projects.length && <div className="card muted">No projects yet. Add one with New project, or import your old tracker in Settings (drag the file in).</div>}
    <div className="bubbles">{shown.map((x) => <div key={x.id} className="bubble" onClick={() => setOpen(x.id)}>
      <div className="btitle">{x.name}</div><div className="muted small">{[x.shortId, x.leadCenter, x.pi].filter(Boolean).join(" · ")}</div>
      <Rail phase={x.phase} /><div className="small">{PHASES[x.phase - 1]}</div><Pills p={x} />
      {x.log[0] && <div className="muted small clip">Last: {x.log[0].text}</div>}</div>)}</div>
    <div className="tcols"><TaskCol title="Must email" kind="email" t={t} setT={setT} projects={t.projects} /><TaskCol title="Waiting on" kind="waiting" t={t} setT={setT} projects={t.projects} /></div>
  </>;
}

function ProjectView({ p, t, setT, back, studies, hooks }: { p: Project; t: Tracker; setT: (f: (t: Tracker) => Tracker) => void; back: () => void; studies: string[]; hooks: TrackerHooks }) {
  const [text, setText] = useState(""), [parsed, setParsed] = useState<Parsed | null>(null);
  const [pc, setPc] = useState<boolean[]>([]), [pt, setPt] = useState<boolean[]>([]), [pd, setPd] = useState(true);
  const edit = (f: Partial<Project>) => setT((x) => ({ ...x, projects: x.projects.map((y) => y.id === p.id ? { ...y, ...f, updated: new Date().toISOString() } : y) }));
  const [fromDocs, setFromDocs] = useState<string[]>([]);
  const unread = (p.docs ?? []).filter((d) => !d.reviewed);
  const readText = (tx: string) => { const r = parseUpdate(tx, p); setParsed(r); setPc(r.changes.map((c) => !c.backward)); setPt(r.tasks.map(() => true)); setPd(true); };
  const read = () => { setFromDocs([]); readText(text); };
  const readDocs = () => { const tx = unread.map((d) => d.text).join("\n\n"); setText(tx.slice(0, 20000)); setFromDocs(unread.map((d) => d.id)); readText(tx); };
  const apply = () => {
    if (!parsed) return;
    const applied = parsed.changes.filter((_, i) => pc[i]).map((c) => `${c.label}: ${c.from || "(blank)"} → ${c.to}`);
    const note = fromDocs.length ? `Read ${fromDocs.length} new item(s): ${unread.map((d) => d.name).join(", ").slice(0, 300)}` : text;
    setT((x) => { const y = applyUpdate(x, p.id, note, parsed, { changes: pc, tasks: pt, done: pd });
      return fromDocs.length ? { ...y, projects: y.projects.map((q) => q.id === p.id ? { ...q, docs: (q.docs ?? []).map((d) => fromDocs.includes(d.id) ? { ...d, reviewed: true } : d) } : q) } : y; });
    hooks.onApplied?.(p, applied); setText(""); setParsed(null); setFromDocs([]);
  };
  const steps = STEPS[PHASES[p.phase - 1]] ?? [];
  const F = (k: keyof Project, label: string) => <label className="tf">{label}<input value={String(p[k] ?? "")} onChange={(e) => edit({ [k]: e.target.value })} /></label>;
  const S = (k: "irb" | "dua" | "redcap", label: string) => <label className="tf">{label}<select value={p[k]} onChange={(e) => edit({ [k]: e.target.value })}>{STATUS[k].map((o) => <option key={o}>{o}</option>)}</select></label>;
  return <>
    <button className="pill" onClick={back}>All projects</button>
    {unread.length > 0 && !parsed && <div className="card row"><b>{unread.length} new item(s) for this project</b> <span className="muted small">{unread.map((d) => d.name).join(", ").slice(0, 160)}</span>
      <button className="primary" onClick={readDocs}>Read them</button></div>}
    <div className="card tupdate"><h3>Update</h3>
      <textarea rows={3} value={text} placeholder="Type or dictate what happened, e.g. IRB approved today. Need to email Dr. Lee about the DUA by Friday."
        onChange={(e) => { setText(e.target.value); setParsed(null); }} />
      <div className="muted small">To dictate, click in the box and press your Dictation shortcut (set in System Settings &gt; Keyboard &gt; Dictation). On Apple Silicon it runs on your Mac.</div>
      <div className="row"><button className="primary" disabled={!text.trim()} onClick={read}>Read update</button></div>
      {parsed && <div className="tprev"><b>What I understood</b> <span className="muted small">(keyword matching on this Mac. Check before applying.)</span>
        {parsed.changes.map((c, i) => <label key={i} className="trow"><input type="checkbox" checked={pc[i]} onChange={(e) => setPc(pc.map((v, j) => j === i ? e.target.checked : v))} />
          {c.label}: {c.from || "(blank)"} → <b>{c.to}</b>{c.backward && <span className="err small"> step backward</span>}</label>)}
        {parsed.tasks.map((k, i) => <label key={"t" + i} className="trow"><input type="checkbox" checked={pt[i]} onChange={(e) => setPt(pt.map((v, j) => j === i ? e.target.checked : v))} />
          {k.kind === "email" ? "Must email" : "Waiting on"} <b>{k.who}</b>: {k.what} ({k.date})</label>)}
        {!!parsed.doneTasks.length && <label className="trow"><input type="checkbox" checked={pd} onChange={(e) => setPd(e.target.checked)} />Clear open items for {parsed.doneTasks.join(", ")}</label>}
        {!parsed.changes.length && !parsed.tasks.length && !parsed.doneTasks.length && <div className="muted small">No field changes found. It will still be saved as a note.</div>}
        <div className="row"><button className="primary" onClick={apply}>Apply</button><button onClick={() => setParsed(null)}>Cancel</button></div></div>}
    </div>
    <h1>{p.name}</h1>
    <Rail big phase={p.phase} onPick={(n) => edit({ phase: n })} />
    <div className="tgrid card">{F("name", "Name")}{F("shortId", "Study number")}{F("pi", "PI")}{F("leadCenter", "Lead center")}{F("role", "Role")}
      {S("irb", "IRB")}{S("dua", "DUA")}{S("redcap", "REDCap")}
      <label className="tf">ChartPilot study<select value={p.chartpilotStudy ?? ""} onChange={(e) => edit({ chartpilotStudy: e.target.value || undefined })}><option value="">None</option>{studies.map((s) => <option key={s}>{s}</option>)}</select></label></div>
    <div className="card"><h3>Steps for {PHASES[p.phase - 1]}</h3>
      {steps.map((s) => <label key={s} className="trow"><input type="checkbox" checked={!!p.steps[s]} onChange={(e) => edit({ steps: { ...p.steps, [s]: e.target.checked } })} />{s}</label>)}
      {steps.length > 0 && steps.every((s) => p.steps[s]) && p.phase < 10 && <button className="primary" onClick={() => edit({ phase: p.phase + 1 })}>Move to {PHASES[p.phase]}</button>}</div>
    <div className="tcols"><div className="card"><h3>Open items</h3>{t.tasks.filter((k) => k.projectId === p.id).map((k) => <div key={k.id} className="trow">
      <input type="checkbox" title="Done" onChange={() => setT((x) => ({ ...x, tasks: x.tasks.filter((y) => y.id !== k.id) }))} />{k.kind === "email" ? "Email" : "Waiting on"} <b>{k.who}</b> {k.what} ({k.date})</div>)}
      {!t.tasks.some((k) => k.projectId === p.id) && <div className="muted small">None.</div>}</div>
      <div className="card"><h3>Notes</h3><textarea rows={6} value={p.notes} onChange={(e) => edit({ notes: e.target.value })} /></div></div>
    {hooks.extra?.(p)}
    <div className="card"><h3>History</h3>{p.log.map((l, i) => <div key={i} className="small tlog"><span className="muted">{new Date(l.t).toLocaleString()}</span> {l.text}{l.applied.length > 0 && <div className="muted">{l.applied.join("; ")}</div>}</div>)}
      {!p.log.length && <div className="muted small">No updates yet.</div>}</div>
    <ConfirmButton className="danger" armedLabel={`Delete ${p.name}? Click to confirm`} onConfirm={() => { setT((x) => ({ projects: x.projects.filter((y) => y.id !== p.id), tasks: x.tasks.filter((k) => k.projectId !== p.id) })); back(); }}>Delete project</ConfirmButton>
  </>;
}

export function TrackerImport({ t, setT }: { t: Tracker; setT: (f: (t: Tracker) => Tracker) => void }) {
  const [msg, setMsg] = useState(""), [over, setOver] = useState(false);
  const take = async (files: FileList | null) => {
    if (!files?.length) return; const out: string[] = []; let cur = t;
    for (const f of [...files]) { try { const r = importInto(cur, f.name, await f.text()); cur = r.tracker; out.push(`${f.name}: ${r.added} added, ${r.merged} updated. ${r.note}`); } catch (e) { out.push(`${f.name}: ${(e as Error).message}`); } }
    setT(() => cur); setMsg(out.join("\n"));
  };
  const exportJson = async () => { try { const path = await saveTextFile(`research-tracker-${ymd(new Date())}.json`, JSON.stringify(t, null, 1)); if (path) setMsg(`Saved backup to ${path}`); } catch (e) { setMsg(`Could not save: ${(e as Error).message}`); } };
  return <div className="card"><h3>Research Tracker import</h3>
    <div className={"drop" + (over ? " over" : "")} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files); }}>
      Drop a file here: your old tracker's backup (.json), its saved page (.html), or a text file of notes (first line is the project name).
      <div><label className="pill">Choose file<input type="file" hidden multiple accept=".json,.html,.htm,.txt,.md" onChange={(e) => take(e.target.files)} /></label></div></div>
    {msg && <pre className="small">{msg}</pre>}
    <div className="row"><button onClick={exportJson} disabled={!t.projects.length}>Export backup (.json)</button><span className="muted small">{t.projects.length} projects saved</span></div>
  </div>;
}
