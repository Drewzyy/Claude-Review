import { TrackerPage, TrackerImport, TrackerHooks } from "./Tracker";
import { Tracker, Project, ProjectDoc, emptyTracker, uid, ymd } from "./core/tracker";
import { loadSealed, saveSealed } from "./core/store";
import { Intake } from "./Intake";
import type { IntakeItem } from "./core/intake";
import Connections, { ConnSettings } from "./Connections";
import { sendDiscord, projectUpdatedMessage, urgencyDigest, shouldSendDigest } from "./core/discord";
import { matchMailToProjects } from "./core/outlook";
import { useBridgeInbox, Pairing, AutopilotPanel, InboxMsg, FillReport } from "./Autopilot";
import { ConfirmButton } from "./ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { parseDictionary, Dictionary, RedcapField } from "./core/redcap";
import { visibility } from "./core/branching";
import Review, { ReviewState, newReview, exampleStudy } from "./Review";
import { Study, cleanRules, pretty } from "./core/study";
import { seal, open, deviceKey } from "./core/vault";

import { parsePasted, mergeForm } from "./core/pasteform";
import UpdateButton from "./Update";
import { Training, Activity, RegistryPage, Obsidian, RegCfg } from "./Pages";
import { Route } from "./core/navigate";
import { Onboarding, Step as OnbStep } from "./Onboarding";
import { Tour, TourStep } from "./Tour";
import { Routes } from "./Auto";
import { RuleSet, empty as emptyRules, propose, record } from "./core/learning";

interface StudyCfg { dict: Dictionary | null; rules: Study; learning?: RuleSet; registry?: RegCfg; routes?: Route[] }
interface Vault { studies: Record<string, StudyCfg>; active: string; reviews: Record<string, ReviewState>; current: string; activity?: { t: string; what: string }[]; obsidian?: string; tracker?: Tracker; conn?: ConnSettings }
const VKEY = "cp.vault";
const emptyVault = (): Vault => ({ studies: {}, active: "", reviews: {}, current: "" });
// v0.4 saved one dict at top level: move it into a study
const cleanAll = (v: Vault): Vault => ({ ...v, studies: Object.fromEntries(Object.entries(v.studies).map(([k, c]) => [k, { ...c, rules: cleanRules(c.rules, exampleStudy) }])) });
const migrate = (x: any): Vault => x.studies ? cleanAll({ ...emptyVault(), ...x })
  : { ...emptyVault(), reviews: x.reviews ?? {}, studies: x.dict ? { "My study": { dict: x.dict, rules: cleanRules(x.study, exampleStudy) } } : {}, active: x.dict ? "My study" : "" };

const NAV = ["Projects", "Chart Review", "Training", "Settings"] as const;
type Page = (typeof NAV)[number];
type ReviewTab = "Reviews" | "REDCap form" | "Registry" | "Autopilot";

