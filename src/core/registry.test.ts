import { describe, it, expect } from "vitest";
import { suggestMap, patientVars, parseRegistry, guessColumns, headerRow, findRow } from "./registry";

const fields = [
  { variable: "age_at_dx", label: "Age at diagnosis" },
  { variable: "sex", label: "Sex" },
  { variable: "ecog", label: "ECOG performance status" },
  { variable: "mrn", label: "Medical record number" },
];

describe("header row detection", () => {
  it("returns 0 when the first row is already the header", () => {
    expect(headerRow([["record_id", "mrn", "age"], ["S1", "123", "40"]])).toBe(0);
  });
  it("skips a title banner and finds the real header row", () => {
    // Shaped like a real registry export: a few banner lines, then the header, then patients.
    const text = ["Trauma Registry Export", "", "Generated 2026", "", "",
      "record_id,mrn,arr_date,iss",
      "S1,1001,2026-01-02,25",
      "S2,1002,2026-01-03,16"].join("\n");
    const r = parseRegistry(text);
    expect(r.headers).toEqual(["record_id", "mrn", "arr_date", "iss"]);
    expect(r.rows.length).toBe(2);
    expect(r.rows[0]).toEqual(["S1", "1001", "2026-01-02", "25"]);
  });
});

describe("registry with no study-id column (MRN-keyed)", () => {
  // Shaped like the real export: banner rows, a blank leading column, MRN present, no study id.
  const text = ["Registry Export", "", "", "", "", "", "", "",
    ",MRN,Arr Date,ISS",
    ",1001,2026-01-02,25",
    ",1002,2026-01-03,16"].join("\n");
  it("falls back to MRN as the key and skips the blank leading column", () => {
    const r = parseRegistry(text);
    const g = guessColumns(r.headers);
    expect(g.idCol).toBe("MRN");
    expect(g.mrnCol).toBe("MRN");
  });
  it("finds the right row by MRN only when identifier matching is approved", () => {
    const r = parseRegistry(text);
    expect(findRow(r, "MRN", "1002")).toEqual({ error: "Matching on 'MRN' needs explicit approval" });
    expect(findRow(r, "MRN", "1002", true)).toEqual({ index: 1 });
  });
});

describe("suggestMap", () => {
  it("matches exact normalized names and labels, skips the id column", () => {
    const m = suggestMap(["MRN", "Sex", "Age at Diagnosis"], fields, {}, "MRN");
    expect(m["MRN"]).toBeUndefined(); // id column is never mapped
    expect(m["Sex"]).toBe("sex");
    expect(m["Age at Diagnosis"]).toBe("age_at_dx");
  });
  it("leaves columns the user already mapped untouched and does not reuse a variable", () => {
    const m = suggestMap(["Sex", "Gender"], fields, { Gender: "sex" }, "ID");
    expect(m["Gender"]).toBeUndefined(); // already mapped
    expect(m["Sex"]).toBeUndefined(); // sex already used by Gender
  });
  it("does not invent a match when nothing is close", () => {
    const m = suggestMap(["Hospital billing code"], fields, {}, "ID");
    expect(m["Hospital billing code"]).toBeUndefined();
  });
  it("matches on label token overlap", () => {
    const m = suggestMap(["Performance status"], fields, {}, "ID");
    expect(m["Performance status"]).toBe("ecog");
  });
  it("does not map a date column to a same-root but different field", () => {
    const f = [{ variable: "surgery_type", label: "Surgery type" }, { variable: "surgery_date", label: "Surgery date" }];
    expect(suggestMap(["Surgery date"], f, {}, "ID")["Surgery date"]).toBe("surgery_date");
    expect(suggestMap(["Surgery date"], [f[0]], {}, "ID")["Surgery date"]).toBeUndefined();
  });
});

describe("guessColumns", () => {
  it("picks record id, MRN and encounter date from common headers", () => {
    const g = guessColumns(["Record ID", "MRN", "Surgery Date", "ECOG"]);
    expect(g).toEqual({ idCol: "Record ID", mrnCol: "MRN", dateCol: "Surgery Date" });
  });
  it("falls back to MRN as the key when there is no study-id column", () => {
    // MRN is the only per-patient identifier here; a column like Age would collide across patients.
    // findRow still refuses MRN matching until the user approves it, so the safeguard stays.
    const g = guessColumns(["MRN", "Age", "Visit Date"]);
    expect(g.mrnCol).toBe("MRN");
    expect(g.dateCol).toBe("Visit Date");
    expect(g.idCol).toBe("MRN");
  });
  it("prefers a real study-id column over MRN when one exists", () => {
    expect(guessColumns(["Study ID", "MRN", "Age"]).idCol).toBe("Study ID");
  });
});

describe("patientVars", () => {
  const reg = parseRegistry("record,MRN,Surgery Date\n101,E12345,2024-03-15\n102,E67890,2024-04-01\n");
  it("pulls the MRN and date for a record id from the chosen columns", () => {
    const v = patientVars(reg, { idCol: "record", mrnCol: "MRN", dateCol: "Surgery Date" }, "102");
    expect(v).toMatchObject({ mrn: "E67890", encounter_date: "2024-04-01", found: true });
  });
  it("returns not found for an unknown id and blanks when columns are unset", () => {
    expect(patientVars(reg, { idCol: "record", mrnCol: "MRN" }, "999").found).toBe(false);
    expect(patientVars(reg, { idCol: "record" }, "101")).toMatchObject({ mrn: "", encounter_date: "", found: true });
  });
});
