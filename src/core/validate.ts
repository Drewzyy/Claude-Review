// Layer 5: does a value fit the REDCap field? Returns the exact string to enter.
import { RedcapField } from "./redcap";
import { parseStamp, formatForRedcap } from "./time";

export interface Check { ok: boolean; value?: string; error?: string; warnings: string[] }
const bad = (error: string): Check => ({ ok: false, error, warnings: [] });

export function validateValue(f: RedcapField, raw: string | string[]): Check {
  const warnings: string[] = [];
  const codes = new Set(f.choices.map((c) => c.code));
  if (f.type === "calc" || f.type === "descriptive" || f.type === "file" || f.type === "sql") return bad(`${f.type} fields are not entered by ChartPilot`);
  if (f.type === "checkbox") {
    const vals = Array.isArray(raw) ? raw : raw.split(",").map((x) => x.trim()).filter(Boolean);
    const badc = vals.filter((v) => !codes.has(v));
    return badc.length ? bad(`Not a valid option: ${badc.join(", ")}`) : { ok: true, value: vals.join(","), warnings };
  }
  if (Array.isArray(raw)) return bad("Only checkbox fields take multiple values");
  const v = raw.trim();
  if (codes.size) return codes.has(v) ? { ok: true, value: v, warnings } : bad(`Not a valid option: ${v}`);
  const val = f.validation;
  const bound = (b: string, num: (s: string) => number | null, cmp: (x: number, y: number) => boolean, x: number, name: string) => {
    if (!b) return null;
    if (/^(today|now)$/i.test(b)) { warnings.push(`${name} bound '${b}' not checked`); return null; }
    const n = num(b); if (n == null) { warnings.push(`${name} bound '${b}' unreadable`); return null; }
    return cmp(x, n) ? null : `Out of range (${name} ${b})`;
  };
  if (val === "integer" || val === "number" || /^number_\d+dp/.test(val)) {
    const re = val === "integer" ? /^-?\d+$/ : /^-?\d+(\.\d+)?$/;
    if (!re.test(v)) return bad(`Expected ${val}`);
    let out = v;
    const dp = val.match(/^number_(\d)dp/);
    if (dp) { const want = +dp[1], have = (v.split(".")[1] ?? "").length; if (have > want) return bad(`More than ${want} decimals; will not round clinical data`); out = Number(v).toFixed(want); }
    const n = Number(v), num = (s: string) => (isNaN(Number(s)) ? null : Number(s));
    const e = bound(f.min, num, (a, b) => a >= b, n, "min") ?? bound(f.max, num, (a, b) => a <= b, n, "max");
    return e ? bad(e) : { ok: true, value: out, warnings };
  }
  if (/^(date|datetime)_/.test(val) || val === "time") {
    const t = parseStamp(v);
    if (!t) return bad("Unreadable date/time");
    const out = formatForRedcap(t, val);
    if (!out) return bad("Field needs a time but the source has only a date");
    const st = (s: string) => parseStamp(s)?.min ?? null;
    const e = bound(f.min, st, (a, b) => a >= b, t.min, "min") ?? bound(f.max, st, (a, b) => a <= b, t.min, "max");
    return e ? bad(e) : { ok: true, value: out, warnings };
  }
  if (val && !["", "alpha_only", "email", "phone", "zipcode"].includes(val)) warnings.push(`Validation '${val}' not checked`);
  return v ? { ok: true, value: v, warnings } : bad("Empty value");
}
