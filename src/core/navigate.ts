// Taught Epic navigation. Clicks only labels the user taught and approved, verifies every step,
// never types, never clicks risky words, and stops if the patient banner changes.
import { Obs, boxAtPoint } from "./extract";

// x,y: normalized top-left coords of the taught click. kind: click a tab (default), search = click then type + Enter,
// scroll = move the view, row = click the on-screen row containing `text` (e.g. an encounter date).
// rebanner: after this step the patient/context changes on purpose; confirm `expect` (or `text`) shows in the new
// banner, then re-anchor to it. Used to open a patient by MRN without tripping the wrong-patient guard.
export interface Step { label: string; x: number; y: number; expect?: string; kind?: "click" | "search" | "scroll" | "row"; text?: string; lines?: number; rebanner?: boolean }
export interface Route { name: string; steps: Step[]; approved: boolean; scrollPages: number }
export const BLOCK = /\b(sign|signed|submit|order|orders|accept|discontinue|delete|cosign|refuse|close|log ?out|sign ?out|exit|cancel|remove|verify|release|send|print|new note|edit)\b/i;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
const center = (o: Obs) => ({ x: o.x + (o.w ?? 0) / 2, y: 1 - o.y });

// {{mrn}} -> vars.mrn. Leaves unknown placeholders as "".
export const subst = (s: string | undefined, vars: Record<string, string>) => (s ?? "").replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => vars[k] ?? "");

// Dates in a string as [year, month, day], order-aware, so Feb 1 never matches Jan 2.
const parseDates = (s: string): [number, number, number][] => {
  const out: [number, number, number][] = [];
  for (const m of s.matchAll(/\b(\d{4})[\/.\-](\d{1,2})[\/.\-](\d{1,2})\b/g)) out.push([+m[1], +m[2], +m[3]]); // Y-M-D
  for (const m of s.matchAll(/\b(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})\b/g)) out.push([+m[3] < 100 ? 2000 + +m[3] : +m[3], +m[1], +m[2]]); // M/D/Y (US)
  return out;
};
// Does an OCR line name this encounter date? Matches on year (2- or 4-digit), month and day in order.
export function dateMatches(line: string, date: string): boolean {
  const want = parseDates(date)[0];
  if (!want) return norm(line).includes(norm(date)); // not a recognizable date: fall back to literal
  const [y, mo, d] = want;
  return parseDates(line).some(([y2, m2, d2]) => (y2 === y || y2 % 100 === y % 100) && m2 === mo && d2 === d);
}

/** The on-screen row whose text names `target`, nearest the taught spot. Ignores the banner strip and an untaught (0,0) spot. */
export function findRowByText(obs: Obs[], target: string, isDate: boolean, near?: { x: number; y: number }, tol = 0.15, bannerTop = 0.2): { x: number; y: number } | { error: string } {
  if (BLOCK.test(target)) return { error: `"${target}" contains a blocked word` };
  const realNear = near && (near.x !== 0 || near.y !== 0) ? near : undefined; // (0,0) means "no taught spot"
  let hits = obs.filter((o) => 1 - o.y > bannerTop && !BLOCK.test(o.text) && (isDate ? dateMatches(o.text, target) : norm(o.text).includes(norm(target))));
  if (realNear) { const inTol = hits.filter((o) => Math.abs(center(o).y - realNear.y) <= tol); if (inTol.length) hits = inTol; }
  if (!hits.length) return { error: "could not find the encounter row for that date on screen" };
  if (realNear) hits.sort((a, b) => Math.abs(center(a).y - realNear.y) - Math.abs(center(b).y - realNear.y));
  else if (hits.length > 1) return { error: "that date appears more than once, not sure which encounter to open" };
  return center(hits[0]);
}

/** The single on-screen box for a label, near where it was taught. */
export function findLabel(obs: Obs[], label: string, near?: { x: number; y: number }, tol = 0.12): { x: number; y: number } | { error: string } {
  if (BLOCK.test(label)) return { error: `"${label}" is a blocked word, ChartPilot will not click it` };
  const want = norm(label);
  let hits = obs.filter((o) => { const t = norm(o.text); return t === want || (t.startsWith(want + " ") && t.length <= want.length + 8); });
  if (near) hits = hits.filter((o) => { const c = center(o); return Math.abs(c.x - near.x) <= tol && Math.abs(c.y - near.y) <= tol; });
  if (!hits.length) return { error: `Could not find "${label}"${near ? " where it was taught" : ""} on screen` };
  if (hits.length > 1) return { error: `"${label}" appears ${hits.length} times, not sure which to click` };
  if (BLOCK.test(hits[0].text)) return { error: `Matched text "${hits[0].text}" contains a blocked word` };
  return center(hits[0]);
}

