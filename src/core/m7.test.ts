import { describe, it, expect } from "vitest";
import { parseRegistry, findRow, previewChanges, applyChanges, serialize, verifySaved } from "./registry";
import { crossCheck } from "./crossfield";
import { parseDictionary } from "./redcap";
import { empty, propose, approve, record, rollback, ranked, isLearned } from "./learning";

const CSV = 'study_id,MRN,arrival,notes,rbc_units\nS001,123456,,"has, comma",\nS002,654321,2026-12-01,,3\n';
describe("registry", () => {
  const r = parseRegistry(CSV);
  it("finds by study id, refuses MRN unless allowed, flags dup", () => {
    expect(findRow(r, "study_id", "S002")).toEqual({ index: 1 });
    expect("error" in findRow(r, "MRN", "123456")).toBe(true);
    expect(findRow(r, "MRN", "123456", true)).toEqual({ index: 0 });
    expect("error" in findRow(parseRegistry("id\nA\nA\n"), "id", "A")).toBe(true);
  });
  it("previews: fill, same, mismatch; unapproved columns refused", () => {
    const p = previewChanges(r, 1, { arrival: "2026-12-01", rbc_units: "4", notes: "x" }, ["arrival", "rbc_units"]);
    expect(p.changes.map((c) => c.kind)).toEqual(["same", "mismatch"]);
    expect(p.errors[0]).toMatch(/not approved/);
  });
  it("applies only fills, round-trips quoting, verifies save", () => {
    const { changes } = previewChanges(r, 0, { arrival: "2026-12-02", rbc_units: "2" }, ["arrival", "rbc_units"]);
    const out = serialize(applyChanges(r, 0, changes));
    expect(out).toContain('"has, comma"');
    expect(verifySaved(r, out, 0, changes)).toEqual([]);
    expect(verifySaved(r, out.replace("S002", "S009"), 0, changes).length).toBe(1);
  });
  it("tsv and duplicate headers", () => {
    expect(parseRegistry("a\tb\n1\t2\n").rows[0]).toEqual(["1", "2"]);
    expect(() => parseRegistry("a,a\n1,2")).toThrow();
  });
});

describe("cross-field (layer 7)", () => {
  const d = parseDictionary(`Variable / Field Name,Form Name,Section Header,Field Type,Field Label,"Choices, Calculations, OR Slider Labels",Field Note,Text Validation Type OR Show Slider Number,Text Validation Min,Text Validation Max,Identifier?,Branching Logic (Show field only if...),Required Field?
txa,m,,yesno,TXA,,,,,,,,y
txa_dose,m,,text,Dose,,,,,,,[txa] = '1',y
tot,m,,text,Total,,,integer,,,,,
a,m,,text,A,,,integer,,,,,
b,m,,text,B,,,integer,,,,,`);
  it("branching consistency and required", () => {
    expect(crossCheck(d.fields, { txa: "0", txa_dose: "1" }, [])).toEqual(["txa_dose has a value but its branching logic hides it"]);
    expect(crossCheck(d.fields, { txa: "1" }, [])).toEqual(["txa_dose is required and empty"]);
  });
  it("sums and date order", () => {
    expect(crossCheck(d.fields, { txa: "0", tot: "5", a: "2", b: "2" }, [{ kind: "sum", total: "tot", parts: ["a", "b"] }])).toHaveLength(1);
    expect(crossCheck(d.fields, { txa: "0", tot: "4", a: "2", b: "2" }, [{ kind: "sum", total: "tot", parts: ["a", "b"] }])).toHaveLength(0);
    expect(crossCheck(d.fields, { txa: "0", a: "2026-12-02", b: "2026-12-01" }, [{ kind: "order", before: "a", after: "b" }])).toHaveLength(1);
  });
});

describe("learning", () => {
  it("versioning, approval, stats, rollback", () => {
    let s = propose(empty(), { variable: "lactate", location: "labs", terms: ["lactate"] }, "training pt 1");
    s = propose(s, { variable: "lactate", location: "abg", terms: ["lactate"] }, "pt 2");
    s = approve(s, "lactate", "labs");
    for (let i = 0; i < 3; i++) s = record(s, "lactate", "labs", "success", "2026-12-02");
    expect(isLearned(s.rules[0])).toBe(true);
    expect(isLearned(s.rules[1])).toBe(false); // not approved
    expect(ranked(s, "lactate")[0].location).toBe("labs");
    const v = s.version; s = propose(s, { variable: "lactate", location: "bad", terms: ["x"] }, "bad");
    s = rollback(s, v);
    expect(s.rules.map((r) => r.location).sort()).toEqual(["abg", "labs"]);
    expect(s.rules.find((r) => r.location === "labs")!.approved).toBe(true);
  });
  it("one success is not learned; identifiers rejected", () => {
    let s = approve(propose(empty(), { variable: "x", location: "labs", terms: [] }, ""), "x", "labs");
    s = record(s, "x", "labs", "success", "d");
    expect(isLearned(s.rules[0])).toBe(false);
    expect(() => propose(empty(), { variable: "x", location: "labs", terms: ["MRN 12345678"] }, "")).toThrow();
  });
});
