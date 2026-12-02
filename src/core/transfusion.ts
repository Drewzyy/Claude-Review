// Unit-level transfusion reconciliation. Orders and issues are never counted as given.
import { Stamp, Window, place, Placement } from "./time";
import { TransfusionRules } from "./study";

export type EventKind = "order" | "issue" | "administration" | "returned" | "mention";
export interface TxEvent { id: string; kind: EventKind; product: string; source: string; unitNumber?: string; quantity?: number; qtyUnit?: "unit" | "mL"; start?: Stamp | null; excerpt: string }
export type TxStatus = "CONFIRMED_ADMINISTERED" | "DOCUMENTED_UNCONFIRMED" | "ORDERED_NOT_ADMINISTERED" | "ISSUED_NOT_CONFIRMED" | "MENTION_INSUFFICIENT" | "CONFLICT";
export interface TxUnit { key: string; product: string; status: TxStatus; units: number | null; start: Stamp | null; placement: Placement; events: TxEvent[]; flags: string[] }
export interface ProductTotal { product: string; found: boolean; count: number | null; verified: boolean; reasons: string[] }

export function canonicalProduct(text: string, r: TransfusionRules): string | null {
  const t = text.toLowerCase();
  for (const [p, syn] of Object.entries(r.products)) if (syn.some((s) => new RegExp(`\\b${s.toLowerCase()}\\b`).test(t))) return p;
  return null;
}

export function reconcile(events: TxEvent[], r: TransfusionRules, w: Window): { units: TxUnit[]; totals: ProductTotal[] } {
  const groups = new Map<string, TxEvent[]>();
  for (const e of events) {
    const key = e.unitNumber ? `${e.product}#${e.unitNumber}` : `${e.product}@${e.id}`; // no unit number: never auto-merge
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  const units: TxUnit[] = [];
  for (const [key, ev] of groups) {
    const admins = ev.filter((e) => e.kind === "administration"), flags: string[] = [];
    let status: TxStatus;
    if (admins.length && ev.some((e) => e.kind === "returned")) { status = "CONFLICT"; flags.push("Administered and returned both documented"); }
    else if (admins.length) {
      const confirmed = admins.some((e) => r.confirmingSources.includes(e.source)) || new Set(admins.map((e) => e.source)).size > 1;
      status = confirmed ? "CONFIRMED_ADMINISTERED" : "DOCUMENTED_UNCONFIRMED";
    } else if (ev.some((e) => e.kind === "issue")) status = "ISSUED_NOT_CONFIRMED";
    else if (ev.some((e) => e.kind === "order")) status = "ORDERED_NOT_ADMINISTERED";
    else status = "MENTION_INSUFFICIENT";
    // start time: administration time only, never order/issue time
    const starts = admins.map((e) => e.start).filter((s): s is Stamp => !!s);
    const distinct = [...new Set(starts.map((s) => s.min))];
    if (distinct.length > 1 && Math.max(...distinct) - Math.min(...distinct) > 60) flags.push("Sources disagree on administration time by over 60 min");
    const start = starts.sort((a, b) => a.min - b.min)[0] ?? null;
    let placement = place(start, w);
    if (flags.length && placement !== "unknown" && starts.some((s) => place(s, w) !== placement)) { placement = "unknown"; flags.push("Time conflict crosses window boundary"); }
    if (status !== "MENTION_INSUFFICIENT" && admins.length && !start) flags.push("No administration time");
    // quantity
    let q: number | null = null;
    const a0 = admins[0] ?? ev[0];
    if (a0.unitNumber) q = 1;
    else if (a0.quantity != null && a0.qtyUnit === "unit") q = a0.quantity;
    else if (a0.quantity != null && a0.qtyUnit === "mL" && r.mlPerUnit?.[a0.product]) q = a0.quantity / r.mlPerUnit[a0.product];
    else if (admins.length) flags.push(a0.qtyUnit === "mL" ? "Volume in mL and protocol gives no conversion" : "Quantity not documented");
    units.push({ key, product: ev[0].product, status, units: q, start, placement, events: ev, flags });
  }
  // flag (do not merge) possible duplicates among un-numbered administrations
  const loose = units.filter((u) => !u.events[0].unitNumber && u.start && u.events.some((e) => e.kind === "administration"));
  for (const a of loose) for (const b of loose)
    if (a !== b && a.product === b.product && a.events[0].source !== b.events[0].source && Math.abs(a.start!.min - b.start!.min) <= r.duplicateWindowMin)
      if (!a.flags.includes("Possible duplicate of another source's entry")) a.flags.push("Possible duplicate of another source's entry");

  const totals: ProductTotal[] = Object.keys(r.products).map((product) => {
    const reasons: string[] = [];
    let count = 0, verified = true;
    for (const u of units.filter((x) => x.product === product)) {
      const counts = u.status === "CONFIRMED_ADMINISTERED" || (u.status === "DOCUMENTED_UNCONFIRMED" && r.countDocumentedUnconfirmed);
      if (u.status === "CONFLICT" || (u.status === "DOCUMENTED_UNCONFIRMED" && !r.countDocumentedUnconfirmed)) { verified = false; reasons.push(`${u.key}: ${u.status}`); }
      if (!counts) continue;
      if (u.placement === "unknown") { verified = false; reasons.push(`${u.key}: window unknown`); continue; }
      if (u.placement !== "in") continue;
      if (u.units == null) { verified = false; reasons.push(`${u.key}: quantity unknown`); continue; }
      if (u.flags.some((f) => f.startsWith("Possible duplicate"))) { verified = false; reasons.push(`${u.key}: possible duplicate`); }
      count += u.units;
    }
    const found = units.some((x) => x.product === product && x.events.some((e) => e.kind === "administration"));
    // nothing found => null, not 0: zero is only entered via the study's absence rule (resolveAbsence)
    return { product, found, count: found && verified ? count : null, verified, reasons };
  });
  return { units, totals };
}
