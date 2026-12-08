// @vitest-environment happy-dom
import { describe, it, expect } from "vitest";
import * as XLSX from "xlsx";
import JSZip from "jszip";
import { readFile, readPaste, digest, guessProjectName } from "./intake";
import { newProject } from "./tracker";

const f = (name: string, body: string | Uint8Array | ArrayBuffer) => new File([body as BlobPart], name);
const today = new Date(2026, 11, 8);
const P = () => newProject({ id: "p1", name: "Pilot", irb: "Not Started" });

describe("readFile", () => {
  it("parses a multipart eml", async () => {
    const eml = "Subject: Fwd: Pilot chart review\nFrom: A <a@example.org>\nContent-Type: multipart/alternative; boundary=b\n\n--b\nContent-Type: text/plain\nContent-Transfer-Encoding: quoted-printable\n\nIRB approved=21\n--b\nContent-Type: text/html\n\n<p>x</p>\n--b--\n";
    const it1 = await readFile(f("project-email.eml", eml));
    expect(it1.doc.kind).toBe("email");
    expect(it1.doc.text).toBe("IRB approved!");
    expect(it1.doc.meta?.subject).toBe("Fwd: Pilot chart review");
    expect(guessProjectName([it1])).toBe("Pilot chart review");
  });
  it("handles a base64 eml", async () => {
    const eml = `Subject: B64\nContent-Type: text/plain; charset=utf-8\nContent-Transfer-Encoding: base64\n\n${btoa("hello world")}\n`;
    expect((await readFile(f("b.eml", eml))).doc.text).toBe("hello world");
  });
  it("explains .msg", async () => {
    const r = await readFile(f("x.msg", "junk"));
    expect(r.doc.kind).toBe("other");
    expect(r.note).toMatch(/\.eml/);
  });
  it("detects a data dictionary csv", async () => {
    const r = await readFile(f("dd.csv", 'Variable / Field Name,Form Name,Section Header,Field Type,Field Label\nage,demo,,text,Age\n'));
    expect(r.doc.kind).toBe("dictionary");
    expect(r.dict?.fields[0].variable).toBe("age");
  });
  it("reads a csv registry", async () => {
    const r = await readFile(f("reg.csv", "id,status\nS1,open\nS2,closed\n"));
    expect(r.doc.kind).toBe("registry");
    expect(r.registry).toEqual({ headers: ["id", "status"], rows: [["S1", "open"], ["S2", "closed"]] });
  });
  it("reads the first sheet of an xlsx", async () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["id", "n"], ["S1", 5], ["S2", 7]]), "A");
    const buf = XLSX.write(wb, { type: "array", bookType: "xlsx" });
    const r = await readFile(f("reg.xlsx", buf));
    expect(r.registry?.headers).toEqual(["id", "n"]);
    expect(r.registry?.rows).toEqual([["S1", "5"], ["S2", "7"]]);
  });
  it("reads a docx built in-test", async () => {
    const z = new JSZip();
    z.file("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
    z.file("_rels/.rels", '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
    z.file("word/document.xml", '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Protocol summary</w:t></w:r></w:p><w:p><w:r><w:t>DUA drafting</w:t></w:r></w:p></w:body></w:document>');
    const r = await readFile(f("p.docx", await z.generateAsync({ type: "arraybuffer" })));
    expect(r.doc.kind).toBe("docx");
    expect(r.doc.text).toContain("Protocol summary");
  });
  it("reads plain text and rejects empty", async () => {
    expect((await readFile(f("n.txt", "hello"))).doc.kind).toBe("text");
    expect((await readFile(f("e.txt", " "))).note).toBeTruthy();
  });
  it("redcap html", async () => {
    const html = '<form><table><tr id="age-tr"><td class="labelrc">Age</td><td><input name="age"></td></tr></table></form>';
    const r = await readFile(f("form.html", html));
    expect(r.doc.kind).toBe("redcap_form");
    expect(r.dict?.fields[0].variable).toBe("age");
    expect(readPaste(html, "Age")[0].doc.kind).toBe("redcap_form");
    expect((await readFile(f("n.html", "<p>IRB approved</p>"))).doc.kind).toBe("text");
  });
});

describe("readPaste", () => {
  it("splits an Outlook thread into emails", () => {
    const t = "From: Dr. Lee <lee@example.org>\nSent: Tuesday, December 8, 2026 9:15 AM\nTo: Alex\nSubject: RE: Pilot\n\nIRB approved.\n\nFrom: Alex <alex@example.org>\nSent: Monday, December 7, 2026 4:00 PM\nTo: Dr. Lee\nSubject: Pilot\n\nSubmitted.\n";
    const r = readPaste("", t);
    expect(r.map((x) => x.doc.kind)).toEqual(["email", "email"]);
    expect(guessProjectName(r)).toBe("Pilot");
  });
  it("plain text is one item; empty is none", () => {
    expect(readPaste("", "Met with PI today.\nMore")).toHaveLength(1);
    expect(readPaste("", "  ")).toHaveLength(0);
  });
  it("bad chartpilot json gives a note, not a throw", () => {
    expect(readPaste("", '{"chartpilot":"form"').length).toBeLessThanOrEqual(1);
  });
});

describe("digest", () => {
  it("merges changes and tasks across emails", () => {
    const items = readPaste("", "From: Dr. Lee <lee@example.org>\nSent: Tuesday, December 8, 2026 9:15 AM\nTo: Alex\nSubject: IRB 12345 update\n\nThe IRB approved the protocol.\n\nFrom: Alex <alex@example.org>\nSent: Monday, December 7, 2026 4:00 PM\nTo: Me\nSubject: todo\n\nI need to email Dr. Lee by Friday.\nThe IRB was submitted.\n");
    const d = digest(items, P(), today);
    const irb = d.changes.filter((c) => c.field === "irb");
    expect(irb).toHaveLength(1);
    expect(irb[0].to).toBe("Approved");
    expect(irb[0].source).toBeTruthy();
    expect(d.tasks.filter((t) => t.kind === "email" && /lee/i.test(t.who))).toHaveLength(1);
    expect(d.facts.some((x) => x.type === "email" && x.value === "lee@example.org")).toBe(true);
    expect(d.facts.some((x) => x.type === "id" && /IRB 12345/.test(x.value))).toBe(true);
    expect(d.facts.some((x) => x.type === "date" && /Friday/i.test(x.value))).toBe(true);
    expect(d.sources).toHaveLength(2);
  });
  it("dedupes tasks and ignores non-text kinds", () => {
    const items = [...readPaste("", "need to email Dr. Lee by Friday"), ...readPaste("", "also need to email Dr. Lee by Friday")];
    items.push({ doc: { id: "x", name: "r.csv", kind: "registry", text: "IRB approved", added: "" } });
    const d = digest(items, P(), today);
    expect(d.tasks).toHaveLength(1);
    expect(d.sources).toHaveLength(2);
  });
});
