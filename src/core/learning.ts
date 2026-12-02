// Versioned procedural rules. A rule never holds patient answers, only where/how to look.
export interface RuleStats { success: number; fail: number; corrected: number; lastUsed?: string }
export interface LearnedRule { variable: string; location: string; terms: string[]; approved: boolean; stats: RuleStats }
export interface RuleSet { version: number; rules: LearnedRule[]; history: { version: number; rules: LearnedRule[]; note: string }[] }

const PHI = /\b\d{6,}\b|\b\d{1,2}\/\d{1,2}\/\d{2,4}\b|\bMRN\b|\bDOB\b/i;
export const empty = (): RuleSet => ({ version: 0, rules: [], history: [] });

export function propose(s: RuleSet, r: Omit<LearnedRule, "approved" | "stats">, note: string): RuleSet {
  if ([r.location, ...r.terms].some((t) => PHI.test(t))) throw new Error("Rule text looks like it contains patient identifiers");
  const rules = s.rules.filter((x) => !(x.variable === r.variable && x.location === r.location));
  rules.push({ ...r, approved: false, stats: { success: 0, fail: 0, corrected: 0 } });
  return { version: s.version + 1, rules, history: [...s.history, { version: s.version, rules: s.rules, note }] };
}
export const approve = (s: RuleSet, variable: string, location: string): RuleSet =>
  ({ ...s, version: s.version + 1, history: [...s.history, { version: s.version, rules: s.rules, note: `approve ${variable}@${location}` }],
     rules: s.rules.map((r) => (r.variable === variable && r.location === location ? { ...r, approved: true } : r)) });
export function record(s: RuleSet, variable: string, location: string, outcome: "success" | "fail" | "corrected", when: string): RuleSet {
  return { ...s, rules: s.rules.map((r) => r.variable === variable && r.location === location
    ? { ...r, stats: { ...r.stats, [outcome]: r.stats[outcome] + 1, lastUsed: when } } : r) };
}
export function rollback(s: RuleSet, toVersion: number): RuleSet {
  const h = s.history.find((x) => x.version === toVersion);
  if (!h) throw new Error(`No version ${toVersion}`);
  return { version: s.version + 1, rules: h.rules, history: [...s.history, { version: s.version, rules: s.rules, note: `rollback to ${toVersion}` }] };
}
/** Search order for a variable: approved rules first, by success rate with a minimum sample. Unapproved rules are suggestions only. */
export function ranked(s: RuleSet, variable: string, minSamples = 3) {
  const score = (r: LearnedRule) => { const n = r.stats.success + r.stats.fail + r.stats.corrected; return n < minSamples ? -1 : r.stats.success / n; };
  return s.rules.filter((r) => r.variable === variable).sort((a, b) => Number(b.approved) - Number(a.approved) || score(b) - score(a));
}
/** "Learned" needs approval plus enough successes across patients, not one lucky hit. */
export const isLearned = (r: LearnedRule, minSuccess = 3, maxErrRate = 0.1) => {
  const n = r.stats.success + r.stats.fail + r.stats.corrected;
  return r.approved && r.stats.success >= minSuccess && n > 0 && (r.stats.fail + r.stats.corrected) / n <= maxErrRate;
};
