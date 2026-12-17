// Registry spreadsheet engine (CSV/TSV). Pure: produces a change preview; writing + backup happens in the app layer.
import { parseCsv } from "./csv";

// ---- column -> REDCap variable suggestions ----
const normName = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
const toks = (s: string) => new Set(s.toLowerCase().match(/[a-z0-9]+/g) ?? []);
const STOP = new Set(["the", "of", "a", "an", "and", "or", "value", "patient", "pt", "number", "no", "id"]);
function overlap(a: Set<string>, b: Set<string>): number {
  const A = [...a].filter((t) => !STOP.has(t)), B = new Set([...b].filter((t) => !STOP.has(t)));
  if (!A.length || !B.size) return 0;
  const inter = A.filter((t) => B.has(t)).length;
  return inter / Math.max(A.length, B.size);
}
/** Guess the record-id, MRN and encounter-date columns from the headers, so the user picks nothing. Empty string when unsure. */
export function guessColumns(headers: string[]): { idCol: string; mrnCol: string; dateCol: string } {
  const find = (re: RegExp) => headers.find((h) => re.test(h)) ?? "";
  const mrnCol = find(/\bmrn\b|medical\s*record|\bmr\s*#|\bmr\s*no\b/i);
  const dateCol = find(/\b(surgery|procedure|operative|op|encounter|visit|admission|admit|index|event)\b.*date|date.*\b(surgery|procedure|encounter|visit|admission|index)\b/i) || find(/\bdos\b|date of (surgery|service|procedure|admission)/i) || find(/\bdate\b/i);
  // Prefer a stable study id. Many real registries have none and are keyed by MRN, so fall
  // back to MRN (the app then requires explicit approval to match on it). Never pick a blank header.
  const idCol = find(/record\s*id|study\s*id|subject\s*id|\bredcap|^id$|record\b/i)
    || mrnCol
    || (headers.find((h) => h.trim() && h !== mrnCol) ?? headers.find((h) => h.trim()) ?? "");
  return { idCol, mrnCol, dateCol };
}

/** The MRN and encounter date for a record id, read from the columns the user chose. Empty when not found or not configured. */
export function patientVars(reg: Registry, cfg: { idCol: string; mrnCol?: string; dateCol?: string }, id: string): { mrn: string; encounter_date: string; found: boolean } {
  const f = findRow(reg, cfg.idCol, id, true);
  if ("error" in f) return { mrn: "", encounter_date: "", found: false };
  const row = reg.rows[f.index];
  const col = (name?: string) => { if (!name) return ""; const i = reg.headers.indexOf(name); return i >= 0 ? (row[i] ?? "").trim() : ""; };
  return { mrn: col(cfg.mrnCol), encounter_date: col(cfg.dateCol), found: true };
}

/**
 * Propose a column -> REDCap variable for each unmapped registry column, deterministically:
 * exact normalized name/label match wins; otherwise the best token overlap above `min`.
 * Never proposes a variable already used by an existing mapping. The user confirms every row.
 */
export function suggestMap(headers: string[], fields: { variable: string; label: string }[], existing: Record<string, string>, idCol: string, min = 0.6): Record<string, string> {
  const used = new Set(Object.values(existing));
  const out: Record<string, string> = {};
  for (const h of headers) {
    if (h === idCol || existing[h]) continue; // skip the id column and columns the user already mapped
    const hn = normName(h), ht = toks(h);
    let best: { v: string; score: number } | null = null;
    for (const f of fields) {
      if (used.has(f.variable) || Object.values(out).includes(f.variable)) continue;
      let score = 0;
      if (normName(f.variable) === hn || (f.label && normName(f.label) === hn)) score = 1;
      else score = Math.max(overlap(ht, toks(f.variable)), f.label ? overlap(ht, toks(f.label)) : 0);
      if (score >= min && (!best || score > best.score)) best = { v: f.variable, score };
    }
    if (best) out[h] = best.v;
  }
  return out;
}

export interface Registry { headers: string[]; rows: string[][]; delimiter: "," | "\t" }
/** Many real registries put a title banner above the column headers, so the real headers
 *  start several rows down. Pick the header row as the first row, within the first 25,
 *  that has the most non-empty cells. A normal file whose first row is already the header
 *  returns 0, so nothing changes for the common case. */
export function headerRow(rows: string[][]): number {
  let best = 0, bestCount = -1;
  for (let i = 0; i < Math.min(rows.length, 25); i++) {
    const count = rows[i].filter((c) => (c ?? "").trim() !== "").length;
    if (count > bestCount) { bestCount = count; best = i; }
  }
  return best;
}
export function parseRegistry(text: string, delimiter: "," | "\t" = text.split("\n")[0].includes("\t") ? "\t" : ","): Registry {
  const rows = delimiter === "," ? parseCsv(text) : text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split("\t"));
  if (!rows.length) throw new Error("Empty registry");
  const start = headerRow(rows);
  const headers = rows[start].map((h) => h.trim());
  const dup = headers.find((h, i) => h && headers.indexOf(h) !== i);
  if (dup) throw new Error(`Duplicate column: ${dup}`);
  return { headers, rows: rows.slice(start + 1), delimiter };
}