/** Text across the top strip of the screen, where Epic shows the patient banner. */
export const banner = (obs: Obs[], top = 0.2) => norm(obs.filter((o) => 1 - o.y <= top).sort((a, b) => b.y - a.y || a.x - b.x).map((o) => o.text).join(" "));
// Identity tokens: long digit runs (MRN/account), dates (DOB), ages. A different patient almost always differs here.
const idTokens = (s: string) => (s.match(/\b\d{5,}\b|\b\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}\b|\b\d{1,3}\s?(?:yo|y\/o|years?)\b/gi) ?? []).map((x) => x.replace(/\s+/g, "")).sort();
export function sameBanner(a: string, b: string): boolean {
  if (!a || !b) return false;
  // Any identity token present in both strips must match exactly; a changed/added/removed MRN or DOB means a different patient.
  const ia = idTokens(a), ib = idTokens(b);
  if (ia.length || ib.length) { if (ia.length !== ib.length || ia.some((t, i) => t !== ib[i])) return false; }
  const A = new Set(a.split(" ")), B = new Set(b.split(" "));
  const inter = [...A].filter((t) => B.has(t)).length;
  return (2 * inter) / (A.size + B.size) >= 0.8; // then tolerate small OCR noise on the rest
}

/** Build a click step from where the cursor points. Refuses blocked words and whole-row boxes that would click the wrong thing. */
export function stepFromCursor(obs: Obs[], x: number, y: number): Step | { error: string } {
  const hit = boxAtPoint(obs, x, y);
  if (!hit) return { error: "point the mouse at a tab or link in Epic, then capture" };
  const text = hit.text.trim();
  if (BLOCK.test(text)) return { error: `"${text}" contains a blocked word; type the tab name instead` };
  if (text.split(/\s+/).length > 3 || (hit.w ?? 0) > 0.2) return { error: "that looks like a whole row of text, not one tab; type the tab name instead" };
  return { label: text, x: hit.x + (hit.w ?? 0) / 2, y: 1 - hit.y, kind: "click" };
}

export interface Deps { read(): Promise<Obs[]>; click(x: number, y: number): Promise<void>; scroll(lines: number): Promise<void>; type(text: string, enter: boolean): Promise<void>; sleep(ms: number): Promise<void>; stopped(): boolean; status(s: string): void }
export interface RunResult { ok: boolean; log: string[]; pages: string[][]; error?: string }

