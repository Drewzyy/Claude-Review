import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const src = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "bridge.js"), "utf8");
const g = {};
new Function("globalThis", src)(g);
const { semverNewer } = g.CPBridge;

describe("semverNewer", () => {
  it("compares numerically", () => {
    expect(semverNewer("0.9.3", "0.9.2")).toBe(true);
    expect(semverNewer("0.10.0", "0.9.9")).toBe(true);
    expect(semverNewer("0.9.10", "0.9.9")).toBe(true); // two-digit patch must beat single digit
    expect(semverNewer("1.0.0", "0.99.99")).toBe(true);
  });
  it("is strict and tolerant", () => {
    expect(semverNewer("0.9.2", "0.9.2")).toBe(false);
    expect(semverNewer("0.9.1", "0.9.2")).toBe(false);
    expect(semverNewer("0.9", "0.9.0")).toBe(false);
    expect(semverNewer(undefined, "0.9.2")).toBe(false);
  });
});
