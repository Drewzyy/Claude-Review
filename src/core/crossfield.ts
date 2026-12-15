// Layer 7: cross-field checks. Rules come from study config.
import { RedcapField } from "./redcap";
import { visibility } from "./branching";
import { pretty } from "./study";

export type Rule = { kind: "sum"; total: string; parts: string[] } | { kind: "order"; before: string; after: string };
export function crossCheck(fields: RedcapField[], vals: Record<string, string>, rules: Rule[]): string[] {
  const out: string[] = [];
  for (const f of fields) {
    const vis = visibility(f.branching, vals);
    const has = f.type === "checkbox" ? f.choices.some((c) => vals[`${f.variable}___${c.code}`] === "1") : !!vals[f.variable];
    if (vis === "hidden" && has) out.push(`${pretty(f.variable)} has a value but its branching logic hides it`);
    if (vis === "visible" && f.required && !has) out.push(`${pretty(f.variable)} is required and empty`);
    if (vis === "unknown") out.push(`${pretty(f.variable)}: branching logic could not be evaluated`);
  }
  for (const r of rules) {
    if (r.kind === "sum") {
      const vs = [r.total, ...r.parts].map((v) => vals[v]);
      if (vs.some((v) => v == null || v === "")) continue;
      const [t, ...p] = vs.map(Number);
      if (Math.abs(p.reduce((a, b) => a + b, 0) - t) > 1e-9) out.push(`${r.parts.map(pretty).join(" + ")} does not equal ${pretty(r.total)}`);
    } else {
      const a = vals[r.before], b = vals[r.after];
      if (a && b && a > b) out.push(`${pretty(r.before)} is after ${pretty(r.after)}`); // ISO ymd strings compare correctly
    }
  }
  return out;
}
