// Microsoft Graph mail via OAuth device code flow (public client: no secret, no redirect).
import { httpFetch, type FetchLike } from "./net";
import type { Project } from "./tracker";

export interface OutlookCfg { clientId: string; tenant?: string }
export interface Tokens { access_token: string; refresh_token: string; expires_at: number }
export interface DeviceCode { user_code: string; verification_uri: string; expires_in: number; interval: number; device_code: string; message: string }
export interface Mail { id: string; subject: string; from: string; received: string; bodyPreview: string; text: string }
export const SCOPES = "offline_access Mail.Read User.Read";
const authority = (c: OutlookCfg) => `https://login.microsoftonline.com/${encodeURIComponent((c.tenant || "organizations").trim() || "organizations")}/oauth2/v2.0`;
const form = (o: Record<string, string>) => new URLSearchParams(o).toString();
const FORM_HDR = { "Content-Type": "application/x-www-form-urlencoded" };
const ADMIN = "Your organization requires an admin to approve this app. Ask your IT to grant consent for it (Mail.Read, User.Read).";

export function humanError(j: any, status?: number): string {
  const code = String(j?.error ?? ""), desc = String(j?.error_description ?? "");
  if (/AADSTS65001|AADSTS90094|AADSTS650057/.test(desc) || code === "consent_required" || (/admin/i.test(desc) && /consent|approv/i.test(desc))) return ADMIN;
  if (/AADSTS700016/.test(desc)) return "Client ID not found in this tenant. Check the Client ID and Tenant.";
  if (code === "invalid_client" || /AADSTS7000218/.test(desc)) return "This app is not set up as a public client. In Entra, enable Authentication > Allow public client flows.";
  if (code === "invalid_grant") return "Sign-in expired. Please sign in again.";
  return desc.split(/\r?\n/)[0] || code || (status ? `HTTP ${status}` : "Unknown error");
}

async function readJson(r: Response): Promise<any> { try { return await r.json(); } catch { return {}; } }
const toTokens = (j: any, prevRefresh?: string): Tokens => ({ access_token: j.access_token, refresh_token: j.refresh_token ?? prevRefresh ?? "", expires_at: Date.now() + (Number(j.expires_in) || 3600) * 1000 });

export async function startDeviceCode(cfg: OutlookCfg, f: FetchLike = httpFetch): Promise<DeviceCode> {
  if (!cfg.clientId?.trim()) throw new Error("Enter a Client ID first");
  const r = await f(`${authority(cfg)}/devicecode`, { method: "POST", headers: FORM_HDR, body: form({ client_id: cfg.clientId.trim(), scope: SCOPES }) });
  const j = await readJson(r);
  if (!r.ok || !j.device_code) throw new Error(humanError(j, r.status));
  return { user_code: j.user_code, verification_uri: j.verification_uri, expires_in: j.expires_in, interval: j.interval || 5, device_code: j.device_code, message: j.message ?? "" };
}

const sleepAbortable = (ms: number, signal?: AbortSignal) => new Promise<void>((res, rej) => {
  if (signal?.aborted) return rej(new Error("Sign-in cancelled"));
  const t = setTimeout(() => { signal?.removeEventListener("abort", ab); res(); }, ms);
  const ab = () => { clearTimeout(t); rej(new Error("Sign-in cancelled")); };
  signal?.addEventListener("abort", ab, { once: true });
});

/** Polls until the user finishes sign-in. Throws Error with a human message. */
export async function pollToken(cfg: OutlookCfg, device_code: string, interval: number, signal?: AbortSignal, f: FetchLike = httpFetch, sleep: (ms: number, s?: AbortSignal) => Promise<void> = sleepAbortable): Promise<Tokens> {
  let wait = Math.max(1, interval || 5);
  for (;;) {
    await sleep(wait * 1000, signal);
    if (signal?.aborted) throw new Error("Sign-in cancelled");
    const r = await f(`${authority(cfg)}/token`, { method: "POST", headers: FORM_HDR, signal, body: form({ grant_type: "urn:ietf:params:oauth:grant-type:device_code", client_id: cfg.clientId.trim(), device_code }) });
    const j = await readJson(r);
    if (r.ok && j.access_token) return toTokens(j);
    switch (j.error) {
      case "authorization_pending": continue;
      case "slow_down": wait += 5; continue;
      case "expired_token": case "code_expired": throw new Error("The sign-in code expired. Start again.");
      case "authorization_declined": throw new Error("Sign-in was declined.");
      case "bad_verification_code": throw new Error("Invalid device code. Start again.");
      default: throw new Error(humanError(j, r.status));
    }
  }
}

