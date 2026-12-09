// Taught Epic navigation. Clicks only labels the user taught and approved, verifies every step,
// never types, never clicks risky words, and stops if the patient banner changes.
import { Obs } from "./extract";

// x,y: normalized top-left coords of the taught click. kind: click a tab (default), search = click then type + Enter, scroll = move the view.
export interface Step { label: string; x: number; y: number; expect?: string; kind?: "click" | "search" | "scroll"; text?: string; lines?: number }
export interface Route { name: string; steps: Step[]; approved: boolean; scrollPages: number }
export const BLOCK = /\b(sign|signed|submit|order|orders|accept|discontinue|delete|cosign|refuse|close|log ?out|sign ?out|exit|cancel|remove|verify|release|send|print|new note|edit)\b/i;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
const center = (o: Obs) => ({ x: o.x + (o.w ?? 0) / 2, y: 1 - o.y });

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

export interface Deps { read(): Promise<Obs[]>; click(x: number, y: number): Promise<void>; scroll(lines: number): Promise<void>; type(text: string, enter: boolean): Promise<void>; sleep(ms: number): Promise<void>; stopped(): boolean; status(s: string): void }
export interface RunResult { ok: boolean; log: string[]; pages: string[][]; error?: string }

export async function runRoute(r: Route, d: Deps, settleMs = 1500): Promise<RunResult> {
  const log: string[] = [], pages: string[][] = [];
  const fail = (error: string): RunResult => { log.push(`Stopped: ${error}`); return { ok: false, log, pages, error }; };
  if (!r.approved) return fail("route is not approved");
  let screen = await d.read();
  const start = banner(screen);
  if (!start) return fail("cannot read the patient banner at the top of the screen");
  for (const [i, st] of r.steps.entries()) {
    if (d.stopped()) return fail("stopped by you");
    if (!sameBanner(start, banner(screen))) return fail("patient banner changed");
    const kind = st.kind ?? "click";
    if (kind === "scroll") {
      d.status(`Step ${i + 1}/${r.steps.length}: scrolling`);
      await d.scroll(st.lines ?? -8); await d.sleep(800); screen = await d.read();
      if (!sameBanner(start, banner(screen))) return fail("patient banner changed");
      log.push(`Scrolled ${st.lines ?? -8} lines`); continue;
    }
    if (kind === "search" && st.text && BLOCK.test(st.text)) return fail(`refused to type "${st.text}": looks like an action, not a search`);
    d.status(`Step ${i + 1}/${r.steps.length}: ${kind === "search" ? `searching ${st.label}` : `opening ${st.label}`}`);
    let ok = false;
    for (let attempt = 0; attempt < 2 && !ok; attempt++) {
      const at = findLabel(screen, st.label, st);
      if ("error" in at) { if (attempt) return fail(at.error); await d.sleep(settleMs); screen = await d.read(); if (!sameBanner(start, banner(screen))) return fail("patient banner changed"); continue; }
      if (d.stopped()) return fail("stopped by you");
      await d.click(at.x, at.y);
      if (kind === "search") { await d.sleep(300); await d.type(st.text ?? "", true); }
      await d.sleep(settleMs);
      screen = await d.read();
      if (!sameBanner(start, banner(screen))) return fail("patient banner changed");
      const text = norm(screen.map((o) => o.text).join(" "));
      ok = !st.expect || text.includes(norm(st.expect));
      log.push(`${kind === "search" ? `Searched ${st.label} for "${st.text}"` : `Clicked ${st.label}`}${ok ? "" : `, did not see "${st.expect}" yet`}`);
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
