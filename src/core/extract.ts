// Turns screen text into candidate answers. Suggestions only: the user accepts each one.
import { RedcapField } from "./redcap";
import { FieldStrategy } from "./study";
import { parseStamp, Stamp } from "./time";

export interface Obs { y: number; x: number; h: number; conf: number; text: string; w?: number } // Vision: y (center), x (left) from bottom-left, 0..1
/** Group OCR boxes into visual rows (Epic tables put each cell in its own box). */
export function groupRows(obs: Obs[], tol = 0.5): string[] {
  const sorted = [...obs].sort((a, b) => b.y - a.y || a.x - b.x), rows: Obs[][] = [];
  for (const o of sorted) {
    const r = rows[rows.length - 1];
    if (r && Math.abs(r[0].y - o.y) <= Math.max(r[0].h, o.h) * tol) r.push(o); else rows.push([o]);
  }
  return rows.map((r) => r.sort((a, b) => a.x - b.x).map((o) => o.text).join(" | "));
}
/** Sidecar output: y \t x \t h \t conf \t w \t text (text always last). */
export function parseObs(out: string): Obs[] {
  return out.split("\n").filter((l) => l.includes("\t")).map((l) => { const [y, x, h, c, w, ...t] = l.split("\t"); return { y: +y, x: +x, h: +h, conf: +c, w: +w, text: t.join(" ") }; });
}
export interface Rect { x: number; y: number; w: number; h: number } // normalized, top-left origin
/** Window rect in physical pixels -> normalized rect on a monitor. */
export const toNorm = (win: { x: number; y: number; w: number; h: number }, mon: { x: number; y: number; w: number; h: number }): Rect =>
  ({ x: (win.x - mon.x) / mon.w, y: (win.y - mon.y) / mon.h, w: win.w / mon.w, h: win.h / mon.h });
/** Drop text whose center lies inside any of the rects (ChartPilot's own windows). */
export function excludeRects(obs: Obs[], rects: Rect[]): Obs[] {
  return obs.filter((o) => {
    const cx = o.x + (o.w ?? 0) / 2, cyTop = 1 - o.y;
    return !rects.some((r) => cx >= r.x && cx <= r.x + r.w && cyTop >= r.y && cyTop <= r.y + r.h);
  });
}
/** The OCR box under a cursor point (px, py normalized top-left). Used to record a route step from where the mouse points. */
export function boxAtPoint(obs: Obs[], px: number, py: number, pad = 0.01): Obs | null {
  let best: { o: Obs; d: number } | null = null;
  for (const o of obs) {
    if (!o.text.trim()) continue;
    const left = o.x, right = o.x + (o.w ?? 0), cyTop = 1 - o.y, half = (o.h ?? 0) / 2 + pad;
    if (px < left - pad || px > right + pad || Math.abs(cyTop - py) > half) continue;
    const d = Math.abs(cyTop - py) + Math.max(0, left - px) + Math.max(0, px - right);
    if (!best || d < best.d) best = { o, d };
  }
  return best ? best.o : null;
}
export function parseOcrOutput(out: string, exclude: Rect[] = []): { rows: string[]; lowConf: number; obs: Obs[] } {
  const obs = excludeRects(parseObs(out), exclude);
  return { rows: groupRows(obs), lowConf: obs.filter((o) => o.conf < 0.5).length, obs };
}

const STAMP_RE = /\b(\d{1,2}\/\d{1,2}\/\d{4}(?:\s+\d{1,2}:?\d{2}(?:\s*[AaPp][Mm])?)?|\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2})?)\b/g;
const NEG_RE = /\b(not given|not administered|held|discontinued|cancel(?:l)?ed|refused|declined|denies|no evidence of|negative for|not done|not indicated)\b|\bno\b/i;
export interface Candidate { value: string; line: string; lineNo: number; time?: string; stamp?: Stamp | null; negated: boolean; why: string }

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export function findCandidates(lines: string[], f: RedcapField, s: FieldStrategy | undefined, extraTerms: string[] = []): Candidate[] {
  const terms = [...(s?.terms ?? []), ...extraTerms].filter(Boolean);
  if (!terms.length) return [];
  const termRe = new RegExp(`\\b(${terms.map(esc).join("|")})\\b`, "i");
  const exRe = s?.exclude?.length ? new RegExp(s.exclude.map(esc).join("|"), "i") : null;
  const out: Candidate[] = [];
  lines.forEach((line, i) => {
    const m = line.match(termRe); if (!m || (exRe && exRe.test(line))) return;
    const after = line.slice((m.index ?? 0) + m[0].length);
    const stamps = [...line.matchAll(STAMP_RE)].map((x) => x[1]);
    const time = stamps[0], stamp = time ? parseStamp(time) : undefined;
    const negated = NEG_RE.test(line);
    const base = { line, lineNo: i + 1, time, stamp, negated };
    if (["yesno", "truefalse"].includes(f.type)) {
      out.push({ ...base, value: negated ? "0" : "1", why: negated ? "Mention with negation: check it" : `Mentions "${m[1]}"` });
    } else if (f.choices.length) {
      const c = f.choices.find((c) => c.label.length > 1 && new RegExp(`\\b${esc(c.label)}\\b`, "i").test(line));
      if (c) out.push({ ...base, value: c.code, why: `Line names option "${c.label}"` });
    } else if (/^date|^datetime/.test(f.validation)) {
      if (time) out.push({ ...base, value: time, why: "Date/time on the matching line" });
    } else {
      const afterNoStamps = after.replace(STAMP_RE, " ");
      const num = afterNoStamps.match(/(?<![\d/:])-?\d+(?:\.\d+)?(?![\d/:])/);
      if (num) out.push({ ...base, value: num[0], why: `First number after "${m[1]}"` });
      else if (f.type === "notes" || !f.validation) out.push({ ...base, value: line.trim(), why: "Matching line" });
    }
  });
  // earliest timed first, then untimed
  return out.sort((a, b) => (a.stamp?.min ?? Infinity) - (b.stamp?.min ?? Infinity));
}