export async function runRoute(r: Route, d: Deps, settleMs = 1500, vars: Record<string, string> = {}): Promise<RunResult> {
  const log: string[] = [], pages: string[][] = [];
  // Never let an MRN, date or other substituted value reach a log line, status or the Discord digest.
  const secret = Object.values(vars).filter((v) => v && v.length >= 2);
  const redact = (s: string) => secret.reduce((acc, v) => acc.split(v).join("[value]"), s);
  const say = (s: string) => d.status(redact(s));
  const note = (s: string) => log.push(redact(s));
  const fail = (error: string): RunResult => { note(`Stopped: ${error}`); return { ok: false, log, pages, error: redact(error) }; };
  if (!r.approved) return fail("route is not approved");
  let screen = await d.read();
  let start = banner(screen);
  if (!start) return fail("cannot read the patient banner at the top of the screen");
  for (const [i, st] of r.steps.entries()) {
    if (d.stopped()) return fail("stopped by you");
    if (!sameBanner(start, banner(screen))) return fail("patient banner changed");
    const kind = st.kind ?? "click";
    if (kind === "scroll") {
      say(`Step ${i + 1}/${r.steps.length}: scrolling`);
      await d.scroll(st.lines ?? -8); await d.sleep(800); screen = await d.read();
      if (!sameBanner(start, banner(screen))) return fail("patient banner changed");
      note(`Scrolled ${st.lines ?? -8} lines`); continue;
    }
    const typed = subst(st.text, vars); // MRN / encounter date / search term with templates filled
    if ((kind === "search" || kind === "row") && !typed) return fail(`step ${i + 1} needs a value (${st.label}) but none was provided`);
    if ((kind === "search" || kind === "row") && BLOCK.test(typed)) return fail(`refused "${typed}": looks like an action, not a search`);
    if (kind === "row") {
      say(`Step ${i + 1}/${r.steps.length}: opening the encounter`);
      let ok = false;
      for (let attempt = 0; attempt < 2 && !ok; attempt++) {
        const at = findRowByText(screen, typed, true, st);
        if ("error" in at) { if (attempt) return fail(at.error); await d.sleep(settleMs); screen = await d.read(); if (!sameBanner(start, banner(screen))) return fail("patient banner changed"); continue; }
        if (d.stopped()) return fail("stopped by you");
        await d.click(at.x, at.y); await d.sleep(settleMs); screen = await d.read();
        if (!sameBanner(start, banner(screen))) return fail("patient banner changed");
        ok = !st.expect || norm(screen.map((o) => o.text).join(" ")).includes(norm(subst(st.expect, vars)));
        note(`Opened the encounter${ok ? "" : `, did not see "${st.expect}" yet`}`);
      }
      if (!ok) return fail(`after opening the encounter, "${st.expect}" did not appear`);
      continue;
    }
    if (kind === "search" && st.rebanner) {
      // Open a patient: click the search box, type the MRN, and expect the patient to come up. The banner is meant to
      // change here, so instead of the wrong-patient guard we require the MRN (or taught expect) to show, then re-anchor.
      say(`Step ${i + 1}/${r.steps.length}: opening the patient`);
      const at = findLabel(screen, st.label, st);
      if ("error" in at) return fail(at.error);
      if (d.stopped()) return fail("stopped by you");
      await d.click(at.x, at.y); await d.sleep(300); await d.type(typed, true);
      const before = start, want = norm(subst(st.expect, vars) || typed);
      const tokenIn = (hay: string, w: string) => !!w && new RegExp(`(?:^| )${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?: |$)`).test(hay);
      let nb = "";
      // the banner must actually change to the new patient AND show the MRN as a whole token
      for (let a = 0; a < 2; a++) { await d.sleep(settleMs); screen = await d.read(); nb = banner(screen); if (nb !== before && tokenIn(nb, want)) break; }
      if (nb === before || !tokenIn(nb, want)) return fail("could not confirm the patient on screen after entering the MRN");
      start = nb; note(`Opened the patient`); continue;
    }
    say(`Step ${i + 1}/${r.steps.length}: ${kind === "search" ? `searching ${st.label}` : `opening ${st.label}`}`);
    let ok = false;
    for (let attempt = 0; attempt < 2 && !ok; attempt++) {
      const at = findLabel(screen, st.label, st);
      if ("error" in at) { if (attempt) return fail(at.error); await d.sleep(settleMs); screen = await d.read(); if (!sameBanner(start, banner(screen))) return fail("patient banner changed"); continue; }
      if (d.stopped()) return fail("stopped by you");
      await d.click(at.x, at.y);
      if (kind === "search") { await d.sleep(300); await d.type(typed, true); }
      await d.sleep(settleMs);
      screen = await d.read();
      if (!sameBanner(start, banner(screen))) return fail("patient banner changed");
      const text = norm(screen.map((o) => o.text).join(" "));
      ok = !st.expect || text.includes(norm(subst(st.expect, vars)));
      note(`${kind === "search" ? `Searched ${st.label}` : `Clicked ${st.label}`}${ok ? "" : `, did not see "${st.expect}" yet`}`);
    }
    if (!ok) return fail(`after ${kind === "search" ? "searching" : "clicking"} ${st.label}, "${st.expect}" did not appear`);
  }
  if (!sameBanner(start, banner(screen))) return fail("patient banner changed");
  let prev = "";
  for (let p = 0; p <= r.scrollPages; p++) {
    if (d.stopped()) return fail("stopped by you");
    const t = screen.map((o) => o.text).join("\n");
    if (t === prev) break; // bottom reached
    pages.push(screen.map((o) => o.text)); prev = t;
    if (p === r.scrollPages) break;
    d.status(`Reading page ${p + 2}`);
    await d.scroll(-8); await d.sleep(800); screen = await d.read();
    if (!sameBanner(start, banner(screen))) return fail("patient banner changed");
  }
  log.push(`Read ${pages.length} page(s)`);
  return { ok: true, log, pages };
}
