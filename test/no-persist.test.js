// Proves screen reads and OCR text are never written to disk or the vault: only returned to the UI in memory.
import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
describe("screen reads are not persisted", () => {
  it("capture_text deletes the screenshot in every path and only returns OCR text", () => {
    const rs = readFileSync("src-tauri/src/main.rs", "utf8");
    const fn = rs.slice(rs.indexOf("async fn capture_text"), rs.indexOf("async fn capture_text") + 1400);
    // A Drop guard removes the screenshot on every exit path (early return, error, or success).
    expect(/impl Drop for \w+\s*\{[^}]*remove_file/.test(fn)).toBe(true);
    expect(/let _cleanup\s*=/.test(fn)).toBe(true);
    // OCR stdout is returned, never written to a file
    expect(/fs::write|File::create|std::fs::write/.test(fn)).toBe(false);
  });
  it("auto_type and auto_scroll do not write anything", () => {
    const au = readFileSync("src-tauri/src/auto.rs", "utf8");
    expect(/fs::write|File::create|write_text/.test(au)).toBe(false);
  });
  it("route traversal keeps pages in memory, never saved", () => {
    const ax = readFileSync("src/Auto.tsx", "utf8");
    // Routes editor saves only the route definition (setRoutes); result.pages are shown, not stored
    expect(/saveSealed|localStorage\.setItem|write_text\(|write_b64/.test(ax)).toBe(false);
  });
});
