import { describe, it, expect } from "vitest";
import { parseStamp, windowFrom, place, formatForRedcap } from "./time";
import { validateValue } from "./validate";
import { RedcapField } from "./redcap";
import { reconcile, TxEvent, canonicalProduct } from "./transfusion";
import { resolveAbsence, Study } from "./study";
import study from "./fixture_study.json";

const S = study as Study, R = S.transfusion!;
const T = (s: string) => parseStamp(s)!;

describe("time", () => {
  it("parses Epic formats without timezone drift", () => {
    expect(T("12/01/2026 1432").min).toBe(T("2026-12-01 14:32").min);
    expect(T("12/1/2026 2:32 PM").min).toBe(T("2026-12-01 14:32").min);
    expect(T("12/1/2026 12:05 AM").min).toBe(T("2026-12-01 00:05").min);
    expect(parseStamp("12/01/2026")!.hasTime).toBe(false);
  });
  it("rejects ambiguous or impossible", () => {
    expect(parseStamp("12/1/26 1432")).toBeNull();
    expect(parseStamp("12/1/26 1432", { twoDigitYearPivot: 50 })!.min).toBe(T("2026-12-01 14:32").min);
    expect(parseStamp("02/31/2026")).toBeNull();
    expect(parseStamp("13/01/2026")).toBeNull();
    expect(parseStamp("yesterday")).toBeNull();
  });
  it("window boundaries are explicit", () => {
    const w = windowFrom(T("2026-12-01 10:00"), 0, 240); // [10:00, 14:00)
    expect(place(T("2026-12-01 10:00"), w)).toBe("in");
    expect(place(T("2026-12-01 14:00"), w)).toBe("after");
    expect(place(T("2026-12-01 09:59"), w)).toBe("before");
    expect(place(parseStamp("12/01/2026"), w)).toBe("unknown"); // date only, same day
    expect(place(null, w)).toBe("unknown");
  });
  it("formats for REDCap and never invents a time", () => {
    expect(formatForRedcap(T("2026-12-01 14:32"), "datetime_mdy")).toBe("12-01-2026 14:32");
    expect(formatForRedcap(T("2026-12-01 14:32"), "date_ymd")).toBe("2026-12-01");
    expect(formatForRedcap(parseStamp("12/01/2026")!, "datetime_mdy")).toBeNull();
  });
});

const F = (o: Partial<RedcapField>): RedcapField => ({ variable: "x", form: "f", section: "", type: "text", label: "", choices: [], note: "", validation: "", min: "", max: "", identifier: false, branching: "", required: false, ...o });
describe("validate (layer 5)", () => {
  it("choices and checkboxes", () => {
    const r = F({ type: "radio", choices: [{ code: "1", label: "Yes" }, { code: "0", label: "No" }] });
    expect(validateValue(r, "1").ok).toBe(true);
    expect(validateValue(r, "2").ok).toBe(false);
    const c = F({ type: "checkbox", choices: [{ code: "1", label: "A" }, { code: "2", label: "B" }] });
    expect(validateValue(c, ["1", "2"]).value).toBe("1,2");
    expect(validateValue(c, ["3"]).ok).toBe(false);
  });
  it("numbers, decimals, ranges", () => {
    expect(validateValue(F({ validation: "integer", min: "0", max: "50" }), "4").ok).toBe(true);
    expect(validateValue(F({ validation: "integer" }), "4.5").ok).toBe(false);
    expect(validateValue(F({ validation: "number", max: "5" }), "6").ok).toBe(false);
    expect(validateValue(F({ validation: "number_1dp" }), "2").value).toBe("2.0");
    expect(validateValue(F({ validation: "number_1dp" }), "2.35").ok).toBe(false); // no silent rounding
  });
  it("dates in display format, today bounds flagged", () => {
    expect(validateValue(F({ validation: "date_mdy" }), "2026-12-01").value).toBe("12-01-2026");
    expect(validateValue(F({ validation: "datetime_ymd" }), "12/01/2026").ok).toBe(false);
    const t = validateValue(F({ validation: "date_ymd", max: "today" }), "2026-12-01");
    expect(t.ok).toBe(true); expect(t.warnings.length).toBe(1);
  });
  it("never enters calc fields", () => { expect(validateValue(F({ type: "calc" }), "1").ok).toBe(false); });
});

describe("missing data states", () => {
  const txa = S.fields.find((f) => f.variable === "txa_given")!, lac = S.fields.find((f) => f.variable === "arrival_lactate")!;
  it("NOT_DOCUMENTED only after required search", () => {
    expect(resolveAbsence(txa, ["mar"]).state).toBe("NOT_FOUND");
    const r = resolveAbsence(txa, ["mar", "anesthesia_mar"]);
    expect(r.state).toBe("NOT_DOCUMENTED"); expect(r.value).toBe("0");
  });
  it("no absence rule => blank", () => { expect(resolveAbsence(lac, ["labs", "abg"]).value).toBeUndefined(); });
});

