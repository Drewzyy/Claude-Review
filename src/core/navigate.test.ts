import { describe, it, expect } from "vitest";
import { findLabel, banner, sameBanner, runRoute, dateMatches, findRowByText, subst, stepFromCursor, Route, Deps } from "./navigate";
import { Obs } from "./extract";
// screen helper: text at top-left normalized (x, yTop)
const box = (text: string, x: number, yTop: number, w = 0.06): Obs => ({ text, x, y: 1 - yTop, w, h: 0.02, conf: 1 });
const BANNER = [box("Doe, Test", 0.05, 0.05), box("MRN 000", 0.3, 0.05)];

describe("findLabel", () => {
  const scr = [...BANNER, box("Chart Review", 0.1, 0.3), box("Labs", 0.2, 0.35), box("Labs pending in note", 0.5, 0.7, 0.2)];
  it("exactly one, near the taught spot", () => {
    expect(findLabel(scr, "Labs", { x: 0.23, y: 0.35 })).toEqual({ x: 0.23, y: 0.35 });
    expect("error" in findLabel(scr, "Labs", { x: 0.9, y: 0.9 })).toBe(true);
    expect("error" in findLabel([...scr, box("Labs", 0.21, 0.36)], "Labs", { x: 0.23, y: 0.35 })).toBe(true); // ambiguous
  });
  it("refuses risky words", () => {
    expect(findLabel([box("Sign", 0.1, 0.5)], "Sign")).toEqual({ error: expect.stringMatching(/blocked/) });
    expect("error" in findLabel([box("Orders", 0.1, 0.5)], "Orders")).toBe(true);
  });
});

describe("banner", () => {
  it("tolerates OCR noise, catches a different patient", () => {
    const a = banner([...BANNER, box("Age 45 Allergies none", 0.5, 0.05)]);
    expect(sameBanner(a, banner([...BANNER, box("Age 45 Allergies nane", 0.5, 0.05)]))).toBe(true);
    expect(sameBanner(a, banner([box("Roe, Other", 0.05, 0.05), box("MRN 999", 0.3, 0.05), box("Age 70 Allergies PCN", 0.5, 0.05)]))).toBe(false);
  });
});

function fake(screens: Obs[][], stopAfter = Infinity) {
  let i = 0, clicks = 0; const clicked: string[] = [], typed: string[] = [];
  const d: Deps = {
    read: async () => screens[Math.min(i, screens.length - 1)],
    click: async (x, y) => { clicks++; clicked.push(`${x.toFixed(2)},${y.toFixed(2)}`); i++; },
    scroll: async () => { i++; }, type: async (t: string) => { typed.push(t); i++; }, sleep: async () => {}, stopped: () => clicks >= stopAfter, status: () => {},
  };
  return { d, clicked, get typed() { return typed; } };
}
const route: Route = { name: "Labs", approved: true, scrollPages: 2, steps: [{ label: "Chart Review", x: 0.13, y: 0.3, expect: "Encounters" }, { label: "Labs", x: 0.23, y: 0.35, expect: "Lactate" }] };
const s0 = [...BANNER, box("Chart Review", 0.1, 0.3)];
const s1 = [...BANNER, box("Encounters", 0.1, 0.4), box("Labs", 0.2, 0.35)];
const s2 = [...BANNER, box("Lactate 4.1", 0.1, 0.5)];
const s3 = [...BANNER, box("Lactate 2.0", 0.1, 0.5)];

describe("runRoute", () => {
  it("clicks taught steps, verifies, reads pages until bottom", async () => {
    const { d, clicked } = fake([s0, s1, s2, s3, s3]);
    const r = await runRoute(route, d, 0);
    expect(r.ok).toBe(true); expect(clicked).toEqual(["0.13,0.30", "0.23,0.35"]);
    expect(r.pages).toEqual([s2.map((o) => o.text), s3.map((o) => o.text)]);
  });
  it("stops on patient change", async () => {
    const other = [box("Roe, Other", 0.05, 0.05), box("MRN 999", 0.3, 0.05), box("Labs", 0.2, 0.35)];
    const r = await runRoute(route, fake([s0, other]).d, 0);
    expect(r.ok).toBe(false); expect(r.error).toMatch(/banner/);
  });
  it("stops when expected text never appears, or user stops, or unapproved", async () => {
    expect((await runRoute(route, fake([s0, s0, s0, s0]).d, 0)).error).toMatch(/did not appear|Could not find/);
    expect((await runRoute(route, fake([s0, s1, s2], 1).d, 0)).error).toMatch(/stopped by you/);
    expect((await runRoute({ ...route, approved: false }, fake([s0]).d, 0)).error).toMatch(/not approved/);
  });

  it("search step clicks then types and Enter; refuses action words", async () => {
    const r: Route = { name: "Find", approved: true, scrollPages: 0, steps: [{ label: "Search", x: 0.5, y: 0.1, kind: "search", text: "troponin", expect: "Lactate" }] };
    const f = fake([[...BANNER, box("Search", 0.5, 0.1)], [...BANNER, box("Lactate 4.1", 0.1, 0.5)]]);
    const res = await runRoute(r, f.d, 0);
    expect(res.ok).toBe(true);
    expect(f.typed).toEqual(["troponin"]);
    const bad: Route = { name: "Bad", approved: true, scrollPages: 0, steps: [{ label: "Search", x: 0.5, y: 0.1, kind: "search", text: "sign note", expect: "x" }] };
    const f2 = fake([[...BANNER, box("Search", 0.5, 0.1)]]);
    const res2 = await runRoute(bad, f2.d, 0);
    expect(res2.ok).toBe(false); expect(f2.typed).toEqual([]);
  });
});

