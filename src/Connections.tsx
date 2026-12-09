import { useEffect, useRef, useState } from "react";
import { ymd, type Tracker } from "./core/tracker";
import { isWebhookUrl, sendDiscord, urgencyDigest } from "./core/discord";
import { startDeviceCode, pollToken, refresh, fetchRecentMail, matchMailToProjects, type DeviceCode, type Tokens } from "./core/outlook";


export type ConnSettings = {
  discordUrl?: string; notifyUpdates?: boolean; notifyDigest?: boolean; digestHours?: number; lastDigest?: string;
  outlook?: { clientId: string; tenant: string; tokens?: Tokens; lastSync?: string };
};
type Props = {
  cfg: ConnSettings; setCfg: (c: ConnSettings) => void; tracker: Tracker;
  onMailUpdates: (items: { projectId: string; text: string; source: string }[]) => void;
};

const inTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
const msg = (e: unknown) => String((e as any)?.message ?? e);

export default function Connections({ cfg, setCfg, tracker, onMailUpdates }: Props) {
  const cfgRef = useRef(cfg); cfgRef.current = cfg;
  const upd = (patch: Partial<ConnSettings>) => setCfg({ ...cfgRef.current, ...patch });

  // ----- Discord -----
  const [testMsg, setTestMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const url = cfg.discordUrl ?? "";
  const urlOk = isWebhookUrl(url);
  const sendTest = async () => {
    setTesting(true); setTestMsg(null);
    const digest = urgencyDigest(tracker, ymd(new Date()));
    const r = await sendDiscord(url, digest ?? { embeds: [{ title: "ChartPilot test", description: "Connection works. Nothing urgent right now.", color: 0x4cc38a }] });
    setTestMsg(r.ok ? { ok: true, text: "Sent. Check your Discord channel." } : { ok: false, text: r.error });
    setTesting(false);
  };

  // ----- Outlook -----
  const ol = cfg.outlook ?? { clientId: "", tenant: "organizations" };
  const setOl = (patch: Partial<NonNullable<ConnSettings["outlook"]>>) => upd({ outlook: { ...(cfgRef.current.outlook ?? { clientId: "", tenant: "organizations" }), ...patch } });
  const [dc, setDc] = useState<DeviceCode | null>(null);
  const [olErr, setOlErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [result, setResult] = useState("");
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => () => abortRef.current?.abort(), []);

  const signIn = async () => {
    setOlErr(""); setResult(""); setBusy(true); setCopied(false);
    const ac = new AbortController(); abortRef.current?.abort(); abortRef.current = ac;
    try {
      const o = { clientId: ol.clientId.trim(), tenant: ol.tenant.trim() || "organizations" };
      const d = await startDeviceCode(o);
      if (ac.signal.aborted) return;
      setDc(d);
      const tokens = await pollToken(o, d.device_code, d.interval, ac.signal);
      setOl({ clientId: o.clientId, tenant: o.tenant, tokens });
      setDc(null);
    } catch (e) {
      if (!ac.signal.aborted) setOlErr(msg(e));
    } finally { if (abortRef.current === ac) setBusy(false); }
  };
  const cancel = () => { abortRef.current?.abort(); setDc(null); setBusy(false); };
  const copy = async () => { try { await navigator.clipboard.writeText(dc!.user_code); setCopied(true); } catch { setOlErr("Could not copy. Select the code and copy it manually."); } };
  const openSignIn = async () => {
    try { const { openUrl } = await import("@tauri-apps/plugin-opener"); await openUrl(dc!.verification_uri); }
    catch (e) { setOlErr("Could not open the browser. Go to " + dc!.verification_uri + " manually."); }
  };

  const checkMail = async () => {
    setOlErr(""); setResult(""); setBusy(true);
    try {
      const o = { clientId: ol.clientId.trim(), tenant: ol.tenant.trim() || "organizations" };
      let tk = ol.tokens; if (!tk) throw new Error("Sign in first");
      if (tk.expires_at - 60_000 < Date.now()) { tk = await refresh(o, tk.refresh_token); setOl({ tokens: tk }); }
      const since = ol.lastSync || new Date(Date.now() - 14 * 86400000).toISOString();
      const mails = await fetchRecentMail(tk.access_token, since);
      const matches = matchMailToProjects(mails, tracker.projects);
      if (matches.length) onMailUpdates(matches.map(({ projectId, mail }) => ({ projectId, text: mail.subject + "\n" + mail.text, source: `Outlook: ${mail.from}`.trim() })));
      setOl({ lastSync: new Date().toISOString() });
      setResult(`${matches.length} email${matches.length === 1 ? "" : "s"} matched ${new Set(matches.map((m) => m.projectId)).size} project${new Set(matches.map((m) => m.projectId)).size === 1 ? "" : "s"} (of ${mails.length} checked)`);
    } catch (e) { setOlErr(msg(e)); } finally { setBusy(false); }
  };
  const signOut = () => { cancel(); setOl({ tokens: undefined }); setResult(""); setOlErr(""); };

  return <>
    <div className="card">
      <h2>Discord notifications</h2>
      <div className="muted small">In Discord: Channel &gt; Edit Channel &gt; Integrations &gt; Webhooks &gt; New Webhook &gt; Copy URL. Sent: project names, your collaborators' names (e.g. who to email), stages, status changes and due dates. Never patient data, email text or notes.</div>
      <input className="wide" placeholder="https://discord.com/api/webhooks/..." value={url} onChange={(e) => { upd({ discordUrl: e.target.value.trim() }); setTestMsg(null); }} />
      {url && !urlOk && <div className="err small">That is not a Discord webhook URL (https://discord.com/api/webhooks/...).</div>}
      <label className="chk"><input type="checkbox" checked={!!cfg.notifyUpdates} onChange={(e) => upd({ notifyUpdates: e.target.checked })} /> Notify when a project is updated</label>
      <div className="row" style={{ marginTop: 6 }}>
        <label className="chk"><input type="checkbox" checked={!!cfg.notifyDigest} onChange={(e) => upd({ notifyDigest: e.target.checked })} /> Urgency digest every</label>
        <input type="number" min={1} max={168} style={{ width: 70 }} value={cfg.digestHours ?? 24} onChange={(e) => upd({ digestHours: Math.max(1, Math.min(168, Math.round(+e.target.value) || 24)) })} /> <span className="muted">hours</span>
      </div>
      <div className="row">
        <button className="primary" disabled={!urlOk || testing} onClick={sendTest}>{testing ? "Sending..." : "Send test"}</button>
        {testMsg && <span className={testMsg.ok ? "muted" : "err"}>{testMsg.text}</span>}
      </div>
    </div>

    <div className="card">
      <h2>Outlook email</h2>
      <div className="muted small">Ask your IT, or register an app at entra.microsoft.com &gt; App registrations &gt; New registration, Accounts in any organizational directory, then Authentication &gt; Allow public client flows = Yes, API permissions: Mail.Read, User.Read. Mail is read-only and matched to projects on this computer.</div>
      <div className="row" style={{ marginTop: 8 }}>
        <input placeholder="Client ID" style={{ flex: 2 }} value={ol.clientId} disabled={!!ol.tokens} onChange={(e) => setOl({ clientId: e.target.value })} />
        <input placeholder="Tenant (organizations)" style={{ flex: 1 }} value={ol.tenant} disabled={!!ol.tokens} onChange={(e) => setOl({ tenant: e.target.value })} />
      </div>
      {ol.tokens ? (
        <div className="row">
          <span className="pill on">Signed in</span>
          <button className="primary" disabled={busy} onClick={checkMail}>{busy ? "Checking..." : "Check email now"}</button>
          <button className="pill" onClick={signOut}>Sign out</button>
          {ol.lastSync && <span className="muted small">Last checked {new Date(ol.lastSync).toLocaleString()}</span>}
        </div>
      ) : (
        <div className="row"><button className="primary" disabled={busy || !ol.clientId.trim()} onClick={signIn}>Sign in to Outlook</button></div>
      )}
      {result && <div className="muted">{result}</div>}
      {olErr && !dc && <div className="err">{olErr}</div>}
    </div>

    {dc && <div role="dialog" aria-modal="true" style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.6)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000 }}>
      <div className="card" style={{ width: 420, maxWidth: "90vw", textAlign: "center", marginBottom: 0 }}>
        <h2>Sign in to Outlook</h2>
        <div className="muted small">1. Copy this code. 2. Open Microsoft sign-in and paste it. 3. Approve. This window closes by itself.</div>
        <div className="mono" style={{ fontSize: 34, letterSpacing: 4, margin: "14px 0", userSelect: "all" }}>{dc.user_code}</div>
        <div className="row" style={{ justifyContent: "center" }}>
          <button className="primary" onClick={copy}>{copied ? "Copied" : "Copy code"}</button>
          {inTauri()
            ? <button className="primary" onClick={openSignIn}>Open Microsoft sign-in</button>
            : <span className="small">Open <span className="mono">{dc.verification_uri}</span> in your browser</span>}
        </div>
        <div className="muted small">Waiting for sign-in...</div>
        {olErr && <div className="err">{olErr}</div>}
        <div className="row" style={{ justifyContent: "center", marginTop: 8 }}><button className="pill" onClick={cancel}>Cancel</button></div>
      </div>
    </div>}
  </>;
}
