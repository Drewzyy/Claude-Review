// Discord webhook notifications. PRIVACY: project name/short ID, stage, status changes, collaborator names (who to email) and due dates only. Never patient data, email text or notes.
import { PHASES, daysBetween, type Project, type Tracker } from "./tracker";
import { httpFetch, type FetchLike } from "./net";

export interface DiscordMessage { content?: string; embeds?: { title?: string; description?: string; color?: number; footer?: { text: string } }[] }
export type SendResult = { ok: true } | { ok: false; error: string };

export const isWebhookUrl = (u: string | undefined | null): boolean =>
  !!u && /^https:\/\/(discord|discordapp)\.com\/api\/webhooks\/[^\s/]+\/[^\s/]+\/?$/.test(u.trim());

const label = (p: Project) => p.shortId ? `${p.name || "Untitled"} (${p.shortId})` : p.name || "Untitled";
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

export function projectUpdatedMessage(project: Project, appliedChanges: string[]): DiscordMessage {
  const stage = PHASES[project.phase - 1] ?? "";
  const lines = appliedChanges.map((c) => `• ${c}`);
  return { embeds: [{
    title: clip(`Project updated: ${label(project)}`, 250),
    description: clip([`Stage: ${stage}`, ...(lines.length ? lines : ["No status changes"])].join("\n"), 3500),
    color: 0x7aa2ff,
  }] };
}

export function urgencyDigest(tracker: Tracker, today: string): DiscordMessage | null {
  const pname = (id: string | null) => { const p = tracker.projects.find((x) => x.id === id); return p ? label(p) : "No project"; };
  const overdue: string[] = [], dueToday: string[] = [], warn: string[] = [], urgent: string[] = [], stale: string[] = [];
  for (const t of tracker.tasks) {
    if (!t.date) continue;
    if (t.kind === "email") {
      if (t.date < today) overdue.push(`${t.who} (${pname(t.projectId)}), due ${t.date}`);
      else if (t.date === today) dueToday.push(`${t.who} (${pname(t.projectId)})`);
    } else {
      const d = daysBetween(t.date, today);
      if (d >= 14) urgent.push(`${t.who} (${pname(t.projectId)}), ${d} days`);
      else if (d >= 7) warn.push(`${t.who} (${pname(t.projectId)}), ${d} days`);
    }
  }
  for (const p of tracker.projects) {
    const u = (p.updated || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(u)) continue;
    const d = daysBetween(u, today);
    if (d >= 30) stale.push(`${label(p)}, ${d} days`);
  }
  const sec = (title: string, items: string[]) => items.length ? `**${title} (${items.length})**\n${items.slice(0, 10).map((i) => `• ${i}`).join("\n")}${items.length > 10 ? `\n…and ${items.length - 10} more` : ""}` : "";
  const parts = [sec("Overdue emails", overdue), sec("Emails due today", dueToday), sec("Waiting 14+ days (urgent)", urgent), sec("Waiting 7+ days", warn), sec("No update in 30+ days", stale)].filter(Boolean);
  if (!parts.length) return null;
  return { embeds: [{ title: `Urgency digest, ${today}`, description: clip(parts.join("\n\n"), 3800), color: urgent.length || overdue.length ? 0xff6b6b : 0xff9a3c }] };
}

export async function sendDiscord(url: string, msg: DiscordMessage, fetchImpl: FetchLike = httpFetch, sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): Promise<SendResult> {
  if (!isWebhookUrl(url)) return { ok: false, error: "Not a valid Discord webhook URL" };
  const post = () => fetchImpl(url.trim(), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(msg) });
  try {
    let r = await post();
    if (r.status === 429) {
      let wait = 1;
      try { const j = await r.json(); if (typeof j?.retry_after === "number") wait = j.retry_after; } catch { /* default */ }
      if (wait > 30) return { ok: false, error: `Discord rate limit, retry in ${Math.ceil(wait)}s` };
      await sleep(Math.ceil(wait * 1000));
      r = await post();
    }
    if (r.status === 204 || r.status === 200) return { ok: true };
    if (r.status === 404) return { ok: false, error: "Webhook not found (deleted or wrong URL)" };
    if (r.status === 429) return { ok: false, error: "Discord rate limit, try again shortly" };
    return { ok: false, error: `Discord returned HTTP ${r.status}` };
  } catch (e: any) {
    return { ok: false, error: String(e?.message ?? e) };
  }
}

export function shouldSendDigest(lastSentISO: string | undefined, now: Date, everyHours: number): boolean {
  if (!(everyHours > 0)) return false;
  if (!lastSentISO) return true;
  const t = Date.parse(lastSentISO);
  if (isNaN(t)) return true;
  return now.getTime() - t >= everyHours * 3600_000;
}
