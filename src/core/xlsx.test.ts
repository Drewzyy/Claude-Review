import { describe, it, expect } from "vitest";
import * as X from "xlsx";
import { parseRegistry, previewChanges, applyChanges, verifySaved } from "./registry";
describe("excel round trip", () => {
  it("reads first sheet, writes copy, verifies", () => {
    const wb = X.utils.book_new(); X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet([["study_id", "rbc"], ["S1", ""], ["S2", 3]]), "S");
    const read = (b64: string) => { const w = X.read(b64, { type: "base64" }); return X.utils.sheet_to_csv(w.Sheets[w.SheetNames[0]], { blankrows: false }); };
    const reg = parseRegistry(read(X.write(wb, { type: "base64", bookType: "xlsx" })), ",");
    const { changes } = previewChanges(reg, 0, { rbc: "2" }, ["rbc"]);
    const next = applyChanges(reg, 0, changes), out = X.utils.book_new();
    X.utils.book_append_sheet(out, X.utils.aoa_to_sheet([next.headers, ...next.rows]), "Registry");
    expect(verifySaved(reg, read(X.write(out, { type: "base64", bookType: "xlsx" })), 0, changes)).toEqual([]);
  });
});
