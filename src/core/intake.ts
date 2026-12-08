// Intake: turn dropped files and pasted text into documents the tracker can absorb. Pure parsing here; the UI shows a preview.
import { parseEml, splitPasted, looksLikeEmail } from "./eml";
import { parseDictionary, type Dictionary } from "./redcap";
import { parsePasted } from "./pasteform";
import { parseRegistry } from "./registry";
import { parseUpdate, STATUS, uid, type Project, type Change, type Task } from "./tracker";

export type DocKind = "email" | "pdf" | "docx" | "text" | "dictionary" | "redcap_form" | "registry" | "other";
export type Doc = { id: string; name: string; kind: DocKind; text: string; added: string; meta?: Record<string, string> };
export type IntakeItem = { doc: Doc; dict?: Dictionary; registry?: { headers: string[]; rows: string[][] }; note?: string };

const mk = (name: string, kind: DocKind, text: string, meta?: Record<string, string>): Doc =>
  ({ id: uid(), name, kind, text, added: new Date().toISOString(), ...(meta ? { meta } : {}) });
const ext = (n: string) => (n.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1]) ?? "";
const isRedcapHtml = (h: string) => /<tr[^>]*(\bsq_id\s*=|\bid\s*=\s*"[^"]+-tr")/i.test(h);

async function readText(file: File): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer());
  const u = new TextDecoder("utf-8").decode(buf);
  const s = u.includes("�") ? new TextDecoder("latin1").decode(buf) : u;
  return s.replace(/^﻿/, "");
}

function emailItem(name: string, raw: string): IntakeItem {
  const e = parseEml(raw);
  return { doc: mk(name, "email", e.text, { subject: e.subject, from: e.from, to: e.to, date: e.date }) };
}

async function pdfText(buf: ArrayBuffer): Promise<string> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = (await import("./pdfworker")).default;
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(buf) }).promise;
  const pages: string[] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const c = await (await pdf.getPage(i)).getTextContent();
    pages.push(c.items.map((it) => ("str" in it ? it.str + (it.hasEOL ? "\n" : " ") : "")).join("").trim());
  }
  return pages.join("\n\n");
}

export async function readFile(file: File): Promise<IntakeItem> {
  const name = file.name, e = ext(name);
  if (e === "msg") return { doc: mk(name, "other", ""), note: "Outlook .msg files can't be read here. Save the message as .eml, or paste its text instead." };
  if (e === "eml") return emailItem(name, await readText(file));
  if (e === "pdf") {
    const text = await pdfText(await file.arrayBuffer());
    return { doc: mk(name, "pdf", text), note: text.trim() ? undefined : "No text found in this PDF (it may be a scan)." };
  }
  if (e === "docx") {
    const m = (await import("mammoth/mammoth.browser")) as unknown as { extractRawText?: Function; default?: { extractRawText: Function } };
    const ex = (m.extractRawText ?? m.default!.extractRawText) as (i: { arrayBuffer: ArrayBuffer }) => Promise<{ value: string }>;
    return { doc: mk(name, "docx", (await ex({ arrayBuffer: await file.arrayBuffer() })).value) };
  }
  if (e === "xlsx" || e === "xls") {
    const X = await import("xlsx");
    const wb = X.read(new Uint8Array(await file.arrayBuffer()), { type: "array" });
    const ws = wb.Sheets[wb.SheetNames[0]];
    const rows = (X.utils.sheet_to_json(ws, { header: 1, raw: false, defval: "" }) as unknown[][]).map((r) => r.map((c) => String(c ?? "")));
    if (!rows.length) throw new Error("The first sheet is empty");
    return registryItem(name, rows[0].map((h) => h.trim()), rows.slice(1));
  }
  if (e === "csv" || e === "tsv") {
    const text = await readText(file);
    if (/^"?Variable \/ Field Name/i.test(text.trim())) {
      const dict = parseDictionary(text);
      return { doc: mk(name, "dictionary", `${dict.fields.length} fields in ${dict.forms.length} forms`), dict };
    }
    const r = parseRegistry(text, e === "tsv" ? "\t" : ",");
    return registryItem(name, r.headers, r.rows);
  }
  const text = await readText(file);
  if (e === "html" || e === "htm") {
    if (isRedcapHtml(text)) {
      const dict = parsePasted(text, "", name.replace(/\.[^.]+$/, ""));
      return { doc: mk(name, "redcap_form", `${dict.fields.length} fields`), dict };
    }
    const { htmlToText } = await import("./eml");
    return { doc: mk(name, "text", htmlToText(text)) };
  }
  if (/^Subject\s*:/im.test(text.slice(0, 4000)) && /^Content-Type\s*:/im.test(text.slice(0, 4000))) return emailItem(name, text);
  if (!text.trim()) return { doc: mk(name, "other", ""), note: "No readable text in this file." };
  if (text.includes("\u0000")) return { doc: mk(name, "other", ""), note: "This looks like a binary file; it can't be read as text." };
  return { doc: mk(name, "text", text) };
}

function registryItem(name: string, headers: string[], rows: string[][]): IntakeItem {
  return { doc: mk(name, "registry", `${rows.length} rows, ${headers.length} columns: ${headers.slice(0, 8).join(", ")}`), registry: { headers, rows } };
}