describe("open patient by MRN, encounter by date", () => {
  it("subst fills templates", () => {
    expect(subst("{{mrn}}", { mrn: "E1234567" })).toBe("E1234567");
    expect(subst("{{missing}}", {})).toBe("");
  });
  it("dateMatches tolerates formats and respects day/month order", () => {
    expect(dateMatches("Office Visit 03/15/2024", "2024-03-15")).toBe(true);
    expect(dateMatches("Visit 3/15/24", "2024-03-15")).toBe(true);
    expect(dateMatches("Visit 03/16/2024", "2024-03-15")).toBe(false);
    expect(dateMatches("Visit 02/01/2024", "2024-01-02")).toBe(false); // Feb 1 is not Jan 2
    expect(dateMatches("Visit 01/02/2024", "2024-01-02")).toBe(true);
  });
  it("findRowByText with the UI step shape (0,0): flags same-date ambiguity and never clicks the banner", () => {
    const banner2 = box("Doe MRN 000 seen 03/15/2024", 0.05, 0.05, 0.4); // date echoed in the top strip
    const rows = [banner2, box("03/15/2024 Office Visit", 0.1, 0.5, 0.3), box("03/15/2024 Telehealth", 0.1, 0.6, 0.3)];
    const amb = findRowByText(rows, "2024-03-15", true, { x: 0, y: 0 });
    expect("error" in amb && amb.error).toMatch(/more than once/);
    const one = findRowByText([banner2, box("03/15/2024 Office Visit", 0.1, 0.5, 0.3)], "2024-03-15", true, { x: 0, y: 0 });
    expect("error" in one).toBe(false);
    if (!("error" in one)) expect(one.y).toBeCloseTo(0.5); // the row, not the banner at 0.05
  });

  it("re-anchors on the MRN step, then reads the opened patient without a false banner-change", async () => {
    // home screen -> after typing MRN the banner becomes the patient -> encounter list -> encounter open
    const home = [box("Epic Hyperspace", 0.05, 0.05), box("Patient Search", 0.3, 0.3)];
    const pt = [box("Doe, Test", 0.05, 0.05), box("MRN E1234567", 0.3, 0.05)];
    const encList = [...pt, box("03/15/2024 Office Visit", 0.1, 0.5, 0.3)];
    const chart = [...pt, box("Encounter 03/15/2024", 0.1, 0.4, 0.3), box("Labs", 0.2, 0.5)];
    const r: Route = { name: "Open", approved: true, scrollPages: 0, steps: [
      { label: "Patient Search", x: 0.33, y: 0.3, kind: "search", text: "{{mrn}}", rebanner: true, expect: "{{mrn}}" },
      { label: "encounter", x: 0.1, y: 0.5, kind: "row", text: "{{encounter_date}}", expect: "Labs" },
    ] };
    const f = fake([home, pt, encList, chart, chart]);
    const res = await runRoute(r, f.d, 0, { mrn: "E1234567", encounter_date: "2024-03-15" });
    expect(res.ok).toBe(true);
    expect(f.typed).toEqual(["E1234567"]);
    // the MRN and date never appear in the log
    expect(res.log.join("\n")).not.toMatch(/E1234567|2024-03-15/);
    expect(res.log.join("\n")).toMatch(/Opened the patient/);
  });

  it("stepFromCursor records a single tab but refuses a whole row or a blocked word", () => {
    const tab = box("Labs", 0.2, 0.35, 0.06);
    const strip = box("Chart Review Results Review Notes Imaging", 0.1, 0.3, 0.5);
    const toolbar = box("Sign", 0.6, 0.3, 0.05);
    const good = stepFromCursor([tab], 0.22, 0.35);
    expect("error" in good).toBe(false);
    if (!("error" in good)) { expect(good.label).toBe("Labs"); expect(good.kind).toBe("click"); }
    expect("error" in stepFromCursor([strip], 0.3, 0.3)).toBe(true); // whole row
    expect("error" in stepFromCursor([toolbar], 0.62, 0.3)).toBe(true); // blocked word
    expect("error" in stepFromCursor([tab], 0.9, 0.9)).toBe(true); // nothing under cursor
  });

  it("fails clearly when the MRN does not show in the banner", async () => {
    const home = [box("Epic", 0.05, 0.05), box("Search", 0.3, 0.3)];
    const wrong = [box("Epic", 0.05, 0.05), box("No results", 0.3, 0.05)];
    const r: Route = { name: "Open", approved: true, scrollPages: 0, steps: [
      { label: "Search", x: 0.33, y: 0.3, kind: "search", text: "{{mrn}}", rebanner: true },
    ] };
    const res = await runRoute(r, fake([home, wrong, wrong]).d, 0, { mrn: "E9999999" });
    expect(res.ok).toBe(false); expect(res.error).toMatch(/confirm the patient/);
    expect(res.error).not.toMatch(/E9999999/);
  });
});
