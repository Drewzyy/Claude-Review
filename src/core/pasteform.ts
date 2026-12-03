// Build field definitions from a copied REDCap data entry page (the HTML the browser puts on the clipboard).
// Branching logic is not in copied HTML, so pasted forms have none; load the data dictionary for that.
import { RedcapField, Dictionary, FieldType, Choice, parseDictionary } from "./redcap";

const txt = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();

export function parseRedcapHtml(html: string, formName: string): Dictionary {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const fields: RedcapField[] = [], warnings: string[] = [], seen = new Set<string>();
  const add = (variable: string, type: FieldType, row: Element | null, choices: Choice[] = [], validation = "", min = "", max = "") => {
    if (!variable || seen.has(variable) || /^(redcap_|__|record_id_)/.test(variable) && variable !== "record_id") return;
    seen.add(variable);
    const labelTd = row?.querySelector("td.labelrc, td.labelmatrix, [data-mlm-field-label]") ?? row?.querySelector("td");
    const required = !!row?.querySelector(".requiredlabel") || /must provide value/i.test(txt(row));
    const label = txt(labelTd).replace(/\*\s*must provide value/i, "").trim() || variable;
    if (type === "radio" && choices.length === 2 && choices.every((c) => /^(1|0)$/.test(c.code)) && choices.some((c) => /^yes$/i.test(c.label))) type = "yesno";
    fields.push({ variable, form: formName, section: "", type, label, choices, note: "", validation, min, max, identifier: false, branching: "", required });
  };
  const rowOf = (el: Element, v: string) => doc.getElementById(`${v}-tr`) ?? el.closest("tr");
  const optLabel = (inp: Element) => {
    const id = inp.getAttribute("id");
    const l = (id && doc.querySelector(`label[for="${CSS.escape(id)}"]`)) || inp.closest("label") || inp.parentElement?.querySelector("label.mc");
    return txt(l) || inp.getAttribute("value") || "";
  };
  doc.querySelectorAll("input, select, textarea").forEach((el) => {
    const name = el.getAttribute("name") ?? "", tag = el.tagName.toLowerCase(), type = (el.getAttribute("type") ?? "text").toLowerCase();
    if (type === "radio" && name.endsWith("___radio")) {
      const v = name.slice(0, -8);
      if (seen.has(v)) return;
      const choices = [...doc.querySelectorAll(`input[type=radio][name="${CSS.escape(name)}"]`)].map((r) => ({ code: r.getAttribute("value") ?? "", label: optLabel(r) }));
      return add(v, "radio", rowOf(el, v), choices);
    }
    const chk = name.match(/^__chk__(.+)_RC_(.+)$/);
    if (chk) {
      const v = chk[1]; if (seen.has(v)) return;
      const choices = [...doc.querySelectorAll(`input[type=checkbox][name^="__chk__${CSS.escape(v)}_RC_"]`)].map((c) => ({ code: (c.getAttribute("name") ?? "").split("_RC_")[1], label: optLabel(c) }));
      return add(v, "checkbox", rowOf(el, v), choices);
    }
    if (type === "hidden" || type === "button" || type === "submit" || !name) return;
    if (tag === "select") {
      const choices = [...el.querySelectorAll("option")].filter((o) => o.getAttribute("value")).map((o) => ({ code: o.getAttribute("value")!, label: txt(o) }));
      return add(name, "dropdown", rowOf(el, name), choices);
    }
    if (tag === "textarea") return add(name, "notes", rowOf(el, name));
    if (el.hasAttribute("readonly") && /calc/i.test(el.getAttribute("class") ?? "")) return add(name, "calc", rowOf(el, name));
    const blur = el.getAttribute("onblur") ?? "";
    const m = blur.match(/redcap_validate\(this,'([^']*)','([^']*)','[^']*','([^']+)'/);
    add(name, "text", rowOf(el, name), [], el.getAttribute("fv") ?? m?.[3] ?? "", m?.[1] ?? "", m?.[2] ?? "");
  });
  if (!fields.length) throw new Error("No REDCap fields found in the pasted content. Copy the whole data entry page (Cmd+A, then Cmd+C) from Chrome.");
  warnings.push("Branching logic is not included when copying a page. Conditional fields will always show. Load the data dictionary CSV to get branching.");
  return { fields, forms: [formName], warnings };
}

/** Accepts pasted page HTML, or a data dictionary CSV pasted as text. */
export function parsePasted(html: string, text: string, formName: string): Dictionary {
  const t = text.trim();
  if (t.startsWith('{"chartpilot":"form"')) { const j = JSON.parse(t); return parseRedcapHtml(j.html, j.form || formName); }
  if (/^﻿?"?Variable \/ Field Name/i.test(text.trim())) return parseDictionary(text);
  if (html) return parseRedcapHtml(html, formName);
  throw new Error("The paste had no page structure. Copy from the REDCap page in Chrome, or paste the data dictionary CSV text.");
}

/** Add or replace one form's fields in a dictionary. */
export function mergeForm(base: Dictionary | null, add: Dictionary): Dictionary {
  const forms = new Set(add.forms);
  const keep = (base?.fields ?? []).filter((f) => !forms.has(f.form));
  const fields = [...keep, ...add.fields];
  return { fields, forms: [...new Set(fields.map((f) => f.form))], warnings: add.warnings };
}
