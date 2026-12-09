// WKWebView (the Mac app) makes window.confirm/alert/prompt async and ignores window.open and <a download>.
// Using them as if synchronous silently fails or deletes without asking. Keep them out of src/ (files.ts has a browser-only fallback).
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "fs";
import { join } from "path";
const files = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) && !/\.test\./.test(f) ? [p] : []; });
describe("webview-safe UI", () => {
  it("no confirm/alert/prompt/window.open/download-link outside files.ts", () => {
    const pats = [/\bconfirm\(/, /\balert\(/, /\bprompt\(/, /window\.open\(/, /\.download\s*=/, /\["download"\]/];
    const bad = files("src").filter((f) => !f.endsWith("files.ts")).flatMap((f) => {
      const s = readFileSync(f, "utf8").replace(/\/\/[^\n]*/g, ""); // strip line comments
      return pats.filter((r) => r.test(s)).map((r) => `${f}: ${r}`);
    });
    expect(bad).toEqual([]);
  });
});
