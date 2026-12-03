import { describe, it, expect } from "vitest";
import { deriveKey, newSalt, seal, open, saltOf } from "./vault";
describe("vault", () => {
  it("round-trips, rejects wrong passphrase and tampering", async () => {
    const salt = newSalt(), k = await deriveKey("correct horse", salt);
    const s = await seal(k, salt, { a: 1, txt: "lactate 4.1" });
    expect(s.ct).not.toContain("lactate");
    expect(await open(await deriveKey("correct horse", saltOf(s)), s)).toEqual({ a: 1, txt: "lactate 4.1" });
    await expect(open(await deriveKey("wrong", saltOf(s)), s)).rejects.toThrow();
    const bad = { ...s, ct: s.ct.slice(0, -4) + (s.ct.endsWith("AAAA") ? "BBBB" : "AAAA") };
    await expect(open(k, bad)).rejects.toThrow();
    const s2 = await seal(k, salt, { a: 1 }); expect(s2.iv).not.toBe(s.iv);
  }, 20000);
});
