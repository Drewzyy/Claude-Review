import { describe, it, expect, vi } from "vitest";
import { isWebhookUrl, projectUpdatedMessage, urgencyDigest, sendDiscord, shouldSendDigest } from "./discord";
import { newProject, type Tracker } from "./tracker";

const URL_OK = "https://discord.com/api/webhooks/123456/abcDEF_-token";
const res = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status });

describe("isWebhookUrl", () => {
  it("accepts discord hosts only", () => {
    expect(isWebhookUrl(URL_OK)).toBe(true);
    expect(isWebhookUrl("https://discordapp.com/api/webhooks/1/x")).toBe(true);
    expect(isWebhookUrl("http://discord.com/api/webhooks/1/x")).toBe(false);
    expect(isWebhookUrl("https://evil.com/api/webhooks/1/x")).toBe(false);
    expect(isWebhookUrl("https://discord.com.evil.com/api/webhooks/1/x")).toBe(false);
    expect(isWebhookUrl("")).toBe(false);
  });
});

describe("messages", () => {
  const p = newProject({ name: "Example Study", shortId: "EX-1", phase: 3, notes: "SECRET NOTE" });
  it("update message has name, stage, changes and no notes", () => {
    const m = projectUpdatedMessage(p, ["IRB: Not Started → Submitted"]);
    const s = JSON.stringify(m);
    expect(s).toContain("Example Study (EX-1)"); expect(s).toContain("IRB Review"); expect(s).toContain("Submitted");
    expect(s).not.toContain("SECRET");
  });
  const old = new Date(2026, 0, 1).toISOString();
  const tr: Tracker = {
    projects: [{ ...p, id: "a", updated: "2026-12-07T10:00:00Z" }, { ...p, id: "b", name: "Old One", shortId: "", updated: old }],
    tasks: [
      { id: "1", projectId: "a", who: "Dr. Smith", what: "PRIVATE TEXT", date: "2026-12-01", kind: "email" },
      { id: "2", projectId: "a", who: "Dr. Jones", what: "x", date: "2026-12-08", kind: "email" },
      { id: "3", projectId: "a", who: "Ann", what: "x", date: "2026-11-30", kind: "waiting" },
      { id: "4", projectId: "a", who: "Bob", what: "x", date: "2026-11-20", kind: "waiting" },
      { id: "5", projectId: "a", who: "Cy", what: "x", date: "2026-12-05", kind: "waiting" },
    ],
  };
  it("digest sections and privacy", () => {
    const d = urgencyDigest(tr, "2026-12-08")!;
    const s = JSON.stringify(d);
    expect(s).toContain("Overdue emails"); expect(s).toContain("Dr. Smith"); expect(s).toContain("Emails due today"); expect(s).toContain("Dr. Jones");
    expect(s).toContain("Ann"); expect(s).toContain("Bob"); expect(s).not.toContain("Cy"); expect(s).toContain("Old One");
    expect(s).not.toContain("PRIVATE");
    expect(s.indexOf("Waiting 14+")).toBeGreaterThan(-1);
  });
  it("returns null when nothing urgent", () => {
    expect(urgencyDigest({ projects: [{ ...p, updated: "2026-12-07T00:00:00Z" }], tasks: [] }, "2026-12-08")).toBeNull();
  });
});

describe("sendDiscord", () => {
  const msg = { content: "hi" };
  it("ok on 204 and posts JSON", async () => {
    const f = vi.fn().mockResolvedValue(res(204));
    expect(await sendDiscord(URL_OK, msg, f)).toEqual({ ok: true });
    expect(f.mock.calls[0][1].method).toBe("POST");
    expect(JSON.parse(f.mock.calls[0][1].body)).toEqual(msg);
  });
  it("ok on 200", async () => { expect((await sendDiscord(URL_OK, msg, vi.fn().mockResolvedValue(res(200, {})))).ok).toBe(true); });
  it("retries once on 429", async () => {
    const f = vi.fn().mockResolvedValueOnce(res(429, { retry_after: 0.5 })).mockResolvedValueOnce(res(204));
    const sleep = vi.fn().mockResolvedValue(undefined);
    expect(await sendDiscord(URL_OK, msg, f, sleep)).toEqual({ ok: true });
    expect(f).toHaveBeenCalledTimes(2); expect(sleep).toHaveBeenCalledWith(500);
  });
  it("gives up after second 429", async () => {
    const f = vi.fn().mockResolvedValue(res(429, { retry_after: 1 }));
    const r = await sendDiscord(URL_OK, msg, f, async () => {});
    expect(r.ok).toBe(false); expect(f).toHaveBeenCalledTimes(2);
  });
  it("errors", async () => {
    expect(await sendDiscord(URL_OK, msg, vi.fn().mockResolvedValue(res(404)))).toMatchObject({ ok: false });
    expect(await sendDiscord(URL_OK, msg, vi.fn().mockRejectedValue(new Error("offline")))).toEqual({ ok: false, error: "offline" });
    const f = vi.fn();
    expect(await sendDiscord("https://x.com/a", msg, f)).toMatchObject({ ok: false }); expect(f).not.toHaveBeenCalled();
  });
});

describe("shouldSendDigest", () => {
  const now = new Date("2026-12-08T12:00:00Z");
  it("works", () => {
    expect(shouldSendDigest(undefined, now, 24)).toBe(true);
    expect(shouldSendDigest("2026-12-08T00:00:00Z", now, 24)).toBe(false);
    expect(shouldSendDigest("2026-12-07T11:00:00Z", now, 24)).toBe(true);
    expect(shouldSendDigest("garbage", now, 24)).toBe(true);
    expect(shouldSendDigest(undefined, now, 0)).toBe(false);
  });
});