describe("transfusion", () => {
  const w = windowFrom(T("2026-12-01 10:00"), 0, 240);
  let n = 0;
  const e = (o: Partial<TxEvent>): TxEvent => ({ id: String(n++), kind: "administration", product: "RBC", source: "bloodbank", excerpt: "", ...o });
  const run = (ev: TxEvent[]) => reconcile(ev, R, w);
  const tot = (ev: TxEvent[], p = "RBC") => run(ev).totals.find((t) => t.product === p)!;

  it("product synonyms", () => { expect(canonicalProduct("2 units PRBC given", R)).toBe("RBC"); expect(canonicalProduct("FFP thawed", R)).toBe("FFP"); });
  it("order without administration is not counted", () => {
    const r = run([e({ kind: "order", unitNumber: "W1" })]);
    expect(r.units[0].status).toBe("ORDERED_NOT_ADMINISTERED");
    expect(r.totals.find((t) => t.product === "RBC")!.count).toBeNull(); // no admin evidence: absence rule decides
  });
  it("issued but not given is not counted", () => {
    expect(run([e({ kind: "issue", unitNumber: "W1", start: T("2026-12-01 10:30") })]).units[0].status).toBe("ISSUED_NOT_CONFIRMED");
  });
  it("same unit across sources counted once", () => {
    const t = tot([e({ unitNumber: "W1", start: T("2026-12-01 10:30") }), e({ unitNumber: "W1", source: "anesthesia_mar", start: T("2026-12-01 10:35") }), e({ unitNumber: "W2", start: T("2026-12-01 11:00") })]);
    expect(t.count).toBe(2); expect(t.verified).toBe(true);
  });
  it("admin found outside blood bank only: unconfirmed, count left blank", () => {
    const r = run([e({ source: "nursing_note", unitNumber: "W9", start: T("2026-12-01 11:00") })]);
    expect(r.units[0].status).toBe("DOCUMENTED_UNCONFIRMED");
    expect(r.totals.find((t) => t.product === "RBC")!.count).toBeNull();
  });
  it("two independent non-confirming sources corroborate", () => {
    expect(run([e({ source: "nursing_note", unitNumber: "W9", start: T("2026-12-01 11:00") }), e({ source: "anesthesia_mar", unitNumber: "W9", start: T("2026-12-01 11:02") })]).units[0].status).toBe("CONFIRMED_ADMINISTERED");
  });
  it("boundary crossing and outside window", () => {
    expect(tot([e({ unitNumber: "W1", start: T("2026-12-01 14:00") })]).count).toBe(0); // end exclusive
    const t = tot([e({ unitNumber: "W1", start: T("2026-12-01 13:30") }), e({ unitNumber: "W1", source: "anesthesia_mar", start: T("2026-12-01 14:45") })]);
    expect(t.count).toBeNull(); expect(t.reasons.join()).toMatch(/window unknown/);
  });
  it("missing quantity or mL without conversion stays blank", () => {
    expect(tot([e({ start: T("2026-12-01 11:00") })]).count).toBeNull();
    expect(tot([e({ quantity: 300, qtyUnit: "mL", start: T("2026-12-01 11:00") })]).count).toBeNull();
    expect(reconcile([e({ quantity: 600, qtyUnit: "mL", start: T("2026-12-01 11:00") })], { ...R, mlPerUnit: { RBC: 300 } }, w).totals[0].count).toBe(2);
  });
  it("un-numbered entries near each other flagged, not merged", () => {
    const t = tot([e({ quantity: 1, qtyUnit: "unit", start: T("2026-12-01 11:00") }), e({ source: "anesthesia_mar", quantity: 1, qtyUnit: "unit", start: T("2026-12-01 11:10") })]);
    expect(t.count).toBeNull(); expect(t.reasons.join()).toMatch(/duplicate/);
  });
  it("given and returned conflicts", () => {
    expect(run([e({ unitNumber: "W1", start: T("2026-12-01 11:00") }), e({ kind: "returned", unitNumber: "W1" })]).units[0].status).toBe("CONFLICT");
  });
  it("no evidence => null, not zero", () => { const t = tot([]); expect(t.found).toBe(false); expect(t.count).toBeNull(); });
});
import { cleanRules } from "./study";
import def from "../../studies/default.json";
describe("migration", () => {
  it("drops the old synthetic example rules, keeps real ones", () => {
    expect(cleanRules(S, def as Study).fields).toEqual([]);
    const real = { ...S, name: "Example Study v2" };
    expect(cleanRules(real, def as Study)).toBe(real);
  });
});
