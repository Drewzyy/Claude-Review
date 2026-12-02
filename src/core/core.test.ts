import { describe, it, expect } from "vitest";
import { parseCsv } from "./csv";
import { parseDictionary } from "./redcap";
import { evaluateBranching, visibility } from "./branching";

const DD = `Variable / Field Name,Form Name,Section Header,Field Type,Field Label,"Choices, Calculations, OR Slider Labels",Field Note,Text Validation Type OR Show Slider Number,Text Validation Min,Text Validation Max,Identifier?,Branching Logic (Show field only if...),Required Field?
record_id,demo,,text,Record ID,,,,,,,,
txa,meds,,yesno,Received TXA?,,,,,,,,y
txa_dose,meds,,text,"TXA dose, grams",,,number,0,5,,[txa] = '1',
products,blood,,checkbox,Products,"1, PRBC | 2, FFP | 3, Platelets",,,,,,,
ffp_units,blood,,text,FFP units,,,integer,0,,,[products(2)] = '1',
`;

describe("csv", () => {
  it("handles quotes, commas, newlines, BOM", () => {
    expect(parseCsv('﻿a,"b,c","d ""e""\nf"\r\n1,2,3')).toEqual([["a", "b,c", 'd "e"\nf'], ["1", "2", "3"]]);
  });
});

describe("dictionary", () => {
  const d = parseDictionary(DD);
  it("parses fields and forms", () => {
    expect(d.fields.map((f) => f.variable)).toEqual(["record_id", "txa", "txa_dose", "products", "ffp_units"]);
    expect(d.forms).toEqual(["demo", "meds", "blood"]);
    expect(d.warnings).toEqual([]);
  });
  it("parses choices, yesno, validation, required", () => {
    const by = Object.fromEntries(d.fields.map((f) => [f.variable, f]));
    expect(by.products.choices).toEqual([{ code: "1", label: "PRBC" }, { code: "2", label: "FFP" }, { code: "3", label: "Platelets" }]);
    expect(by.txa.choices[0]).toEqual({ code: "1", label: "Yes" });
    expect(by.txa.required).toBe(true);
    expect(by.txa_dose.validation).toBe("number");
    expect(by.txa_dose.max).toBe("5");
  });
  it("rejects non-dictionaries", () => { expect(() => parseDictionary("a,b\n1,2")).toThrow(); });
});

describe("branching", () => {
  it("reveals conditional fields", () => {
    expect(evaluateBranching("[txa] = '1'", {})).toBe(false);
    expect(evaluateBranching("[txa] = '1'", { txa: "1" })).toBe(true);
    expect(evaluateBranching("[products(2)] = '1'", { products___2: "1" })).toBe(true);
    expect(evaluateBranching("[products(2)] = '0'", {})).toBe(true);
  });
  it("and/or/parens/not/numeric", () => {
    const r = { a: "1", b: "0", age: "17" };
    expect(evaluateBranching("[a]='1' and ([b]='1' or [age] >= 16)", r)).toBe(true);
    expect(evaluateBranching("[a]='1' AND [b]<>'0'", r)).toBe(false);
    expect(evaluateBranching("not([a] = '0')", r)).toBe(true);
    expect(evaluateBranching("[age] > 9", r)).toBe(true); // numeric, not string compare
    expect(evaluateBranching("[missing] > 1", r)).toBe(false);
    expect(evaluateBranching("[missing] = ''", r)).toBe(true);
  });
  it("unknown syntax yields unknown, never a guess", () => {
    expect(visibility("datediff([d1],[d2],'d') > 1", {})).toBe("unknown");
    expect(visibility("[a] = ", {})).toBe("unknown");
  });
});
