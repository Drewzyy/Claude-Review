import "fake-indexeddb/auto";
import { describe, it, expect, beforeEach } from "vitest";
import { loadSealed, saveSealed, LEGACY_KEY } from "./store";
import { deviceKey, seal, open } from "./vault";
const mem: Record<string, string> = {};
(globalThis as any).localStorage = { getItem: (k: string) => mem[k] ?? null, setItem: (k: string, v: string) => { mem[k] = v; }, removeItem: (k: string) => { delete mem[k]; } };
describe("store", () => {
  beforeEach(() => { for (const k in mem) delete mem[k]; });
  it("migrates legacy localStorage once, then reads from IndexedDB", async () => {
    const k = await deviceKey(), s = await seal(k, new Uint8Array(0), { hello: "synthetic" });
    mem[LEGACY_KEY] = JSON.stringify(s);
    const got = await loadSealed();
    expect(await open<any>(k, got!)).toEqual({ hello: "synthetic" });
    expect(mem[LEGACY_KEY]).toBeUndefined();
    expect((await loadSealed())!.ct).toBe(s.ct);
  });
  it("saves large data (>5MB)", async () => {
    const k = await deviceKey(), big = "x".repeat(6_000_000);
    await saveSealed(await seal(k, new Uint8Array(0), { big }));
    expect((await open<any>(k, (await loadSealed())!)).big.length).toBe(6_000_000);
  });
});
