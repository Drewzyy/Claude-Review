// Evaluator for REDCap branching logic, e.g. [txa] = '1' and ([chk(2)] = '1' or [age] >= 18)
// Values: record of variable -> string; checkboxes stored as "var___code" = "1"/"0".
// Unknown syntax throws, so callers treat the field as "visibility unknown" rather than guessing.
export type Record_ = Record<string, string>;
type Tok = { chk?: boolean; t: "var" | "str" | "num" | "op" | "lp" | "rp" | "and" | "or" | "not"; v: string };

function lex(src: string): Tok[] {
  const out: Tok[] = []; let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === "[") {
      const j = src.indexOf("]", i); if (j < 0) throw new Error("Unclosed [");
      let name = src.slice(i + 1, j).trim(); i = j + 1;
      // [event][var] smart variable: keep last segment
      while (src[i] === "[") { const k = src.indexOf("]", i); name = src.slice(i + 1, k).trim(); i = k + 1; }
      const m = name.match(/^(\w+)\((\w+)\)$/);
      out.push({ t: "var", v: m ? `${m[1]}___${m[2]}` : name, chk: !!m }); continue;
    }
    if (c === "'" || c === '"') {
      const j = src.indexOf(c, i + 1); if (j < 0) throw new Error("Unclosed string");
      out.push({ t: "str", v: src.slice(i + 1, j) }); i = j + 1; continue;
    }
    const two = src.slice(i, i + 2);
    if (["<>", "!=", ">=", "<="].includes(two)) { out.push({ t: "op", v: two === "!=" ? "<>" : two }); i += 2; continue; }
    if ("=<>".includes(c)) { out.push({ t: "op", v: c }); i++; continue; }
    if (c === "(") { out.push({ t: "lp", v: c }); i++; continue; }
    if (c === ")") { out.push({ t: "rp", v: c }); i++; continue; }
    const num = src.slice(i).match(/^-?\d+(\.\d+)?/);
    if (num) { out.push({ t: "num", v: num[0] }); i += num[0].length; continue; }
    const w = src.slice(i).match(/^[a-zA-Z_]+/);
    if (w) {
      const lw = w[0].toLowerCase();
      if (lw === "and" || lw === "or" || lw === "not") out.push({ t: lw, v: lw } as Tok);
      else throw new Error(`Unsupported token: ${w[0]}`);
      i += w[0].length; continue;
    }
    throw new Error(`Unexpected character: ${c}`);
  }
  return out;
}

export function evaluateBranching(logic: string, rec: Record_): boolean {
  if (!logic.trim()) return true;
  const toks = lex(logic); let p = 0;
  const peek = () => toks[p];
  const or = (): boolean => { let l = and(); while (peek()?.t === "or") { p++; const r = and(); l = l || r; } return l; };
  const and = (): boolean => { let l = un(); while (peek()?.t === "and") { p++; const r = un(); l = l && r; } return l; };
  const un = (): boolean => {
    if (peek()?.t === "not") { p++; return !un(); }
    if (peek()?.t === "lp") { p++; const v = or(); if (peek()?.t !== "rp") throw new Error("Missing )"); p++; return v; }
    return cmp();
  };
  const operand = (): string => {
    const k = toks[p++]; if (!k) throw new Error("Unexpected end");
    if (k.t === "var") return rec[k.v] ?? (k.chk ? "0" : ""); // unchecked box = "0" in REDCap
    if (k.t === "str" || k.t === "num") return k.v;
    throw new Error(`Expected value, got ${k.v}`);
  };
  const cmp = (): boolean => {
    const a = operand(); const o = toks[p++];
    if (o?.t !== "op") throw new Error("Expected comparison operator");
    const b = operand();
    const na = Number(a), nb = Number(b), numeric = a !== "" && b !== "" && !isNaN(na) && !isNaN(nb);
    switch (o.v) {
      case "=": return numeric ? na === nb : a === b;
      case "<>": return numeric ? na !== nb : a !== b;
      default:
        if (!numeric) return false; // REDCap: comparing blank/non-numeric is false
        return o.v === ">" ? na > nb : o.v === "<" ? na < nb : o.v === ">=" ? na >= nb : na <= nb;
    }
  };
  const v = or();
  if (p !== toks.length) throw new Error("Trailing tokens");
  return v;
}

export type Visibility = "visible" | "hidden" | "unknown";
export function visibility(logic: string, rec: Record_): Visibility {
  try { return evaluateBranching(logic, rec) ? "visible" : "hidden"; } catch { return "unknown"; }
}