// The first-open walkthrough. Points at real buttons and explains the whole loop in order.
const TOUR: TourStep[] = [
  { page: "Projects", title: "Welcome to ChartPilot", text: "ChartPilot helps you run your chart abstraction without sending anything to the cloud. Everything stays on this Mac, encrypted. This quick tour shows where each piece lives. Press Next, or Skip any time." },
  { page: "Projects", target: "nav-Projects", title: "Projects: your tracker", text: "Every study and where it stands lives here, from DUA execution to who to email next to data collection. Status and timelines in one list." },
  { page: "Settings", target: "nav-Settings", title: "Settings: set up once", text: "One-time setup per Mac. Turn on Screen Recording and Accessibility for ChartPilot, and install the Chrome extension from the folder shown in Autopilot. The checklist here walks you through it." },
  { page: "Chart Review", target: "study-select", title: "Create a study", text: "Collecting data happens in Chart Review. Start by creating a study with this menu at the top. A study holds your REDCap fields, your registry, and the routes you teach." },
  { page: "Chart Review", tab: "REDCap form", target: "tab-REDCap form", title: "Tell it your REDCap fields", text: "Open a REDCap form in Chrome and click the extension's Read this form, or drop the data dictionary into the project. ChartPilot reads the field names, types and labels for you. No typing them by hand." },
  { page: "Chart Review", tab: "Registry", target: "tab-Registry", title: "Load your registry", text: "Point ChartPilot at the xlsx or CSV you already keep patients in. It auto-detects the id, MRN and encounter-date columns and proposes a REDCap field for each column. Check them, then nothing is written until you preview and save." },
  { page: "Chart Review", tab: "Reviews", target: "tab-Reviews", title: "Work one patient at a time", text: "Here ChartPilot reads the chart text and suggests a value for each field. You confirm each one. Fill best matches fills the obvious ones at once, marked unverified for you to check. Nothing reaches REDCap until you review it." },
  { page: "Training", target: "nav-Training", title: "Teach it to read Epic", text: "Training is where you teach ChartPilot one route through a chart, by pointing at the tabs you click in Epic with Practice capture. Turn on Accessibility here or in Autopilot first. After that it retraces your path and reads the screen for you, and Cmd+Shift+period stops it instantly. This needs a study open." },
  { page: "Chart Review", tab: "Autopilot", target: "tab-Autopilot", title: "Fill REDCap through the extension", text: "The Autopilot tab holds your Chrome extension pairing code, the extension folder, and Turn on Accessibility. Confirmed values go to the extension, which types them into the REDCap form and re-reads each one. It never clicks Save, you do that yourself." },
  { page: "Chart Review", title: "That is the whole loop", text: "Fields in, registry in, review per patient, teach a route, then let it read and fill. Each project also has its own checklist that ticks itself as you go. Replay this tour any time with Guide in the sidebar." },
];

