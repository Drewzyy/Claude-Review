import { describe, it, expect, vi } from "vitest";
import { startDeviceCode, pollToken, refresh, fetchRecentMail, matchMailToProjects, type Mail } from "./outlook";
import { newProject } from "./tracker";

const J = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const cfg = { clientId: "client-1", tenant: "contoso.example" };
const nosleep = async () => {};

describe("device code", () => {
  it("posts form to tenant endpoint", async () => {
    const f = vi.fn().mockResolvedValue(J(200, { user_code: "ABC123", verification_uri: "https://microsoft.com/devicelogin", expires_in: 900, interval: 5, device_code: "dc", message: "m" }));
    const d = await startDeviceCode(cfg, f);
    expect(d.user_code).toBe("ABC123");
    expect(f.mock.calls[0][0]).toBe("https://login.microsoftonline.com/contoso.example/oauth2/v2.0/devicecode");
    const body = new URLSearchParams(f.mock.calls[0][1].body);
    expect(body.get("client_id")).toBe("client-1"); expect(body.get("scope")).toBe("offline_access Mail.Read User.Read");
  });
  it("defaults tenant to organizations", async () => {
    const f = vi.fn().mockResolvedValue(J(200, { device_code: "d", user_code: "u", verification_uri: "v", expires_in: 1, interval: 5 }));
    await startDeviceCode({ clientId: "x" }, f);
    expect(f.mock.calls[0][0]).toContain("/organizations/");
  });
  it("maps admin consent error", async () => {
    const f = vi.fn().mockResolvedValue(J(400, { error: "invalid_request", error_description: "AADSTS65001: The user or administrator has not consented" }));
    await expect(startDeviceCode(cfg, f)).rejects.toThrow(/admin to approve/);
  });
});

describe("pollToken", () => {
  it("pending then success", async () => {
    const f = vi.fn().mockResolvedValueOnce(J(400, { error: "authorization_pending" })).mockResolvedValueOnce(J(400, { error: "slow_down" }))
      .mockResolvedValueOnce(J(200, { access_token: "at", refresh_token: "rt", expires_in: 3600 }));
    const sleep = vi.fn().mockResolvedValue(undefined);
    const t = await pollToken(cfg, "dc", 5, undefined, f, sleep);
    expect(t.access_token).toBe("at"); expect(t.refresh_token).toBe("rt"); expect(t.expires_at).toBeGreaterThan(Date.now());
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([5000, 5000, 10000]);
  });
  it("declined / expired / admin", async () => {
    const run = (b: unknown) => pollToken(cfg, "dc", 1, undefined, vi.fn().mockResolvedValue(J(400, b)), nosleep);
    await expect(run({ error: "authorization_declined" })).rejects.toThrow(/declined/);
    await expect(run({ error: "expired_token" })).rejects.toThrow(/expired/);
    await expect(run({ error: "invalid_grant", error_description: "AADSTS90094: admin consent required" })).rejects.toThrow(/admin to approve/);
  });
  it("aborts", async () => {
    const ac = new AbortController(); ac.abort();
    await expect(pollToken(cfg, "dc", 1, ac.signal, vi.fn(), undefined)).rejects.toThrow(/cancel/i);
  });
});

describe("refresh", () => {
  it("keeps old refresh token if none returned", async () => {
    const f = vi.fn().mockResolvedValue(J(200, { access_token: "new", expires_in: 100 }));
    const t = await refresh(cfg, "old", f);
    expect(t.access_token).toBe("new"); expect(t.refresh_token).toBe("old");
    expect(new URLSearchParams(f.mock.calls[0][1].body).get("grant_type")).toBe("refresh_token");
  });
  it("errors", async () => {
    await expect(refresh(cfg, "old", vi.fn().mockResolvedValue(J(400, { error: "invalid_grant", error_description: "AADSTS70000 x" })))).rejects.toThrow(/sign in again/i);
  });
});

describe("fetchRecentMail", () => {
  it("builds query and maps", async () => {
    const f = vi.fn().mockResolvedValue(J(200, { value: [{ id: "1", subject: "S", from: { emailAddress: { name: "Ann", address: "a@x.example" } }, receivedDateTime: "2026-12-01T00:00:00Z", bodyPreview: "bp", body: { content: "full" } }] }));
    const m = await fetchRecentMail("tok", "2026-11-24T00:00:00.000Z", 25, f);
    expect(m).toEqual([{ id: "1", subject: "S", from: "Ann", received: "2026-12-01T00:00:00Z", bodyPreview: "bp", text: "full" }]);
    const [url, init] = f.mock.calls[0];
    expect(url).toContain("https://graph.microsoft.com/v1.0/me/messages?");
    expect(decodeURIComponent(url)).toContain("$filter=receivedDateTime ge 2026-11-24T00:00:00.000Z"); expect(url).toContain("$top=25");
    expect(init.headers.Authorization).toBe("Bearer tok"); expect(init.headers.Prefer).toBe('outlook.body-content-type="text"');
  });
  it("401 and other errors", async () => {
    await expect(fetchRecentMail("t", "x", 5, vi.fn().mockResolvedValue(J(401, {})))).rejects.toThrow(/sign in/i);
    await expect(fetchRecentMail("t", "x", 5, vi.fn().mockResolvedValue(J(500, { error: { message: "boom" } })))).rejects.toThrow("boom");
  });
});

describe("matchMailToProjects", () => {
  const mail = (subject: string, text = ""): Mail => ({ id: subject, subject, from: "x", received: "", bodyPreview: text, text });
  const a = newProject({ id: "a", name: "Tranexamic Acid Hip Fracture Outcomes", shortId: "STUDY00012" });
  const b = newProject({ id: "b", name: "Hip Arthroplasty Infection Rates", shortId: "" });
  it("matches by short id, case-insensitive", () => {
    expect(matchMailToProjects([mail("Re: study00012 approval")], [a, b])).toMatchObject([{ projectId: "a" }]);
  });
  it("matches by name words, picks best", () => {
    const r = matchMailToProjects([mail("Tranexamic acid dosing question", "about the hip fracture cohort"), mail("Hip arthroplasty infection update")], [a, b]);
    expect(r.map((x) => x.projectId)).toEqual(["a", "b"]);
  });
  it("ignores weak / unmatched", () => {
    expect(matchMailToProjects([mail("Hip lunch on Friday"), mail("Meeting the of and")], [a, b])).toEqual([]);
  });
});
