// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const html = fs.readFileSync(path.join(here, "fixture_redcap.html"), "utf8");
const fillSrc = fs.readFileSync(path.join(here, "..", "fill.js"), "utf8");
const body = /<body>([\s\S]*?)<script>/.exec(html)[1];
const script = /<script>([\s\S]*?)<\/script>/.exec(html)[1];

const FAST = { quietMs: 20, maxMs: 300 };
const q = (s) => document.querySelector(s);
let clicks;

beforeEach(() => {
  document.body.innerHTML = body;
  (0, eval)(script);
  (0, eval)(fillSrc);
  clicks = vi.fn();
  document.querySelectorAll("button, input[type=button], input[type=submit]").forEach((b) => b.addEventListener("click", clicks));
  q("form").addEventListener("submit", clicks);
});

const plan = (values) => ({ study: "demo", record: "1", values });

describe("CPFill", () => {
  it("fills text/select/radio, then the follow-ups revealed by branching (two levels)", async () => {
    const res = await CPFill.run(plan({ subj_note: "hello", visit_type: "Follow-up", has_event: "1", event_desc: "dizzy spell", event_sev: "2" }), FAST);
    expect(q('[name="subj_note"]').value).toBe("hello");
    expect(q('[name="visit_type"]').value).toBe("2");
    expect(q('input[name="has_event___radio"][value="1"]').checked).toBe(true);
    expect(q('[name="event_desc"]').value).toBe("dizzy spell");
    expect(q('[name="event_sev"]').value).toBe("2");
    expect(res.filled.sort()).toEqual(["event_desc", "event_sev", "has_event", "subj_note", "visit_type"]);
    expect(res.mismatched).toEqual([]);
    expect(res.missing).toEqual([]);
    expect(res.paused).toBe(false);
  });

  it("does not fill a field that stays hidden and reports it as not on this page", async () => {
    const res = await CPFill.run(plan({ has_event: "0", event_desc: "x" }), FAST);
    expect(q('[name="event_desc"]').value).toBe("");
    expect(res.missing).toEqual(["event_desc"]);
  });

  it("sets checkboxes from an array (by code and by label) and from varname___code keys", async () => {
    let res = await CPFill.run(plan({ symptoms: ["1", "Fatigue"] }), FAST);
    const on = () => ["1", "2", "3"].filter((c) => q(`[name="__chk__symptoms_RC_${c}"]`).checked);
    expect(on()).toEqual(["1", "3"]);
    expect(res.filled).toEqual(["symptoms"]);
    document.body.innerHTML = body; (0, eval)(script);
    res = await CPFill.run(plan({ symptoms___2: "1", symptoms___1: "0" }), FAST);
    expect(on()).toEqual(["2"]);
    expect(res.filled).toEqual(["symptoms"]);
  });

  it("selects radio by label as well as code", async () => {
    await CPFill.run(plan({ has_event: "No" }), FAST);
    expect(q('input[name="has_event___radio"][value="0"]').checked).toBe(true);
  });

  it("reports mismatches (page rewrites value), bad options, existing values; lists blank fields", async () => {
    q('[name="subj_note"]').value = "typed by a human";
    const res = await CPFill.run(plan({ initials: "ab", visit_type: "Nonexistent", subj_note: "robot" }), FAST);
    expect(q('[name="initials"]').value).toBe("AB");
    expect(res.mismatched.sort()).toEqual(["initials", "subj_note", "visit_type"]);
    expect(q('[name="subj_note"]').value).toBe("typed by a human");
    expect(res.blank).toContain("notes_extra");
    expect(res.blank).not.toContain("initials");
    expect(JSON.stringify(res)).not.toContain("robot");
  });

  it("never clicks Save/Submit buttons or submits the form", async () => {
    await CPFill.run(plan({ subj_note: "a", has_event: "1", event_desc: "b", event_sev: "1", symptoms: ["2"] }), FAST);
    expect(clicks).not.toHaveBeenCalled();
    expect(() => CPFill.safeClick(q("#save1"))).toThrow();
    expect(clicks).not.toHaveBeenCalled();
  });

  it("a real user keydown pauses the loop immediately", async () => {
    const ctl = CPFill.createController({ isUser: () => true });
    const res = await CPFill.run(plan({ subj_note: "a", visit_type: "1", has_event: "1", event_desc: "b" }), {
      ...FAST, controller: ctl,
      onProgress: (p) => { if (p.done === 1) document.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true })); },
    });
    expect(ctl.paused).toBe(true);
    expect(res.paused).toBe(true);
    expect(q('[name="subj_note"]').value).toBe("a");
    expect(q('[name="visit_type"]').value).toBe("");
    ctl.detach();
  });

  it("mousedown pauses; synthetic (untrusted) events do not; resume continues", async () => {
    const ctl = CPFill.createController();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true })); // isTrusted=false
    expect(ctl.paused).toBe(false);
    const res = await CPFill.run(plan({ subj_note: "z" }), { ...FAST, controller: ctl });
    expect(res.paused).toBe(false);
    document.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(ctl.paused).toBe(false); // untrusted
    ctl.pause();
    expect((await CPFill.run(plan({ visit_type: "1" }), { ...FAST, controller: ctl })).paused).toBe(true);
    expect(q('[name="visit_type"]').value).toBe("");
    ctl.resume();
    expect((await CPFill.run(plan({ visit_type: "1" }), { ...FAST, controller: ctl })).filled).toEqual(["visit_type"]);
    ctl.detach();
  });
  it("does NOT fill when plan.record differs from the record on the page", async () => {
    const res = await CPFill.run({ study: "demo", record: "2", values: { subj_note: "wrong patient" } }, FAST);
    expect(res.recordMismatch).toEqual({ plan: "2", page: "1" });
    expect(res.filled).toEqual([]);
    expect(q('[name="subj_note"]').value).toBe("");
  });
  it("matches record case-insensitively and flags unconfirmed record", async () => {
    q("#record").value = "AB-1";
    expect((await CPFill.run({ record: "ab-1", values: { subj_note: "ok" } }, FAST)).filled).toEqual(["subj_note"]);
    q("#record").remove();
    const r = await CPFill.run({ record: "ab-1", values: { initials: "X" } }, FAST);
    expect(r.recordUnconfirmed).toBe(true);
    expect(r.filled).toEqual(["initials"]);
  });
  it("only fills inside a REDCap row and survives odd variable names", async () => {
    document.body.insertAdjacentHTML("beforeend", '<input type="text" name="stray">');
    const res = await CPFill.run(plan({ stray: "x", 'bad"]name': "y", subj_note: "a" }), FAST);
    expect(q('[name="stray"]').value).toBe("");
    expect(res.filled).toEqual(["subj_note"]);
  });
});
