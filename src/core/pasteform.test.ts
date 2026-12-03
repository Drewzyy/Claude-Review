// @vitest-environment happy-dom
import { describe, it, expect } from "vitest";
import { parseRedcapHtml, parsePasted, mergeForm } from "./pasteform";

const HTML = `<form id="form"><table>
<tr id="txa-tr"><td class="labelrc">Received TXA? <div class="requiredlabel">* must provide value</div></td><td>
 <input type="hidden" name="txa" value=""><input type="radio" id="opt-txa_1" name="txa___radio" value="1"><label for="opt-txa_1">Yes</label>
 <input type="radio" id="opt-txa_0" name="txa___radio" value="0"><label for="opt-txa_0">No</label></td></tr>
<tr id="txa_dose-tr" style="display:none"><td class="labelrc">TXA dose (g)</td><td><input name="txa_dose" onblur="redcap_validate(this,'0','5','soft_typed','number',1)"></td></tr>
<tr id="arr-tr"><td class="labelrc">Arrival</td><td><input name="arr" fv="datetime_mdy"></td></tr>
<tr id="site-tr"><td class="labelrc">Site</td><td><select name="site"><option value=""></option><option value="1">North</option><option value="2">South</option></select></td></tr>
<tr id="prod-tr"><td class="labelrc">Products</td><td><label class="mc"><input type="checkbox" name="__chk__prod_RC_1">PRBC</label><label class="mc"><input type="checkbox" name="__chk__prod_RC_2">FFP</label></td></tr>
<tr id="nt-tr"><td class="labelrc">Notes</td><td><textarea name="nt"></textarea></td></tr>
<input type="hidden" name="redcap_csrf_token" value="x"><input type="submit" name="submit-btn-saverecord">
</table></form>`;

describe("paste REDCap page", () => {
  const d = parseRedcapHtml(HTML, "meds");
  const by = Object.fromEntries(d.fields.map((f) => [f.variable, f]));
  it("finds every field and type", () => {
    expect(d.fields.map((f) => `${f.variable}:${f.type}`)).toEqual(["txa:yesno", "txa_dose:text", "arr:text", "site:dropdown", "prod:checkbox", "nt:notes"]);
  });
  it("labels, choices, required, validation", () => {
    expect(by.txa.label).toBe("Received TXA?"); expect(by.txa.required).toBe(true);
    expect(by.site.choices).toEqual([{ code: "1", label: "North" }, { code: "2", label: "South" }]);
    expect(by.prod.choices).toEqual([{ code: "1", label: "PRBC" }, { code: "2", label: "FFP" }]);
    expect([by.txa_dose.validation, by.txa_dose.min, by.txa_dose.max]).toEqual(["number", "0", "5"]);
    expect(by.arr.validation).toBe("datetime_mdy");
  });
  it("rejects junk, accepts dictionary text, merges forms", () => {
    expect(() => parseRedcapHtml("<p>hello</p>", "x")).toThrow();
    expect(() => parsePasted("", "just words", "x")).toThrow();
    const dd = parsePasted("", 'Variable / Field Name,Form Name,Section Header,Field Type,Field Label\nage,demo,,text,Age', "x");
    const m = mergeForm(dd, d);
    expect(m.forms).toEqual(["demo", "meds"]);
    expect(mergeForm(m, parseRedcapHtml(HTML.replace(/nt/g, "zz"), "meds")).fields.filter((f) => f.form === "meds").map((f) => f.variable)).toContain("zz");
  });
});
import cap from "./fixture_capture.json";
describe("extension capture", () => {
  it("round-trips through parsePasted", () => {
    const d = parsePasted("", JSON.stringify(cap), "x");
    expect(d.forms).toEqual(["meds"]);
    expect(d.fields.map((f) => `${f.variable}:${f.type}`)).toEqual(["txa:radio", "txa_dose:text", "arrival:text", "site:dropdown", "prod:checkbox"]);
  });
});