/** Find the row by a stable study ID column. MRN/DOB matching is refused unless explicitly allowed. */
export function findRow(r: Registry, idCol: string, id: string, allowIdentifierMatch = false): { index: number } | { error: string } {
  if (/mrn|dob|birth|ssn/i.test(idCol) && !allowIdentifierMatch) return { error: `Matching on '${idCol}' needs explicit approval` };
  const c = r.headers.indexOf(idCol);
  if (c < 0) return { error: `No column '${idCol}'` };
  const hits = r.rows.map((row, i) => [row[c]?.trim(), i] as const).filter(([v]) => v === id.trim());
  if (hits.length > 1) return { error: `Duplicate rows for ${id}` };
  return hits.length ? { index: hits[0][1] } : { error: `No row for ${id}` };
}

export interface Change { column: string; from: string; to: string; kind: "fill" | "overwrite" | "same" | "mismatch" }
/** Preview changes for approved columns only. Existing values are never overwritten unless allowOverwrite. */
export function previewChanges(r: Registry, rowIndex: number, updates: Record<string, string>, approved: string[], allowOverwrite = false): { changes: Change[]; errors: string[] } {
  const row = r.rows[rowIndex], changes: Change[] = [], errors: string[] = [];
  for (const [col, to] of Object.entries(updates)) {
    const c = r.headers.indexOf(col);
    if (c < 0) { errors.push(`No column '${col}'`); continue; }
    if (!approved.includes(col)) { errors.push(`Column '${col}' not approved for writing`); continue; }
    const from = (row[c] ?? "").trim();
    const kind = from === to ? "same" : !from ? "fill" : allowOverwrite ? "overwrite" : "mismatch";
    changes.push({ column: col, from, to, kind });
  }
  return { changes, errors };
}

export function applyChanges(r: Registry, rowIndex: number, changes: Change[]): Registry {
  const rows = r.rows.map((x) => [...x]);
  for (const ch of changes) if (ch.kind === "fill" || ch.kind === "overwrite") {
    const c = r.headers.indexOf(ch.column);
    while (rows[rowIndex].length <= c) rows[rowIndex].push("");
    rows[rowIndex][c] = ch.to;
  }
  return { ...r, rows };
}

const q = (v: string, d: string) => (d === "," && /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
export const serialize = (r: Registry) => [r.headers, ...r.rows].map((row) => row.map((v) => q(v, r.delimiter)).join(r.delimiter)).join("\n") + "\n";

/** Post-save check: re-parse what was written and confirm each change landed and nothing else moved. */
export function verifySaved(before: Registry, written: string, rowIndex: number, changes: Change[]): string[] {
  const after = parseRegistry(written, before.delimiter), errs: string[] = [];
  if (after.rows.length !== before.rows.length) errs.push("Row count changed");
  const changed = new Map(changes.filter((c) => c.kind === "fill" || c.kind === "overwrite").map((c) => [c.column, c.to]));
  before.rows.forEach((row, i) => before.headers.forEach((h, c) => {
    const want = i === rowIndex && changed.has(h) ? changed.get(h)! : row[c] ?? "";
    if ((after.rows[i]?.[c] ?? "") !== want) errs.push(`Row ${i + 2} '${h}' is '${after.rows[i]?.[c] ?? ""}', expected '${want}'`);
  }));
  return errs;
}
