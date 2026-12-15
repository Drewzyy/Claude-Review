// Study configuration is data, not code. See studies/example.json.

// A REDCap variable is a machine name like surgery_date. Show it to people with the
// underscores as spaces. The real variable is never changed, only how it reads on screen.
export const pretty = (variable: string) => variable.replace(/_/g, " ").trim();

// REDCap labels often carry HTML (e.g. <b>..</b><br>). Strip it to plain text for display.
export const cleanLabel = (label: string) => label.replace(/<[^>]+>/g, " ").replace(/&nbsp;/gi, " ").replace(/\s+/g, " ").trim();

export interface FieldStrategy {
  variable: string;
  primary: string[]; secondary: string[];
  terms: string[]; exclude?: string[];
  window?: { anchor: string; startMin: number; endMin: number; startInclusive?: boolean; endInclusive?: boolean };
  absenceMeansNo?: { value: string; requiresSearched: string[] }; // when NOT_DOCUMENTED may be entered, and which locations must be searched first
  verify?: string[];
}
export interface TransfusionRules {
  products: Record<string, string[]>;            // canonical product -> synonyms
  confirmingSources: string[];                    // sources that independently confirm administration
  countDocumentedUnconfirmed: boolean;            // protocol choice
  mlPerUnit?: Record<string, number>;             // only if protocol explicitly allows conversion
  duplicateWindowMin: number;                     // flag (never merge) un-numbered admins this close together
}
export interface Study { name: string; protocolNote: string; fields: FieldStrategy[]; transfusion?: TransfusionRules; sourceRank: string[] }

export type FieldState = "POPULATED" | "NOT_FOUND" | "NOT_DOCUMENTED" | "UNVERIFIED" | "CONFLICT";
export interface FieldResult {
  variable: string; state: FieldState; value?: string;
  evidence: { source: string; excerpt: string; time?: string }[];
  searched: string[]; reason?: string;
}

/** Decide final state after searching. Never turns absence into "No" unless the study says so and every required location was searched. */
export function resolveAbsence(s: FieldStrategy, searched: string[]): FieldResult {
  const a = s.absenceMeansNo;
  const missing = a ? a.requiresSearched.filter((l) => !searched.includes(l)) : [];
  if (a && !missing.length)
    return { variable: s.variable, state: "NOT_DOCUMENTED", value: a.value, evidence: [], searched, reason: "Absent after required search; study rule maps absence to this value" };
  return { variable: s.variable, state: "NOT_FOUND", evidence: [], searched,
    reason: a ? `Not searched yet: ${missing.join(", ")}` : "Not found; study has no absence rule, left blank" };
}

/** Older versions saved a synthetic example rule set into every study; replace it with empty rules. */
export function cleanRules(r: Study | undefined, empty: Study): Study {
  return !r || r.name === "Example (synthetic)" ? empty : r;
}
