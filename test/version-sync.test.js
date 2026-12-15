// Every release must ship the matching extension. These four versions must always agree,
// so "update the app" can never silently leave the Chrome extension behind.
import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
const read = (p) => JSON.parse(readFileSync(p, "utf8")).version;
const toml = () => (readFileSync("src-tauri/Cargo.toml", "utf8").match(/^\s*version\s*=\s*"([^"]+)"/m) || [])[1];

describe("versions stay in lockstep", () => {
  it("package.json, tauri.conf.json, extension/manifest.json and Cargo.toml match", () => {
    const pkg = read("package.json");
    expect(read("src-tauri/tauri.conf.json")).toBe(pkg);
    expect(read("extension/manifest.json")).toBe(pkg);
    expect(toml()).toBe(pkg);
  });
});
