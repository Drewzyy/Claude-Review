import { parseCsv } from "./csv";

export type FieldType = "text" | "notes" | "dropdown" | "radio" | "checkbox" | "yesno" | "truefalse"
  | "calc" | "file" | "slider" | "descriptive" | "sql";

export interface Choice { code: string; label: string }
export interface RedcapField {
  variable: string; form: string; section: string; type: FieldType; label: string;
  choices: Choice[]; calc?: string; note: string; validation: string;
  min: string; max: string; identifier: boolean; branching: string; required: boolean;
}
export interface Dictionary { fields: RedcapField[]; forms: string[]; warnings: string[] }

const COLS: Record<string, keyof RedcapField> = {
  "variable / field name": "variable", "form name": "form", "section header": "section",
  "field type": "type", "field label": "label", "field note": "note",
  "text validation type or show slider number": "validation",
  "text validation min": "min", "text validation max": "max",
  "identifier?": "identifier", "branching logic (show field only if...)": "branching",
  "required field?": "required",
};
const CHOICE_COL = "choices, calculations, or slider labels";

export function parseChoices(raw: string): Choice[] {
  if (!raw.trim()) return [];
  return raw.split("|").map((p) => {
    const i = p.indexOf(",");
    return i < 0 ? { code: p.trim(), label: p.trim() } : { code: p.slice(0, i).trim(), label: p.slice(i + 1).trim() };
  });
}

export function parseDictionary(csv: string): Dictionary {
  const rows = parseCsv(csv);
  const warnings: string[] = [];
  if (!rows.length) throw new Error("Empty data dictionary");
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const idx = (n: string) => head.indexOf(n);
  if (idx("variable / field name") < 0 || idx("field type") < 0)
    throw new Error("Not a REDCap data dictionary: missing 'Variable / Field Name' or 'Field Type' column");
  const fields: RedcapField[] = [];
  const seen = new Set<string>();
  rows.slice(1).forEach((r, n) => {
    const get = (c: string) => (idx(c) >= 0 ? (r[idx(c)] ?? "").trim() : "");
    const f: any = {};
    for (const [col, key] of Object.entries(COLS)) f[key] = get(col);
    f.identifier = f.identifier.toLowerCase() === "y";
    f.required = f.required.toLowerCase() === "y";
    const rawChoices = get(CHOICE_COL);
    if (f.type === "calc") { f.calc = rawChoices; f.choices = []; }
    else if (f.type === "yesno") f.choices = [{ code: "1", label: "Yes" }, { code: "0", label: "No" }];
    else if (f.type === "truefalse") f.choices = [{ code: "1", label: "True" }, { code: "0", label: "False" }];
    else f.choices = ["dropdown", "radio", "checkbox"].includes(f.type) ? parseChoices(rawChoices) : [];
    if (!f.variable) { warnings.push(`Row ${n + 2}: missing variable name, skipped`); return; }
    if (seen.has(f.variable)) warnings.push(`Row ${n + 2}: duplicate variable ${f.variable}`);
    if (["dropdown", "radio", "checkbox"].includes(f.type) && !f.choices.length)
      warnings.push(`${f.variable}: ${f.type} with no choices`);
    seen.add(f.variable);
    fields.push(f as RedcapField);
  });
  return { fields, forms: [...new Set(fields.map((f) => f.form))], warnings };
}
