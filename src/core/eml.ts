// Minimal, dependency-free email parsing: .eml (MIME) and pasted Outlook-style text.
export interface Email { subject: string; from: string; to: string; date: string; text: string }

const bytesToStr = (b: Uint8Array, charset: string) => {
  const cs = charset.toLowerCase().replace(/^"|"$/g, "");
  try { return new TextDecoder(/^(us-ascii|ascii)$/.test(cs) || !cs ? "utf-8" : cs).decode(b); }
  catch { return new TextDecoder("utf-8").decode(b); }
};
const latin1Bytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);

function decodeQP(s: string): Uint8Array {
  const t = s.replace(/=\r?\n/g, "");
  const out: number[] = [];
  for (let i = 0; i < t.length; i++) {
    if (t[i] === "=" && /^[0-9A-Fa-f]{2}$/.test(t.slice(i + 1, i + 3))) { out.push(parseInt(t.slice(i + 1, i + 3), 16)); i += 2; }
    else out.push(t.charCodeAt(i) & 255);
  }
  return Uint8Array.from(out);
}
function decodeB64(s: string): Uint8Array {
  try { const bin = atob(s.replace(/[^A-Za-z0-9+/=]/g, "")); return latin1Bytes(bin); } catch { return latin1Bytes(s); }
}
function decodeBody(body: string, enc: string, charset: string): string {
  const e = enc.toLowerCase().trim();
  if (e === "quoted-printable") return bytesToStr(decodeQP(body), charset);
  if (e === "base64") return bytesToStr(decodeB64(body), charset);
  // 7bit/8bit: raw string is already UTF-16 text from file.text(); keep.
  return body;
}
/** RFC 2047 encoded words in headers. */
export function decodeWords(s: string): string {
  return s.replace(/=\?([^?]+)\?([bBqQ])\?([^?]*)\?=(\s+(?==\?))?/g, (_m, cs, e, d) => {
    const bytes = /b/i.test(e) ? decodeB64(d) : decodeQP(d.replace(/_/g, " "));
    return bytesToStr(bytes, cs);
  });
}

export function htmlToText(html: string): string {
  return html.replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d|table)>/gi, "\n")
    .replace(/<\/t[dh]>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&")
    .replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

function splitHead(raw: string): { headers: Record<string, string>; body: string } {
  const norm = raw.replace(/\r\n?/g, "\n");
  const i = norm.search(/\n\n/);
  const head = i < 0 ? norm : norm.slice(0, i), body = i < 0 ? "" : norm.slice(i + 2);
  const headers: Record<string, string> = {};
  for (const line of head.replace(/\n[ \t]+/g, " ").split("\n")) {
    const m = line.match(/^([A-Za-z0-9-]+):\s*(.*)$/);
    if (m && !(m[1].toLowerCase() in headers)) headers[m[1].toLowerCase()] = m[2].trim();
  }
  return { headers, body };
}
const param = (h: string, name: string) => {
  const m = h.match(new RegExp(`${name}\\s*=\\s*(?:"([^"]*)"|([^;\\s]+))`, "i"));
  return m ? (m[1] ?? m[2]) : "";
};

/** Returns best text of an entity: prefers text/plain, falls back to stripped html. */
function entityText(raw: string): { plain: string; html: string } {
  const { headers, body } = splitHead(raw);
  const ct = headers["content-type"] || "text/plain";
  const type = ct.split(";")[0].trim().toLowerCase();
  if (type.startsWith("multipart/")) {
    const b = param(ct, "boundary");
    let plain = "", html = "";
    if (b) {
      const parts = body.split(new RegExp(`^--${b.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:--)?[ \\t]*$`, "m")).slice(1);
      for (const p of parts) {
        if (!p.trim()) continue;
        const r = entityText(p.replace(/^\n/, ""));
        if (r.plain) plain += (plain ? "\n\n" : "") + r.plain;
        if (r.html) html += (html ? "\n\n" : "") + r.html;
      }
    }
    return { plain, html };
  }
  if ((headers["content-disposition"] || "").toLowerCase().startsWith("attachment")) return { plain: "", html: "" };
  const decoded = decodeBody(body, headers["content-transfer-encoding"] || "", param(ct, "charset"));
  if (type === "text/plain") return { plain: decoded.trim(), html: "" };
  if (type === "text/html") return { plain: "", html: decoded };
  return { plain: "", html: "" };
}

export function parseEml(raw: string): Email {
  const { headers } = splitHead(raw);
  const { plain, html } = entityText(raw.replace(/^﻿/, ""));
  const h = (k: string) => decodeWords(headers[k] || "");
  return { subject: h("subject"), from: h("from"), to: h("to"), date: h("date"), text: plain || htmlToText(html) };
}

// ---- pasted Outlook-style text ----
const HDR = /^\s*(From|Sent|Date|To|Cc|Subject)\s*:\s*(.*)$/i;
/** True when text has at least From + (Sent|Date|Subject|To) header lines in a block. */
export function looksLikeEmail(text: string): boolean {
  return splitPasted(text).some((m) => m.from && (m.subject || m.date || m.to));
}

export function splitPasted(text: string): Email[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const msgs: Email[] = [];
  let cur: Email | null = null, bodyLines: string[] = [];
  const pre: string[] = [];
  const flush = () => { if (cur) { cur.text = bodyLines.join("\n").trim(); msgs.push(cur); } };
  let i = 0;
  while (i < lines.length) {
    // header block starts with From: and has another header within the next 5 lines
    if (/^\s*From\s*:/i.test(lines[i]) && lines.slice(i + 1, i + 6).some((l) => /^\s*(Sent|Date|To|Subject)\s*:/i.test(l))) {
      flush();
      cur = { subject: "", from: "", to: "", date: "", text: "" }; bodyLines = [];
      let last: keyof Email | null = null;
      while (i < lines.length) {
        const m = lines[i].match(HDR);
        if (m) {
          const k = m[1].toLowerCase(); const key: keyof Email = k === "sent" ? "date" : k === "cc" ? "to" : (k as keyof Email);
          cur[key] = key === "to" && cur.to ? cur.to + "; " + m[2].trim() : m[2].trim(); last = key; i++;
        } else if (last && /^\s+\S/.test(lines[i]) && last !== "subject") { cur[last] += " " + lines[i].trim(); i++; }
        else break;
      }
      continue;
    }
    if (cur) bodyLines.push(lines[i]); else pre.push(lines[i]);
    i++;
  }
  flush();
  // text above the first header block (a note typed above a forwarded thread) is returned as a headerless message
  const lead = pre.join("\n").replace(/^[-_ ]*(Original Message|Forwarded message)[-_ ]*$/gim, "").trim();
  if (lead && msgs.length) msgs.unshift({ subject: "", from: "", to: "", date: "", text: lead });
  return msgs;
}
