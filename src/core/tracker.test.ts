// @vitest-environment happy-dom
import { describe, it, expect } from "vitest";
import { newProject, parseUpdate, parseDue, applyUpdate, importInto, parseTrackerHtml, emptyTracker, ymd } from "./tracker";
const today = new Date(2026, 11, 3); // Thu Dec 3 2026, local
const base = () => newProject({ name: "Synthetic Study A", irb: "Submitted", dua: "Drafting", redcap: "N/A", phase: 3 });
const fields = (t: string, p = base()) => Object.fromEntries(parseUpdate(t, p, today).changes.map((c) => [c.field, c.to]));

describe("update engine", () => {
  it("negation blocks status", () => {
    expect(fields("Still waiting on IRB approval.").irb).toBeUndefined();
    expect(fields("DUA not signed yet.").dua).toBeUndefined();
    expect(fields("Haven't heard back about the IRB approval").irb).toBeUndefined();
  });
  it("positive statuses and implied phase", () => {
    const f = fields("IRB approved today! DUA is fully executed.");
    expect(f.irb).toBe("Approved"); expect(f.dua).toBe("Executed"); expect(f.phase).toBe("Data Collection");
  });
  it("redcap access and data entry", () => {
    expect(fields("Got REDCap access this morning").redcap).toBe("Access Granted");
    expect(fields("Finished data entry in REDCap", newProject({ redcap: "Data Entry", phase: 6 })).redcap).toBe("Complete");
  });
  it("flags backward moves", () => {
    const c = parseUpdate("IRB in presubmission again, working on the IRB", base(), today).changes.find((x) => x.field === "irb")!;
    expect(c.backward).toBe(true);
  });
  it("tasks with local relative dates", () => {
    const r = parseUpdate("Need to email Dr. Smith about the protocol by Friday. Waiting on Jones to send the data dictionary.", base(), today);
    expect(r.tasks[0]).toMatchObject({ kind: "email", who: "Dr. Smith", date: "2026-12-04" });
    expect(r.tasks[1]).toMatchObject({ kind: "waiting", who: "Jones" });
  });
  it("parseDue is local", () => {
    expect(parseDue("by tomorrow", today)).toBe("2026-12-04");
    expect(parseDue("due 2026-12-05", today)).toBe("2026-12-05");
    expect(parseDue("by 1/10", today)).toBe("2027-01-10");
    expect(parseDue("Jan 5", today)).toBe("2027-01-05");
    expect(ymd(new Date(2026, 11, 5))).toBe("2026-12-05");
  });
  it("apply only checked, always logs", () => {
    const p = base(), t = { projects: [p], tasks: [] };
    const parsed = parseUpdate("IRB approved.", p, today);
    const out = applyUpdate(t, p.id, "IRB approved.", parsed, { changes: parsed.changes.map(() => false), tasks: [], done: false });
    expect(out.projects[0].irb).toBe("Submitted"); expect(out.projects[0].log.length).toBe(1);
    const out2 = applyUpdate(t, p.id, "IRB approved.", parsed, { changes: parsed.changes.map(() => true), tasks: [], done: false });
    expect(out2.projects[0].irb).toBe("Approved");
  });
});

const html = `<!doctype html><html><body>
<div class="card" data-id="x1"><div class="card-title">Synthetic Alpha</div><div class="card-sub">STUDY00000001 · Center One</div><div class="card-pi">Dr. Test</div>
<div class="rail"><span class="node done"></span><span class="node done"></span><span class="node current"></span></div>
<span class="pill">IRB · Approved</span><span class="pill">DUA · Executed</span><span class="pill">REDCap · Pending</span></div>
<div class="card" data-id="x2"><div class="card-title">Synthetic Beta</div><div class="card-sub">— · —</div><div class="card-pi">—</div><div class="rail"><span class="node current"></span></div></div>
<script>function seedData(){return [{id:uid(),name:"Synthetic Alpha",shortId:"STUDY00000001",irb:"Submitted",phase:2,role:"Lead",notes:"seed note",updated:Date.now()}];}</script></body></html>`;
describe("import", () => {
  it("cards win over seed, seed fills notes/role", () => {
    const [a, b] = parseTrackerHtml(html);
    expect(a).toMatchObject({ name: "Synthetic Alpha", irb: "Approved", phase: 3, role: "Lead", notes: "seed note", leadCenter: "Center One" });
    expect(b).toMatchObject({ name: "Synthetic Beta" }); expect(b.shortId).toBeFalsy(); expect(b.pi).toBeFalsy(); // empty fields are omitted so merges never clobber
  });
  it("json backup array + dedupe on reimport", () => {
    const json = JSON.stringify([{ name: "Synthetic Gamma", shortId: "STUDY9", irb: "Approved", phase: 4 }]);
    const r1 = importInto(emptyTracker(), "b.json", json);
    expect(r1.added).toBe(1);
    const r2 = importInto(r1.tracker, "b.json", json);
    expect(r2.added).toBe(0); expect(r2.merged).toBe(1); expect(r2.tracker.projects.length).toBe(1);
  });
  it("html import", () => { expect(importInto(emptyTracker(), "t.html", html).added).toBe(2); });
  it("plain text that opens with [ or { does not throw", () => {
    expect(() => importInto(emptyTracker(), "note.txt", "[draft] remember to email the PI")).not.toThrow();
  });
});

describe("parse regressions", () => {
  it("dedupes repeated tasks and waiting-on at end of sentence", () => {
    const r = parseUpdate("Waiting on Jones. Still waiting on Jones to reply.", base(), today);
    const waits = r.tasks.filter((x) => x.kind === "waiting" && x.who === "Jones");
    expect(waits.length).toBe(1);
  });
  it("email task does not fire on the word send alone", () => {
    const r = parseUpdate("We will send the cohort to the registry.", base(), today);
    expect(r.tasks.some((x) => x.kind === "email")).toBe(false);
  });
  it("parseDue needs a cue for bare numeric dates", () => {
    expect(parseDue("1/10", today)).toBeFalsy();
    expect(parseDue("by 1/10", today)).toBe("2027-01-10");
  });
});
