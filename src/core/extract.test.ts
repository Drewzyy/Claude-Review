import { describe, it, expect } from "vitest";
import { groupRows, parseOcrOutput, findCandidates } from "./extract";
import { RedcapField } from "./redcap";
const F = (o: Partial<RedcapField>): RedcapField => ({ variable: "x", form: "f", section: "", type: "text", label: "", choices: [], note: "", validation: "", min: "", max: "", identifier: false, branching: "", required: false, ...o });

describe("ocr rows", () => {
  it("joins table cells on the same row, top to bottom", () => {
    expect(groupRows([
      { y: 0.5, x: 0.6, h: 0.02, conf: 1, text: "4.1 mmol/L" }, { y: 0.505, x: 0.1, h: 0.02, conf: 1, text: "Lactate" },
      { y: 0.8, x: 0.1, h: 0.02, conf: 1, text: "Header" },
    ])).toEqual(["Header", "Lactate | 4.1 mmol/L"]);
  });
  it("parses sidecar output", () => {
    const r = parseOcrOutput("0.5\t0.1\t0.02\t0.9\tLactate\n0.5\t0.5\t0.02\t0.3\t2.2\n");
    expect(r.rows).toEqual(["Lactate | 2.2"]); expect(r.lowConf).toBe(1);
  });
});

describe("candidates", () => {
  const lines = ["Lactate | 12/01/2026 1630 | 2.0 mmol/L", "Lactate | 12/01/2026 1432 | 4.1 mmol/L", "Lactate order placed 12/01/2026 1400", "Sodium | 140"];
  it("numbers ranked by time, skipping stamps, honoring exclude", () => {
    const c = findCandidates(lines, F({ validation: "number" }), { variable: "x", primary: [], secondary: [], terms: ["lactate"], exclude: ["order placed"] });
    expect(c.map((x) => x.value)).toEqual(["4.1", "2.0"]);
    expect(c[0].time).toBe("12/01/2026 1432");
  });
  it("yes/no with negation", () => {
    const s = { variable: "x", primary: [], secondary: [], terms: ["TXA"] };
    expect(findCandidates(["TXA 1 g IV given 1432"], F({ type: "yesno" }), s)[0].value).toBe("1");
    const n = findCandidates(["TXA not given per surgeon"], F({ type: "yesno" }), s)[0];
    expect(n.value).toBe("0"); expect(n.negated).toBe(true);
  });
  it("choices and dates", () => {
    const s = { variable: "x", primary: [], secondary: [], terms: ["mechanism"] };
    expect(findCandidates(["Mechanism: Blunt MVC"], F({ type: "radio", choices: [{ code: "1", label: "Blunt" }, { code: "2", label: "Penetrating" }] }), s)[0].value).toBe("1");
    expect(findCandidates(["Arrival 12/01/2026 1432"], F({ validation: "datetime_mdy" }), { ...s, terms: ["arrival"] })[0].value).toBe("12/01/2026 1432");
  });
  it("no terms, no guesses", () => { expect(findCandidates(lines, F({}), undefined)).toEqual([]); });
});