export async function refresh(cfg: OutlookCfg, refresh_token: string, f: FetchLike = httpFetch): Promise<Tokens> {
  const r = await f(`${authority(cfg)}/token`, { method: "POST", headers: FORM_HDR, body: form({ grant_type: "refresh_token", client_id: cfg.clientId.trim(), refresh_token, scope: SCOPES }) });
  const j = await readJson(r);
  if (!r.ok || !j.access_token) throw new Error(humanError(j, r.status));
  return toTokens(j, refresh_token);
}

export async function fetchRecentMail(token: string, sinceISO: string, top = 50, f: FetchLike = httpFetch, maxPages = 6): Promise<Mail[]> {
  // Follow @odata.nextLink so a window with more than `top` messages is not silently truncated (the caller advances lastSync).
  const q = `$filter=${encodeURIComponent(`receivedDateTime ge ${sinceISO}`)}&$top=${top}&$select=subject,from,receivedDateTime,bodyPreview,body&$orderby=${encodeURIComponent("receivedDateTime desc")}`;
  let url: string | null = `https://graph.microsoft.com/v1.0/me/messages?${q}`;
  const out: Mail[] = [];
  for (let page = 0; url && page < maxPages; page++) {
    const r = await f(url, { headers: { Authorization: `Bearer ${token}`, Prefer: 'outlook.body-content-type="text"' } });
    const j = await readJson(r);
    if (!r.ok) throw new Error(r.status === 401 ? "Outlook session expired. Sign in again." : j?.error?.message || `Microsoft Graph error (HTTP ${r.status})`);
    for (const m of (j.value ?? [])) out.push({ id: m.id, subject: m.subject ?? "", from: m.from?.emailAddress?.name || m.from?.emailAddress?.address || "", received: m.receivedDateTime ?? "", bodyPreview: m.bodyPreview ?? "", text: m.body?.content ?? m.bodyPreview ?? "" });
    url = j["@odata.nextLink"] ?? null;
  }
  return out;
}

// ---------- matching ----------
const STOP = new Set("a an and the of for in on at to with by from or as is are be study studies project analysis review retrospective outcomes outcome patients patient data trial using among after before between versus vs".split(" "));
const sig = (s: string) => [...new Set((s.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((w) => w.length >= 3 && !STOP.has(w)))];
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function matchMailToProjects(mails: Mail[], projects: Project[]): { projectId: string; mail: Mail }[] {
  const prepared = projects.map((p) => {
    const id = p.shortId?.trim();
    return { p, idRe: id && id.length >= 3 ? new RegExp(`(?<![A-Za-z0-9])${esc(id)}(?![A-Za-z0-9])`, "i") : null, words: sig(p.name ?? "") };
  });
  const out: { projectId: string; mail: Mail }[] = [];
  for (const mail of mails) {
    const hay = `${mail.subject}\n${mail.text || mail.bodyPreview}`;
    const have = new Set(sig(hay));
    let best: { id: string; score: number } | null = null;
    for (const { p, idRe, words } of prepared) {
      let score = 0;
      if (idRe && idRe.test(hay)) score = 1000;
      else if (words.length >= 2) { const n = words.filter((w) => have.has(w)).length; if (n >= 2) score = n * 10 + n / words.length; }
      if (score > 0 && (!best || score > best.score)) best = { id: p.id, score };
    }
    if (best) out.push({ projectId: best.id, mail });
  }
  return out;
}
