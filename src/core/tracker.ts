// Research project tracker: data model, keyword update engine, import. Local only, no AI service.
export const PHASES = ["Assignment", "Presubmission", "IRB Review", "Compliance", "DUA", "Data Collection", "Analysis", "Abstract", "Manuscript", "Presentation"];
export const STATUS = {
  irb: ["Not Started", "Presubmission", "Submitted", "Approved"],
  dua: ["N/A", "Not Started", "Drafting", "Sent to Lead Center", "Pending Signature", "Executed"],
  redcap: ["N/A", "Not Started", "Pending", "Access Granted", "Data Entry", "Complete"],
} as const;
export const STEPS: Record<string, string[]> = {
  Assignment: ["Confirm role and PI", "Get protocol"],
  Presubmission: ["Draft IRB application", "PI review of application"],
  "IRB Review": ["IRB submitted", "Respond to IRB comments", "Approval letter received"],
  Compliance: ["Training (CITI) current", "Approval sent to lead center"],
  DUA: ["DUA drafted", "DUA sent", "DUA fully executed"],
  "Data Collection": ["REDCap access", "Forms loaded in ChartPilot", "Chart review started", "Data entry complete"],
  Analysis: ["Data cleaned", "Analysis complete"],
  Abstract: ["Abstract drafted", "Abstract submitted", "Decision received"],
  Manuscript: ["Draft written", "Co-author review", "Submitted to journal"],
  Presentation: ["Slides or poster ready", "Presented"],
};
export interface LogEntry { t: string; text: string; applied: string[] }
export interface Project {
  id: string; name: string; shortId: string; leadCenter: string; pi: string; role: string;
  phase: number; irb: string; dua: string; redcap: string; notes: string; updated: string;
  steps: Record<string, boolean>; log: LogEntry[]; chartpilotStudy?: string; docs?: ProjectDoc[];
}
/** Something absorbed into a project: an email, file or pasted note. reviewed = its update was read into the project. */
export interface ProjectDoc { id: string; name: string; kind: string; text: string; added: string; reviewed?: boolean; source?: string }
export interface Task { id: string; projectId: string | null; who: string; what: string; date: string; kind: "email" | "waiting" } // date: YYYY-MM-DD local
export interface Tracker { projects: Project[]; tasks: Task[] }
export const emptyTracker = (): Tracker => ({ projects: [], tasks: [] });
export const uid = () => "p" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
export const newProject = (p: Partial<Project> = {}): Project => ({ id: uid(), name: "", shortId: "", leadCenter: "", pi: "", role: "Contributing", phase: 1, irb: "Not Started", dua: "N/A", redcap: "N/A", notes: "", updated: new Date().toISOString(), steps: {}, log: [], ...p });

// ---------- dates (local, never new Date("YYYY-MM-DD")) ----------
const p2 = (n: number) => String(n).padStart(2, "0");
export const ymd = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
export const fromYmd = (s: string) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
export const daysBetween = (a: string, b: string) => Math.round((fromYmd(b).getTime() - fromYmd(a).getTime()) / 86400000);
const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
export function parseDue(text: string, today: Date): string | null {
  const t = text.toLowerCase(), add = (n: number) => { const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + n); return ymd(d); };
  if (/\btoday\b|\btonight\b|\basap\b/.test(t)) return add(0);
  if (/\btomorrow\b/.test(t)) return add(1);
  if (/\bnext week\b/.test(t)) return add(7);
  if (/\bend of (the )?week\b/.test(t)) return add((5 - today.getDay() + 7) % 7);
  const dn = DAYS.findIndex((d) => new RegExp(`\\b${d}\\b`).test(t));
  if (dn >= 0) return add(((dn - today.getDay() + 7) % 7) || 7);
  let m = t.match(/\b(\d{4})-(\d{2})-(\d{2})\b/); if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = t.match(/\b(?:by|before|on|due|deadline:?|submit by)\s+(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/) ?? t.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/);
  const mk = (mo: number, d: number, y?: number) => { let yr = y ?? today.getFullYear(); if (y == null && new Date(yr, mo - 1, d) < new Date(today.getFullYear(), today.getMonth(), today.getDate())) yr++; return `${yr}-${p2(mo)}-${p2(d)}`; };
  if (m) { const y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : undefined; if (+m[1] >= 1 && +m[1] <= 12 && +m[2] >= 1 && +m[2] <= 31) return mk(+m[1], +m[2], y); }
  m = t.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)(?:uary|ruary|ch|il|e|y|ust|tember|ober|ember)?\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b/);
  if (m) return mk(MONTHS.indexOf(m[1]) + 1, +m[2]);
  return null;
}

