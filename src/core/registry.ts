// Registry spreadsheet engine (CSV/TSV). Pure: produces a change preview; writing + backup happens in the app layer.
import { parseCsv } from "./csv";

export interface Registry { headers: string[]; rows: string[][]; delimiter: "," | "\t" }
export function parseRegistry(text: string, delimiter: "," | "\t" = text.split("\n")[0].includes("\t") ? "\t" : ","): Registry {
  const rows = delimiter === "," ? parseCsv(text) : text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split("\t"));
  if (!rows.length) throw new Error("Empty registry");
  const headers = rows[0].map((h) => h.trim());
  const dup = headers.find((h, i) => h && headers.indexOf(h) !== i);
  if (dup) throw new Error(`Duplicate column: ${dup}`);
  return { headers, rows: rows.slice(1), delimiter };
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
