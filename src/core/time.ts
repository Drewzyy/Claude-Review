// Timestamp parsing for chart text. Never uses new Date(string): results are
// wall-clock minutes compared via Date.UTC, so local timezone and DST cannot shift them.
export interface Stamp { min: number; hasTime: boolean }
export interface ParseOpts { twoDigitYearPivot?: number } // e.g. 50 => 26->2026, 75->1975. Absent => reject 2-digit years.

const mk = (y: number, mo: number, d: number, h = 0, mi = 0): number | null => {
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  const ms = Date.UTC(y, mo - 1, d, h, mi);
  const c = new Date(ms);
  return c.getUTCDate() === d ? ms / 60000 : null; // rejects 02/31
};

export function parseStamp(raw: string, o: ParseOpts = {}): Stamp | null {
  const s = raw.trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::\d{2})?)?$/);
  if (m) { const v = mk(+m[1], +m[2], +m[3], +(m[4] ?? 0), +(m[5] ?? 0)); return v == null ? null : { min: v, hasTime: !!m[4] }; }
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})(?:\s+(\d{1,2}):?(\d{2})(?::\d{2})?\s*([AaPp][Mm])?)?$/);
  if (!m) return null;
  let y = +m[3];
  if (m[3].length === 2) { if (o.twoDigitYearPivot == null) return null; y += y < o.twoDigitYearPivot ? 2000 : 1900; }
  let h = m[4] != null ? +m[4] : 0;
  if (m[6]) { if (h < 1 || h > 12) return null; const pm = /p/i.test(m[6]); h = (h % 12) + (pm ? 12 : 0); }
  const v = mk(y, +m[1], +m[2], h, m[5] != null ? +m[5] : 0);
  return v == null ? null : { min: v, hasTime: m[4] != null };
}

export interface Window { startMin: number; endMin: number; startInclusive: boolean; endInclusive: boolean }
/** Window relative to an anchor (e.g. arrival), offsets in minutes. */
export const windowFrom = (anchor: Stamp, startOffset: number, endOffset: number, startInclusive = true, endInclusive = false): Window =>
  ({ startMin: anchor.min + startOffset, endMin: anchor.min + endOffset, startInclusive, endInclusive });

export type Placement = "in" | "before" | "after" | "unknown";
export function place(t: Stamp | null | undefined, w: Window): Placement {
  if (!t) return "unknown";
  if (!t.hasTime) { // date only: decidable only if the whole day is clearly on one side
    const dayEnd = t.min + 1439;
    if (dayEnd < w.startMin) return "before";
    if (t.min > w.endMin) return "after";
    return "unknown";
  }
  if (t.min < w.startMin || (t.min === w.startMin && !w.startInclusive)) return "before";
  if (t.min > w.endMin || (t.min === w.endMin && !w.endInclusive)) return "after";
  return "in";
}

const p2 = (n: number) => String(n).padStart(2, "0");
/** Format for typing into a REDCap field with the given validation type. */
export function formatForRedcap(t: Stamp, validation: string): string | null {
  const d = new Date(t.min * 60000);
  const Y = d.getUTCFullYear(), M = p2(d.getUTCMonth() + 1), D = p2(d.getUTCDate()), hm = `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`;
  const date = validation.includes("mdy") ? `${M}-${D}-${Y}` : validation.includes("dmy") ? `${D}-${M}-${Y}` : `${Y}-${M}-${D}`;
  if (validation.startsWith("datetime")) return t.hasTime ? `${date} ${hm}` : null; // never invent a time
  if (validation.startsWith("date")) return date;
  if (validation === "time") return t.hasTime ? hm : null;
  return null;
}