// ---------- update engine ----------
export interface Change { field: keyof Project | "step"; label: string; from: string; to: string; backward: boolean; value: string | number }
export interface Parsed { changes: Change[]; tasks: Omit<Task, "id">[]; doneTasks: string[]; understood: string[] }
const NEG = /\b(not|no|never|haven'?t|hasn'?t|isn'?t|wasn'?t|didn'?t|don'?t|doesn'?t|still waiting|waiting (on|for)|awaiting|pending|yet|hopefully|might|maybe|should|will|once|until|need(s)? to|plan(ning)? to|going to)\b/i;
const sentences = (t: string) => t.split(/(?<!\b(?:Dr|Mr|Ms|Mrs|Prof|St)\.)(?<=[.!?;\n])\s+|\n+|\s+(?:and then|also|then)\s+/i).map((s) => s.trim()).filter(Boolean);
const name = (s: string) => s.replace(/^(dr\.?|ms\.?|mr\.?|mrs\.?)\s+/i, (x) => x.replace(/\.?\s+$/, ". ").replace(/^./, (c) => c.toUpperCase())).replace(/\s+(to|for|about|re|regarding|on|with|by|and|the)$/i, "").trim();

export function parseUpdate(text: string, p: Project, today = new Date()): Parsed {
  const changes: Change[] = [], tasks: Omit<Task, "id">[] = [], doneTasks: string[] = [], understood: string[] = [];
  const set = (field: "irb" | "dua" | "redcap", to: string, why: string) => {
    if (changes.some((c) => c.field === field)) return;
    const opts = STATUS[field] as readonly string[], from = p[field];
    if (from === to) return;
    changes.push({ field, label: field === "irb" ? "IRB" : field === "dua" ? "DUA" : "REDCap", from, to, value: to, backward: opts.indexOf(to) < opts.indexOf(from) && to !== "N/A" });
    understood.push(why);
  };
  let phase = p.phase;
  const bump = (n: number, why: string) => { if (n > phase) { phase = n; understood.push(why); } };
  for (const s of sentences(text)) {
    const l = s.toLowerCase(), neg = NEG.test(l);
    // tasks first: these sentences are about future actions
    let m = s.match(/\b(?:need to|have to|must|should|gotta|remind me to|to-?do:?)\s+(?:e-?mail|message|reach out to|follow up with|contact)\s+(dr\.?\s+[a-z]+|[a-z]+(?:\s+[a-z]+)?)\s*(?:about|re:?|regarding|to|for|with)?\s*(.*)$/i);
    if (m) { const due = parseDue(s, today) ?? ymd(today); tasks.push({ projectId: p.id, kind: "email", who: name(m[1]), what: (m[2] || s).replace(/\s*\b(by|before|on)\b.*$/i, "").trim() || s, date: due }); understood.push(`Reminder to email ${name(m[1])}`); continue; }
    m = s.match(/\b(?:waiting|still waiting|awaiting)\s+(?:on|for)\s+(dr\.?\s+[a-z]+|[a-z]+(?:\s+[a-z]+)??)(?:\s+(?:to\s+)?(?:send|return|sign|reply|respond|get back|for|on)\s*(.*))?[.!?]?\s*$/i);
    if (m && !/^(irb|dua|redcap|the|a|an)$/i.test(m[1].split(" ")[0])) { const who = name(m[1]); if (!tasks.some((k) => k.kind === "waiting" && k.who === who)) { tasks.push({ projectId: p.id, kind: "waiting", who, what: (m[2] ?? "").trim() || s, date: ymd(today) }); understood.push(`Waiting on ${who}`); } }
    m = s.match(/\b(?:e-?mailed|messaged|heard back from|got (?:a )?(?:reply|response) from|followed up with)\s+(dr\.?\s+[a-z]+|[a-z]+)/i);
    if (m && !/\b(not|haven'?t|didn'?t)\b/i.test(l)) { doneTasks.push(name(m[1]).toLowerCase()); understood.push(`Done with ${name(m[1])}`); }
    // statuses (blocked by negation / future tense)
    if (/\birb\b/.test(l)) {
      if (/\bapprov/.test(l) && !neg) set("irb", "Approved", "IRB approved");
      else if (/\bsubmit/.test(l) && !/\b(not|haven'?t|didn'?t|need|will|going)\b/.test(l)) set("irb", "Submitted", "IRB submitted");
      else if (/pre-?submission|drafting (the )?irb|working on (the )?irb/.test(l)) set("irb", "Presubmission", "IRB in presubmission");
    }
    if (/\bdua\b|data use agreement/.test(l)) {
      if (/\b(fully )?(executed|signed|finalized)\b/.test(l) && !/pending|waiting|awaiting|not|yet|need/.test(l)) set("dua", "Executed", "DUA executed");
      else if (/pending (full )?(signature|execution)|waiting (on|for) (the )?signature|awaiting signature|out for signature/.test(l)) set("dua", "Pending Signature", "DUA pending signature");
      else if (/\bsent\b|submitted to/.test(l) && !/\b(not|haven'?t|need|will)\b/.test(l)) set("dua", "Sent to Lead Center", "DUA sent to lead center");
      else if (/\bdraft/.test(l)) set("dua", "Drafting", "DUA drafting");
      else if (/no dua|dua (is )?not (needed|required)|don'?t need (a|the) dua/.test(l)) set("dua", "N/A", "No DUA needed");
    } else if (/\bfully executed\b/.test(l) && !neg) set("dua", "Executed", "Agreement executed");
    if (/\bredcap\b|data entry/.test(l)) {
      if (/data entry (is )?(done|complete|completed|finished)|finished data entry|completed data entry/.test(l) && !/\b(not|almost|nearly|yet)\b/.test(l)) set("redcap", "Complete", "Data entry complete");
      else if (/(got|have|received|granted|gave me)\b.*\baccess|access (was )?granted/.test(l) && !neg) set("redcap", "Access Granted", "REDCap access granted");
      else if (/(start(ed)?|began|ongoing|in progress|doing|entering)\b.*data entry|data entry (started|ongoing|in progress)/.test(l) && !/\b(not|haven'?t|will|need)\b/.test(l)) set("redcap", "Data Entry", "Data entry started");
      else if (/request(ed)?|pending|waiting|being built/.test(l)) set("redcap", "Pending", "REDCap access pending");
    }
    // phase signals (forward only)
    if (!neg || /\bsubmitted\b/.test(l)) {
      if (/\bpresent(ed|ing|ation)?\b|\bposter\b|\bpodium\b/.test(l)) bump(10, "Presentation stage");
      else if (/\bmanuscript\b|\bjournal\b|\bpaper\b/.test(l)) bump(9, "Manuscript stage");
      else if (/\babstract\b/.test(l)) bump(8, "Abstract stage");
      else if (/\banaly(sis|zing|zed)\b|\bstats\b|\bstatistic/.test(l)) bump(7, "Analysis stage");
      else if (/chart review|data collection|collecting data|abstracting/.test(l)) bump(6, "Data collection stage");
    }
    // simple facts
    m = s.match(/\bPI\s*(?:is|:|=|will be)\s*(Dr\.?\s+[A-Z][a-z]+(?:\s*\/\s*Dr\.?\s+[A-Z][a-z]+)?|[A-Z][a-z]+\s+[A-Z][a-z]+)/);
    if (m && name(m[1]) !== p.pi && !changes.some((c) => c.field === "pi")) { changes.push({ field: "pi", label: "PI", from: p.pi, to: name(m[1]), value: name(m[1]), backward: false }); understood.push("PI"); }
    m = s.match(/\blead (?:center|site)\s*(?:is|:|=|will be)\s*([^.,;]+)/i);
    if (m && m[1].trim() !== p.leadCenter && !changes.some((c) => c.field === "leadCenter")) { changes.push({ field: "leadCenter", label: "Lead center", from: p.leadCenter, to: m[1].trim(), value: m[1].trim(), backward: false }); understood.push("Lead center"); }
    m = s.match(/\b(STUDY\d{5,}|IRB\s*#?\s*\d{3,})\b/i);
    if (m && !p.shortId && !changes.some((c) => c.field === "shortId")) { const v = m[1].replace(/\s*#\s*/, "").toUpperCase().replace(/^IRB/, "IRB "); changes.push({ field: "shortId", label: "Study number", from: "", to: v, value: v, backward: false }); understood.push("Study number"); }
  }
  // status implies phase (forward only)
  const fin = (f: "irb" | "dua" | "redcap") => changes.find((c) => c.field === f)?.to ?? p[f];
  if (fin("irb") === "Approved") bump(4, "IRB approved, so past IRB review");
  else if (fin("irb") === "Submitted") bump(3, "IRB under review");
  if (fin("dua") === "Executed" || ["Access Granted", "Data Entry"].includes(fin("redcap"))) bump(6, "Ready for data collection");
  if (fin("redcap") === "Complete") bump(7, "Data entry complete, analysis next");
  if (phase !== p.phase) changes.push({ field: "phase", label: "Stage", from: PHASES[p.phase - 1], to: PHASES[phase - 1], value: phase, backward: false });
  return { changes, tasks, doneTasks, understood };
}

/** Apply only the chosen changes; the text always goes into the dated log. */
export function applyUpdate(t: Tracker, projectId: string, text: string, parsed: Parsed, pick: { changes: boolean[]; tasks: boolean[]; done: boolean }): Tracker {
  const now = new Date().toISOString();
  const applied: string[] = [];
  const projects = t.projects.map((p) => {
    if (p.id !== projectId) return p;
    const np: any = { ...p };
    parsed.changes.forEach((c, i) => { if (pick.changes[i]) { np[c.field] = c.value; applied.push(`${c.label}: ${c.from || "(blank)"} → ${c.to}`); } });
    const note = text.trim() ? `${ymd(new Date())}: ${text.trim()}` : "";
    return { ...np, notes: note ? (np.notes ? `${note}\n${np.notes}` : note) : np.notes, updated: now, log: [{ t: now, text, applied }, ...p.log].slice(0, 200) };
  });
  const incoming = parsed.tasks.filter((_, i) => pick.tasks[i]).filter((x) => !t.tasks.some((k) => k.projectId === x.projectId && k.kind === x.kind && k.who.toLowerCase() === x.who.toLowerCase()));
  let tasks = [...t.tasks, ...incoming.map((x) => ({ ...x, id: uid() }))];
  if (pick.done) { const done = parsed.doneTasks.map((d) => d.toLowerCase().trim()); tasks = tasks.filter((k) => !(k.projectId === projectId && done.some((d) => k.who.toLowerCase() === d || k.who.toLowerCase().split(" ").includes(d) || d.split(" ").includes(k.who.toLowerCase())))); }
  return { projects, tasks };
}

// ---------- import ----------
const dash = (s: unknown) => { const v = String(s ?? "").trim(); return v === "\u2014" || v === "\u2013" || v === "-" ? "" : v; };
const key = (p: Partial<Project>) => (dash(p.shortId) ? "id:" + dash(p.shortId).toLowerCase() : "nm:" + (p.name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim());
// Only carry fields actually present in the source, so importing a sparse record never clobbers an existing project with defaults. newProject() fills defaults for brand-new projects.
const fromRaw = (r: any): Partial<Project> => {
  const o: Partial<Project> = {};
  const str = (k: keyof Project, v: unknown) => { const d = dash(v); if (d) (o as any)[k] = d; };
  str("name", r.name); str("shortId", r.shortId); str("leadCenter", r.leadCenter); str("pi", r.pi); str("role", r.role); str("notes", r.notes);
  str("irb", r.irb); str("dua", r.dua); str("redcap", r.redcap); str("chartpilotStudy", r.chartpilotStudy);
  if (r.phase != null && +r.phase) o.phase = Math.min(10, Math.max(1, +r.phase));
  if (typeof r.id === "string" && r.id) o.id = r.id;
  if (r.steps && typeof r.steps === "object" && Object.keys(r.steps).length) o.steps = r.steps;
  if (Array.isArray(r.log) && r.log.length) o.log = r.log;
  if (Array.isArray(r.docs) && r.docs.length) o.docs = r.docs;
  return o;
};

/** Old tracker saved page: cards are what was on screen (current), seedData only fills notes/role. */
export function parseTrackerHtml(html: string): Partial<Project>[] {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const seed = new Map<string, any>();
  for (const m of html.matchAll(/\{id:uid\(\),([\s\S]*?)updated:Date\.now\(\)\}/g)) {
    const o: any = {};
    for (const kv of m[1].matchAll(/(\w+):("(?:[^"\\]|\\.)*"|\d+)/g)) o[kv[1]] = kv[2].startsWith('"') ? JSON.parse(kv[2]) : +kv[2];
    if (o.name) seed.set(o.name.trim(), o);
  }
  const cards = [...doc.querySelectorAll(".card[data-id]")];
  if (!cards.length) return [...seed.values()].map(fromRaw);
  return cards.map((c) => {
    const nm = c.querySelector(".card-title")?.textContent?.trim() ?? "";
    const [sid, ...lead] = (c.querySelector(".card-sub")?.textContent ?? "").split(" · ");
    const nodes = [...c.querySelectorAll(".rail .node")], cur = nodes.findIndex((n) => n.classList.contains("current"));
    const pill = (k: string) => [...c.querySelectorAll(".pill")].map((x) => x.textContent ?? "").find((x) => x.startsWith(k))?.split(" · ")[1]?.trim();
    const s = seed.get(nm) ?? {};
    return fromRaw({ ...s, name: nm, shortId: sid, leadCenter: lead.join(" · "), pi: c.querySelector(".card-pi")?.textContent, phase: cur >= 0 ? cur + 1 : s.phase, irb: pill("IRB") ?? s.irb, dua: pill("DUA") ?? s.dua, redcap: pill("REDCap") ?? s.redcap });
  });
}

/** Accepts the old tracker's JSON backup, the saved HTML page, a ChartPilot tracker export, or plain text notes. */
export function importInto(t: Tracker, fileName: string, content: string): { tracker: Tracker; added: number; merged: number; note: string } {
  let incoming: Partial<Project>[] = [], tasks: Task[] = [], note = "";
  const trimmed = content.trim();
  let asJson: any = undefined;
  if (/\.json$/i.test(fileName) || trimmed.startsWith("[") || trimmed.startsWith("{")) { try { asJson = JSON.parse(trimmed); } catch { if (/\.json$/i.test(fileName)) throw new Error("That .json file is not valid JSON."); } }
  if (asJson !== undefined) {
    const j = asJson;
    if (Array.isArray(j)) incoming = j.map(fromRaw);
    else if (Array.isArray(j.projects)) { incoming = j.projects.map(fromRaw); tasks = Array.isArray(j.tasks) ? j.tasks : []; }
    else throw new Error("Not a research tracker backup");
    if (Array.isArray(j)) note = "Must Email and Waiting lists are not in this backup file, so add those again.";
  } else if (/<html|<!doctype/i.test(trimmed)) {
    incoming = parseTrackerHtml(content);
    note = "Imported from a saved page. Must Email and Waiting lists are not in it. For the most current data, use Export backup (.json) in the old tracker.";
  } else {
    const [first, ...rest] = trimmed.split(/\r?\n/);
    const p = newProject({ name: first.replace(/^#+\s*/, "").trim().slice(0, 200) });
    const parsed = parseUpdate(rest.join("\n"), p);
    const tr = applyUpdate({ projects: [p], tasks: [] }, p.id, rest.join("\n"), parsed, { changes: parsed.changes.map(() => true), tasks: parsed.tasks.map(() => true), done: false });
    incoming = tr.projects; tasks = tr.tasks;
    note = "Created from text: check the fields.";
  }
  incoming = incoming.filter((p) => p.name);
  if (!incoming.length) throw new Error("No research projects found in that file");
  const projects = [...t.projects]; let added = 0, merged = 0;
  const present = (v: unknown) => v != null && v !== "" && !(Array.isArray(v) && !v.length) && !(typeof v === "object" && !Array.isArray(v) && !Object.keys(v as object).length);
  const idMap: Record<string, string> = {}; // source project id -> final project id, so imported tasks stay linked
  for (const inc of incoming) {
    const i = projects.findIndex((p) => key(p) === key(inc) || (p.name && inc.name && p.name.toLowerCase() === inc.name.toLowerCase()));
    if (i >= 0) { const keep = projects[i];
      projects[i] = { ...keep, ...Object.fromEntries(Object.entries(inc).filter(([k, v]) => k !== "id" && present(v))), notes: inc.notes && !keep.notes.includes(inc.notes) ? [keep.notes, inc.notes].filter(Boolean).join("\n") : keep.notes, updated: new Date().toISOString() } as Project;
      if (inc.id) idMap[inc.id] = keep.id; merged++; }
    else { const np = newProject(inc); if (inc.id) idMap[inc.id] = np.id; projects.push(np); added++; }
  }
  const remapped = tasks.filter((k) => !t.tasks.some((x) => x.id === k.id)).map((k) => ({ ...k, id: uid(), projectId: k.projectId && idMap[k.projectId] ? idMap[k.projectId] : k.projectId }));
  return { tracker: { projects, tasks: [...t.tasks, ...remapped] }, added, merged, note };
}