export function readPaste(html: string, text: string): IntakeItem[] {
  const t = text.trim();
  if (t.startsWith('{"chartpilot":"form"') || isRedcapHtml(html || "") || /^"?Variable \/ Field Name/i.test(t)) {
    try {
      const dict = parsePasted(html, text, "Pasted form");
      const dictCsv = /^"?Variable \/ Field Name/i.test(t);
      return [{ doc: mk(dictCsv ? "Pasted data dictionary" : "Pasted REDCap form", dictCsv ? "dictionary" : "redcap_form", `${dict.fields.length} fields`), dict }];
    } catch (err) {
      return [{ doc: mk("Pasted form", "other", ""), note: (err as Error).message }];
    }
  }
  if (!t) return [];
  if (looksLikeEmail(text)) {
    return splitPasted(text).map((m, i) => ({
      doc: mk(m.subject || `Pasted message ${i + 1}`, m.from || m.subject ? "email" : "text", m.text, m.from || m.subject ? { subject: m.subject, from: m.from, to: m.to, date: m.date } : undefined),
    })).filter((it) => it.doc.text.trim() || it.doc.meta?.subject);
  }
  return [{ doc: mk(t.split("\n")[0].slice(0, 60) || "Pasted note", "text", text) }];
}

const clean = (s: string) => s.replace(/^\s*((re|fw|fwd)\s*:\s*)+/i, "").trim();
export function guessProjectName(items: IntakeItem[]): string {
  const em = items.find((i) => i.doc.kind === "email" && i.doc.meta?.subject);
  if (em) return clean(em.doc.meta!.subject);
  const tx = items.find((i) => ["text", "docx", "pdf"].includes(i.doc.kind) && i.doc.text.trim());
  if (tx) return clean(tx.doc.text.trim().split("\n")[0]).slice(0, 80);
  return "";
}

// ---------- digest ----------
export type Fact = { type: "person" | "email" | "date" | "id"; value: string; context?: string; source: string };
export interface Digest {
  changes: (Change & { source: string })[];
  tasks: (Omit<Task, "id"> & { source: string })[];
  doneTasks: string[]; understood: string[]; sources: string[]; facts: Fact[];
}
const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const DATE_RE = new RegExp(`\\b(?:\\d{4}-\\d{2}-\\d{2}|\\d{1,2}/\\d{1,2}/\\d{2,4}|${MONTH}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?|(?:by|before|on|due)\\s+(?:next\\s+)?(?:mon|tues?|wednes|thurs?|fri|satur|sun)day)\\b`, "gi");

function findFacts(text: string, source: string): Fact[] {
  const out: Fact[] = [];
  const seen = new Set<string>();
  const add = (f: Fact) => { const k = f.type + f.value.toLowerCase(); if (!seen.has(k)) { seen.add(k); out.push(f); } };
  for (const m of text.matchAll(/(?:"?([A-Z][\w.'-]*(?:\s+[A-Z][\w.'-]*){0,3})"?\s*)?<([^<>\s@]+@[^<>\s@]+\.[^<>\s@]+)>/g)) {
    if (m[1]) add({ type: "person", value: `${m[1]} <${m[2]}>`, source });
    add({ type: "email", value: m[2], source });
  }
  for (const m of text.matchAll(/\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g)) add({ type: "email", value: m[0], source });
  for (const m of text.matchAll(DATE_RE)) {
    const i = m.index ?? 0;
    add({ type: "date", value: m[0], context: text.slice(Math.max(0, i - 40), i + m[0].length + 40).replace(/\s+/g, " ").trim(), source });
  }
  for (const m of text.matchAll(/\b(STUDY\d{5,}|IRB\s*#?\s*\d{3,})\b/gi)) add({ type: "id", value: m[1].replace(/\s*#\s*/, " ").toUpperCase(), source });
  return out;
}

const rank = (field: string, v: unknown) => (field === "phase" ? Number(v) : (STATUS as Record<string, readonly string[]>)[field]?.indexOf(String(v)) ?? -1);

export function digest(items: IntakeItem[], project: Project, today: Date | string): Digest {
  const td = typeof today === "string" ? new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1, Number(today.slice(8, 10))) : today;
  const d: Digest = { changes: [], tasks: [], doneTasks: [], understood: [], sources: [], facts: [] };
  for (const it of items) {
    const doc = it.doc;
    if (!["email", "pdf", "docx", "text", "other"].includes(doc.kind) || !doc.text.trim()) continue;
    const src = doc.name;
    d.sources.push(src);
    const text = doc.kind === "email" ? `${doc.meta?.subject ? doc.meta.subject + "\n" : ""}${doc.text}` : doc.text;
    const p = parseUpdate(text, project, td);
    for (const c of p.changes) {
      const j = d.changes.findIndex((x) => x.field === c.field);
      if (j < 0) d.changes.push({ ...c, source: src });
      else if (["irb", "dua", "redcap", "phase"].includes(c.field) && rank(c.field, c.value) > rank(c.field, d.changes[j].value)) d.changes[j] = { ...c, source: src };
    }
    for (const t of p.tasks) if (!d.tasks.some((x) => x.who.toLowerCase() === t.who.toLowerCase() && x.kind === t.kind)) d.tasks.push({ ...t, source: src });
    for (const x of p.doneTasks) if (!d.doneTasks.includes(x)) d.doneTasks.push(x);
    for (const u of p.understood) if (!d.understood.includes(u)) d.understood.push(u);
    d.facts.push(...findFacts(`${doc.meta?.from ? doc.meta.from + " " : ""}${doc.meta?.to ? doc.meta.to + " " : ""}${text}`, src).filter((f) => !d.facts.some((o) => o.type === f.type && o.value.toLowerCase() === f.value.toLowerCase())));
  }
  // keep the phase change consistent with the final statuses (drop a phase that no longer moves forward)
  d.changes = d.changes.filter((c) => c.field !== "phase" || rank("phase", c.value) > project.phase);
  return d;
}