export default function App() {
  const [page, setPage] = useState<Page>("Projects");
  const [tab, setTab] = useState<ReviewTab>("Reviews");
  const [key, setKey] = useState<CryptoKey | null>(null);
  const [v, setV] = useState<Vault>(emptyVault);
  const [loadErr, setLoadErr] = useState(""), [saveErr, setSaveErr] = useState(""), [toast, setToast] = useState("");
  const [addingStudy, setAddingStudy] = useState(false), [studyName, setStudyName] = useState("");
  const [report, setReport] = useState<FillReport | null>(null);
  const [tour, setTour] = useState(false);
  useEffect(() => { (async () => {
    try {
      const k = await deviceKey(), stored = await loadSealed();
      if (stored) { try { setV(migrate(await open<any>(k, stored))); }
        catch { localStorage.setItem(VKEY + ".unreadable", JSON.stringify(stored)); setLoadErr("Older saved data could not be opened and was set aside. Starting fresh."); } }
      setKey(k);
      if (!localStorage.getItem("cp.tourDone")) setTour(true); // first open on this Mac: offer the walkthrough
    } catch (e) { setLoadErr(`Secure storage unavailable: ${(e as Error).message}. Nothing will be saved.`); }
  })(); }, []);
  const closeTour = () => { localStorage.setItem("cp.tourDone", "1"); setTour(false); };
  const onTourStep = (s: TourStep) => { setPage(s.page as Page); if (s.tab) setTab(s.tab as ReviewTab); };
  const vRef = useRef(v); vRef.current = v; // always-fresh vault for stable callbacks/intervals
  useEffect(() => {
    if (!key) return;
    const t = setTimeout(async () => { try { await saveSealed(await seal(key, new Uint8Array(0), v)); setSaveErr(""); } catch (e) { setSaveErr(`Not saved: ${(e as Error).message}. Your last changes are only in memory.`); } }, 400);
    return () => clearTimeout(t);
  }, [v, key]);
  // Urgency digest to Discord while the app is open
  useEffect(() => {
    if (!key) return;
    const tick = async () => {
      const cur = vRef.current, c = cur.conn;
      if (!c?.notifyDigest || !c.discordUrl || !shouldSendDigest(c.lastDigest, new Date(), c.digestHours ?? 24)) return;
      const msg = urgencyDigest(cur.tracker ?? emptyTracker(), ymd(new Date()));
      if (!msg) return;
      const res = await sendDiscord(c.discordUrl, msg);
      if (res.ok) setV((x) => ({ ...x, conn: { ...x.conn, lastDigest: new Date().toISOString() } })); // only suppress for the interval if it actually sent
      else setToast(`Discord digest failed: ${res.error}`);
    };
    const id = setInterval(tick, 10 * 60 * 1000); return () => clearInterval(id);
  }, [key]);
  const addDocs = useCallback((projectId: string, docs: ProjectDoc[]) => setV((x) => {
    const t = x.tracker ?? emptyTracker();
    return { ...x, tracker: { ...t, projects: t.projects.map((p) => {
      if (p.id !== projectId) return p;
      // Skip docs whose name+kind+text already exist, so re-dropping the same file or re-sending the same email doesn't duplicate.
      const seen = new Set((p.docs ?? []).map((d) => `${d.kind}\n${d.name}\n${d.text}`));
      const fresh = docs.filter((d) => { const k = `${d.kind}\n${d.name}\n${d.text}`; if (seen.has(k)) return false; seen.add(k); return true; });
      if (!fresh.length) return p;
      return { ...p, docs: [...(p.docs ?? []), ...fresh], updated: new Date().toISOString() };
    }) } };
  }), []);
  // What the Chrome extension sends
  const onInbox = useCallback((m: InboxMsg) => {
    if (m.kind === "result") { setReport(m as FillReport); return; }
    const cur = vRef.current;
    if (m.kind === "redcap_form" && typeof m.html === "string") {
      if (!cur.active) { setToast("Pick a study under Chart Review first, then send the form again."); return; }
      let add; try { add = parsePasted(m.html, "", typeof m.form === "string" && m.form ? m.form : "form"); } catch (e) { setToast(`That REDCap page could not be read: ${(e as Error).message}`); return; }
      setV((x) => { const c = x.studies[x.active]; return c ? { ...x, studies: { ...x.studies, [x.active]: { ...c, dict: mergeForm(c.dict, add) } } } : x; });
      setToast(`Added ${add.fields.length} field(s) to ${cur.active}.`); return;
    }
    if (m.kind === "practice") { setPage("Training"); setToast("Practice run: pick a route under Navigation routes, then use Practice capture to teach it by pointing in Epic."); return; }
    if (m.kind === "email" || m.kind === "page") {
      const projects = (cur.tracker ?? emptyTracker()).projects;
      const mail = { id: uid(), subject: String(m.subject ?? m.title ?? ""), from: String(m.from ?? ""), received: String(m.date ?? ""), bodyPreview: "", text: String(m.text ?? "") };
      const hit = matchMailToProjects([mail], projects)[0]?.projectId; // only attach when it actually matches a project; never guess
      if (!hit) { setToast("Got this from Chrome, but could not tell which project it belongs to. Put the project name or study number in the subject, or drop the file into the project yourself."); return; }
      addDocs(hit, [{ id: uid(), name: mail.subject || (m.kind === "email" ? "Email" : "Web page"), kind: m.kind, text: `${mail.subject}\n${mail.text}`.slice(0, 200000), added: new Date().toISOString(), source: m.kind === "email" ? `Outlook: ${mail.from}` : "Chrome page" }]);
      setToast(`Added to ${projects.find((p) => p.id === hit)?.name}. Open the project and click Read them.`);
    }
  }, [addDocs]);
  useBridgeInbox(onInbox);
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
  const ensureStudy = (n: string) => setV((x) => ({ ...x, active: n, current: x.active === n ? x.current : "", studies: x.studies[n] ? x.studies : { ...x.studies, [n]: { dict: null, rules: exampleStudy } } }));
  const newStudy = () => { setAddingStudy(true); };
  const saveStudy = () => { const n = studyName.trim(); if (n) ensureStudy(n); setStudyName(""); setAddingStudy(false); };
  const setT = (f: (t: Tracker) => Tracker) => setV((x) => ({ ...x, tracker: f(x.tracker ?? emptyTracker()) }));
  const setConn = (c: ConnSettings) => setV((x) => ({ ...x, conn: { ...x.conn, ...c } }));
  const r = v.reviews[v.current];
  const setR = (f: (r: ReviewState) => ReviewState) => setV((x) => ({ ...x, reviews: { ...x.reviews, [x.current]: { ...f(x.reviews[x.current]), updated: new Date().toISOString() } } }));
  const studyFor = (p: Project) => p.chartpilotStudy || p.shortId || p.name;
  const linkStudy = (p: Project, n: string) => setT((t) => ({ ...t, projects: t.projects.map((q) => q.id === p.id ? { ...q, chartpilotStudy: n } : q) }));
  const openChartReview = (p: Project, t: ReviewTab = "Reviews") => { const n = studyFor(p); ensureStudy(n); if (!p.chartpilotStudy) linkStudy(p, n); setTab(t); setPage("Chart Review"); };
  // Live onboarding checklist for one project, read straight from saved data.
  const onboardingSteps = (p: Project): OnbStep[] => {
    const st = p.chartpilotStudy ? v.studies[p.chartpilotStudy] : undefined;
    const reg = st?.registry, routes = st?.routes ?? [];
    const trained = p.chartpilotStudy ? Object.entries(v.reviews).filter(([k, r]) => k.startsWith(p.chartpilotStudy + "/") && Object.values(r.entries).filter((e) => e.state).length >= 3).length : 0;
    return [
      { label: "IRB approved", done: p.irb === "Approved", hint: "Set it on this card, or type it in an update. You cannot collect data until IRB is approved." },
      { label: "DUA executed", done: p.dua === "Executed" || p.dua === "N/A", hint: "Set the DUA status on this card once the data use agreement is signed." },
      { label: "Load the REDCap data dictionary", done: !!st?.dict?.fields.length, hint: "Drop the data dictionary (or a REDCap form page) in Files and emails above.", go: { text: "Open chart review", onClick: () => openChartReview(p, "REDCap form") } },
      { label: "Load your registry spreadsheet", done: !!reg?.path, hint: "Point ChartPilot at the xlsx or CSV you keep patients in.", go: { text: "Open registry", onClick: () => openChartReview(p, "Registry") } },
      { label: "Map registry columns to REDCap fields", done: !!reg && Object.keys(reg.map).length > 0, hint: "ChartPilot proposes matches by header name when you load the file. Open Registry and check each row, these decide what gets written.", go: { text: "Open registry", onClick: () => openChartReview(p, "Registry") } },
      { label: "Set the MRN and encounter-date columns", done: !!reg?.mrnCol, hint: "Auto-detected from the headers when you load the file. Open Registry and confirm the right columns are picked. ChartPilot uses them to open the right patient.", go: { text: "Open registry", onClick: () => openChartReview(p, "Registry") } },
      { label: "Teach and approve one Epic route", done: routes.some((r) => r.approved), hint: "In Training, use Practice capture to point at each Epic tab, add an open-patient and encounter-by-date step, then approve it.", go: { text: "Open training", onClick: () => { openChartReview(p); setPage("Training"); } } },
      { label: "Train on 10 practice charts", done: trained >= 10, hint: `${trained} of 10 so far. In Review, show ChartPilot where you find each field.`, go: { text: "Open chart review", onClick: () => openChartReview(p, "Reviews") } },
    ];
  };
  const intake = (p: Project, items: IntakeItem[]) => {
    const docs: ProjectDoc[] = items.filter((i) => i.doc.text && !["dictionary", "redcap_form"].includes(i.doc.kind))
      .map((i) => ({ id: i.doc.id || uid(), name: i.doc.name, kind: i.doc.kind, text: i.doc.text.slice(0, 500000), added: i.doc.added || new Date().toISOString(), reviewed: i.doc.kind === "registry" }));
    if (docs.length) addDocs(p.id, docs);
    const forms = items.filter((i) => i.dict);
    if (forms.length) {
      const n = studyFor(p);
      setV((x) => { const c = x.studies[n] ?? { dict: null, rules: exampleStudy }; let d = c.dict;
        for (const f of forms) d = f.doc.kind === "dictionary" ? f.dict! : mergeForm(d, f.dict!);
        const t = x.tracker ?? emptyTracker();
        return { ...x, studies: { ...x.studies, [n]: { ...c, dict: d } }, tracker: { ...t, projects: t.projects.map((q) => q.id === p.id ? { ...q, chartpilotStudy: n } : q) } }; });
    }
    const notes = items.filter((i) => i.note).map((i) => `${i.doc.name}: ${i.note}`);
    setToast(`Added ${docs.length} item(s)${forms.length ? ` and ${forms.length} REDCap form(s)` : ""} to ${p.name}.${notes.length ? " " + notes.join(" ") : ""}`);
  };
  const hooks: TrackerHooks = {
    onApplied: (p, applied) => { const c = v.conn; if (c?.notifyUpdates && c.discordUrl && applied.length) sendDiscord(c.discordUrl, projectUpdatedMessage(p, applied)).then((res) => { if (!res.ok) setToast(`Discord: ${res.error}`); }); },
    extra: (p) => <>
      <Onboarding steps={onboardingSteps(p)} />
      <div className="card"><h3>Files and emails</h3>
        <p className="muted small">Drop anything about this project: emails (.eml or pasted), PDFs, Word files, the REDCap data dictionary, REDCap pages, the registry spreadsheet. New items show up at the top; click Read them to update the project.</p>
        <Intake onItems={(items) => intake(p, items)} />
        {!!p.docs?.length && <div className="small">{p.docs.slice().reverse().slice(0, 30).map((d) => <div key={d.id} className="tlog">{d.reviewed ? "" : "• "}<b>{d.name}</b> <span className="muted">{d.kind}, {new Date(d.added).toLocaleDateString()}{d.source ? `, ${d.source}` : ""}</span>{" "}
          <button className="pill" onClick={() => setT((t) => ({ ...t, projects: t.projects.map((q) => q.id === p.id ? { ...q, docs: (q.docs ?? []).filter((y) => y.id !== d.id) } : q) }))}>remove</button></div>)}</div>}
      </div>
      <div className="card row"><h3 style={{ margin: 0 }}>Chart review</h3>
        <span className="muted small">{p.chartpilotStudy ? `${v.studies[p.chartpilotStudy]?.dict?.fields.length ?? 0} REDCap variables` : "No REDCap form yet. Drop the data dictionary or a REDCap page above, or add it in Chart Review."}</span>
        <button className="primary" onClick={() => openChartReview(p)}>Open chart review</button></div>
    </>,
  };
  return (
    <div className="app">
      <aside>
        <div className="brand">ChartPilot <span className="ver">{__APP_VERSION__}</span> <UpdateButton /></div>
        {NAV.map((n) => <button key={n} data-tour={"nav-" + n} className={n === page ? "nav on" : "nav"} onClick={() => setPage(n)}>{n}</button>)}
        <button className="nav guide" onClick={() => setTour(true)}>Guide</button>
        <div className="local"><span className="dot" /> Runs on this Mac. Saved encrypted.{v.conn?.discordUrl ? " Discord gets project names and dates only." : ""}</div>
      </aside>
      <main>
        {page === "Chart Review" && <div className="topbar">
          <span className="muted small">Study</span>
          <select data-tour="study-select" value={v.active} onChange={(e) => e.target.value === "+" ? newStudy() : setV((x) => ({ ...x, active: e.target.value, current: "" }))}>
            {!v.active && <option value="">None yet</option>}
            {Object.keys(v.studies).map((n) => <option key={n}>{n}</option>)}
            <option value="+">+ New study</option>
          </select>
          {addingStudy && <><input autoFocus placeholder="Study name" value={studyName} onChange={(e) => setStudyName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") saveStudy(); if (e.key === "Escape") setAddingStudy(false); }} />
            <button className="primary" disabled={!studyName.trim()} onClick={saveStudy}>Create</button><button onClick={() => setAddingStudy(false)}>Cancel</button></>}
          {dict && <span className="muted small">{dict.fields.length} variables, {dict.forms.length} forms</span>}
        </div>}
        {loadErr && <div className="card err">{loadErr}</div>}
        {saveErr && <div className="card err">{saveErr}</div>}
        {toast && <div className="card ok row">{toast}<button className="pill" onClick={() => setToast("")}>ok</button></div>}
        {page === "Projects" && <>
          {!localStorage.getItem("cp.setupDone") && <div className="card row">First time on this Mac? <button className="primary" onClick={() => setPage("Settings")}>Set up</button></div>}
          <TrackerPage t={v.tracker ?? emptyTracker()} setT={setT} studies={Object.keys(v.studies)} hooks={hooks} /></>}
        {page === "Chart Review" && <>
          <h1>Chart Review</h1>
          <div className="row">{(["Reviews", "REDCap form", "Registry", "Autopilot"] as ReviewTab[]).map((t) => <button key={t} data-tour={"tab-" + t} className={t === tab ? "pill on" : "pill"} onClick={() => setTab(t)}>{t}</button>)}</div>
          {!v.active ? <div className="card">Pick or create a study at the top, or open a project and click Open chart review. <button className="primary" onClick={newStudy}>New study</button></div> : <>
            {tab === "Reviews" && (r ? <><button className="pill" onClick={() => setV((x) => ({ ...x, current: "" }))}>All reviews</button>
              <Review key={v.current} dict={dict} study={cfg?.rules ?? exampleStudy} setStudy={(rules) => setCfg((c) => ({ ...c, rules }))} r={r} setR={setR} rules={rules} learn={learn} log={log} routes={cfg?.routes ?? []} registry={cfg?.registry} /></>
              : <Reviews v={v} setV={setV} dict={dict} />)}
            {tab === "REDCap form" && <RedcapConfig dict={dict} setDict={(d) => setCfg((c) => ({ ...c, dict: d }))} />}
            {tab === "Registry" && <RegistryPage key={v.active} dict={dict} reviews={studyReviews} cfg={cfg?.registry ?? { path: "", idCol: "", map: {} }} setCfg={(registry) => setCfg((c) => ({ ...c, registry }))} log={log} />}
            {tab === "Autopilot" && <><Pairing /><AutopilotPanel study={v.active} r={r ?? null} report={report} /></>}
          </>}
        </>}
        {page === "Training" && (cfg ? <><Training rules={rules} setRules={setRules} reviews={studyReviews} dict={dict} />
          <Routes routes={cfg.routes ?? []} setRoutes={(routes) => setCfg((c) => ({ ...c, routes }))} /></>
          : <><h1>Training</h1><div className="card">Open a project's chart review first.</div></>)}
        {page === "Settings" && <>
          <Settings />
          <Setup done={() => { localStorage.setItem("cp.setupDone", "1"); setToast("Setup saved."); setPage("Projects"); }} />
          <Pairing />
          <Connections cfg={v.conn ?? {}} setCfg={setConn} tracker={v.tracker ?? emptyTracker()} onMailUpdates={(items) => { for (const it of items) addDocs(it.projectId, [{ id: uid(), name: it.text.split("\n")[0].slice(0, 120) || "Email", kind: "email", text: it.text, added: new Date().toISOString(), source: it.source }]); }} />
          <TrackerImport t={v.tracker ?? emptyTracker()} setT={setT} />
          {cfg && <Obsidian study={cfg.rules} name={v.active} rules={rules} vaultPath={v.obsidian ?? ""} setVaultPath={(obsidian) => setV((x) => ({ ...x, obsidian }))} log={log} />}
          <Activity items={v.activity ?? []} />
        </>}
      </main>
      {tour && <Tour steps={TOUR} onNavigate={onTourStep} onClose={closeTour} />}
    </div>
  );
}

const STEPS = [
  ["Move the app", "Drag ChartPilot into your Applications folder and open it from there, not from the disk image or Downloads. If macOS blocks it, open System Settings > Privacy & Security, scroll down, and click Open Anyway. Because the app is not signed by an Apple developer account, also open Terminal once and run: xattr -dr com.apple.quarantine /Applications/ChartPilot.app . This is what lets it appear in the Accessibility list later."],
  ["Screen Recording", "System Settings > Privacy & Security > Screen & System Audio Recording. Turn on ChartPilot. Lets ChartPilot read the Epic/Citrix window with on-device text recognition. Restart ChartPilot after turning it on."],
  ["Accessibility", "In Chart Review > Autopilot click Turn on Accessibility. macOS shows a dialog and adds ChartPilot to System Settings > Privacy & Security > Accessibility; turn it on there and restart ChartPilot. If ChartPilot does not appear in that list, it is the quarantine from the step above: move it to Applications and run the xattr command, then try again. The Autopilot tab has the exact command and a Copy button under \"Not showing up\". Needed only for Auto-find, which clicks tabs you taught it in Epic. Turn it off any time to block all automated clicks."],
  ["After every ChartPilot update", "macOS may forget the two permissions above after an update. If screen reading finds no text or Auto-find says Accessibility is off: in both lists, select ChartPilot, click minus, add it again, then restart ChartPilot."],
  ["Run Citrix in a window", "Keep the Citrix/Epic window on your main display, not in full screen, with ChartPilot beside it or on another display."],
  ["Check your institution's rules", "Confirm screen capture and input automation are allowed on this computer and in your Citrix session. ChartPilot will not try to get around blocks."],
  ["Create your study", "Use the Study menu at the top and pick + New study. Name it whatever you call the study, for example its short acronym."],
  ["Install the Chrome extension (do this before adding forms)", "In ChartPilot open Chart Review > Autopilot and copy the extension folder path shown there. In Chrome go to chrome://extensions, turn on Developer mode (top right), click Load unpacked, and pick that folder. Pin it from the puzzle icon. Load it from this folder, not the download zip, so ChartPilot can refresh it for you on every update."],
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
      const isDict = /^\uFEFF?"?Variable \/ Field Name/i.test(text.trim());
      const add = parsePasted(html, text, name);
      const d = isDict ? add : mergeForm(dict, add); // a full data dictionary replaces; a single form merges in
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
            <td title={f.variable}>{pretty(f.variable)}{f.required && <span className="req"> *</span>}</td>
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
  if (!dict) return <><h2>Reviews</h2><div className="card">Add the REDCap form first: open the REDCap form tab above, or drop the data dictionary into the project.</div></>;
  return <><h2>Reviews</h2>
    <div className="card row">
      <input placeholder="Study ID / record ID (not MRN)" value={id} onChange={(e) => setId(e.target.value)} onKeyDown={(e) => e.key === "Enter" && start()} />
      <button className="primary" onClick={start}>Open review</button>
      {looksLikeId && <span className="warn">This looks like an MRN. Use the study record ID.</span>}
    </div>
    <table><thead><tr><th>Record</th><th>Form</th><th>Fields resolved</th><th>Last edit</th><th></th></tr></thead><tbody>
      {list.map((r) => <tr key={r.id}>
        <td className="mono"><button className="pill" onClick={() => setV((x) => ({ ...x, current: r.key }))}>{r.id}</button></td>
        <td>{r.form}</td><td>{Object.values(r.entries).filter((e) => e.state).length}</td><td className="muted small">{new Date(r.updated).toLocaleString()}</td>
        <td><ConfirmButton onConfirm={() => setV((x) => { const { [r.key]: _, ...rest } = x.reviews; return { ...x, reviews: rest }; })}>delete</ConfirmButton></td>
      </tr>)}
    </tbody></table></>;
}

function Settings() {
  return <><h1>Settings</h1><div className="card muted">Reviews are saved encrypted with a key kept on this Mac. Anyone who can log into your Mac account can open them, so keep your Mac's login password and screen lock on, and FileVault turned on.</div></>;
}
