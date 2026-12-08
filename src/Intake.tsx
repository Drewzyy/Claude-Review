import { useState } from "react";
import { readFile, readPaste, type IntakeItem } from "./core/intake";

const kb = (n: number) => (n < 1024 ? `${n} B` : `${Math.round(n / 1024)} KB`);
const describe = (it: IntakeItem) => {
  const d = it.doc;
  if (it.dict) return `${d.name}: ${d.kind === "dictionary" ? "data dictionary" : "REDCap form"}, ${it.dict.fields.length} fields`;
  if (it.registry) return `${d.name}: registry, ${it.registry.rows.length} rows`;
  return `${d.name}: ${d.kind}, ${kb(d.text.length)} of text`;
};

/** Drop zone + file chooser + paste box. Everything is read locally; onItems receives what was understood. */
export function Intake({ onItems }: { onItems: (items: IntakeItem[]) => void }) {
  const [over, setOver] = useState(false);
  const [typed, setTyped] = useState("");
  const [status, setStatus] = useState<{ text: string; err: boolean }[]>([]);

  const take = async (files: File[]) => {
    const ok: IntakeItem[] = [], log: { text: string; err: boolean }[] = [];
    for (const file of files) {
      try {
        const it = await readFile(file);
        ok.push(it);
        log.push({ text: it.note ? `${file.name}: ${it.note}` : describe(it), err: !!it.note });
      } catch (e) {
        log.push({ text: `${file.name}: ${(e as Error).message || "could not be read"}`, err: true });
      }
    }
    setStatus(log);
    if (ok.length) onItems(ok);
  };
  const takePaste = (html: string, text: string) => {
    const items = readPaste(html, text);
    if (!items.length) { setStatus([{ text: "Nothing to add.", err: true }]); return false; }
    setStatus(items.map((it) => ({ text: it.note ?? describe(it), err: !!it.note })));
    onItems(items);
    return true;
  };

  return (
    <div className="card">
      <div className={"drop" + (over ? " over" : "")}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); void take(Array.from(e.dataTransfer.files)); }}>
        <div>Drop emails (.eml), PDFs, Word files, spreadsheets, or REDCap dictionaries here</div>
        <label className="primary" style={{ cursor: "pointer", alignSelf: "center" }}>
          Choose files
          <input type="file" multiple style={{ display: "none" }}
            onChange={(e) => { const fs = Array.from(e.target.files ?? []); e.target.value = ""; void take(fs); }} />
        </label>
        <textarea rows={4} placeholder="Paste emails or notes here" value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onPaste={(e) => {
            const html = e.clipboardData.getData("text/html"), text = e.clipboardData.getData("text/plain");
            if (html && /<tr/i.test(html) || text.trim().startsWith('{"chartpilot"')) { e.preventDefault(); if (takePaste(html, text)) setTyped(""); }
          }} />
        <div className="row" style={{ justifyContent: "center", marginBottom: 0 }}>
          <button className="primary" disabled={!typed.trim()} onClick={() => { if (takePaste("", typed)) setTyped(""); }}>Add pasted text</button>
          <span className="muted small">Outlook .msg files: save as .eml, or paste the text.</span>
        </div>
      </div>
      {status.map((s, i) => <div key={i} className={"small" + (s.err ? "" : " muted")} style={s.err ? { color: "#c0392b" } : undefined}>{s.text}</div>)}
    </div>
  );
}
