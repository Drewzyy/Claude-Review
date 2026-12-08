// The Mac app's webview (WKWebView) silently ignores these, which made buttons look dead. Keep them out of the UI.
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "fs";
import { join } from "path";
const files = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) && !/\.test\./.test(f) ? [p] : []; });
describe("webview-safe UI", () => {
  it("no prompt(), window.open or download links outside files.ts", () => {
    const bad = files("src").filter((f) => !f.endsWith("files.ts")).flatMap((f) => {
      const s = readFileSync(f, "utf8");
      return [/\bprompt\(/, /window\.open\(/, /\.download\s*=/].filter((r) => r.test(s)).map((r) => `${f}: ${r}`);
    });
    expect(bad).toEqual([]);
  });
});
