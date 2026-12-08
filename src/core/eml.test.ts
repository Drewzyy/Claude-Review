import { describe, it, expect } from "vitest";
import { parseEml, splitPasted, looksLikeEmail } from "./eml";

const QP = [
  "From: Alex Sample <alex@example.org>", "To: Dr. Lee <lee@example.org>",
  "Subject: =?UTF-8?Q?RE=3A_Chart_review_=E2=80=93_pilot?=", "Date: Mon, 7 Dec 2026 10:00:00 -0500",
  "Content-Type: multipart/mixed; boundary=\"OUTER\"", "", "--OUTER",
  "Content-Type: multipart/alternative; boundary=\"INNER\"", "", "--INNER",
  "Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: quoted-printable", "",
  "IRB approved today. Caf=C3=A9 meeting at 3=", "pm.", "--INNER",
  "Content-Type: text/html; charset=utf-8", "", "<p>HTML version</p>", "--INNER--",
  "--OUTER", "Content-Type: application/pdf", "Content-Disposition: attachment; filename=a.pdf", "Content-Transfer-Encoding: base64", "", "JVBERi0=", "--OUTER--", "",
].join("\r\n");

describe("parseEml", () => {
  it("handles nested multipart, quoted-printable, encoded subject", () => {
    const e = parseEml(QP);
    expect(e.subject).toBe("RE: Chart review – pilot");
    expect(e.from).toContain("alex@example.org");
    expect(e.text).toBe("IRB approved today. Café meeting at 3pm.");
  });
  it("decodes base64 bodies and folded headers", () => {
    const body = btoa("DUA fully executed.\nThanks");
    const e = parseEml(`Subject: Long\r\n  folded subject\r\nFrom: a@example.org\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${body}\r\n`);
    expect(e.subject).toBe("Long folded subject");
    expect(e.text).toBe("DUA fully executed.\nThanks");
  });
  it("latin1 quoted-printable and html fallback", () => {
    const e = parseEml("Subject: x\nContent-Type: text/html; charset=iso-8859-1\nContent-Transfer-Encoding: quoted-printable\n\n<div>Caf=E9<br>next&nbsp;line</div><style>p{}</style>");
    expect(e.text).toBe("Café\nnext line");
  });
});

const THREAD = `From: Dr. Lee <lee@example.org>
Sent: Tuesday, December 8, 2026 9:15 AM
To: Alex Sample
Subject: RE: Pilot study

The IRB approved the protocol.

From: Alex Sample <alex@example.org>
Sent: Monday, December 7, 2026 4:00 PM
To: Dr. Lee
Subject: Pilot study

Please send the DUA draft.
`;
describe("pasted threads", () => {
  it("splits Outlook-style messages", () => {
    expect(looksLikeEmail(THREAD)).toBe(true);
    const m = splitPasted(THREAD);
    expect(m).toHaveLength(2);
    expect(m[0].subject).toBe("RE: Pilot study");
    expect(m[0].text).toBe("The IRB approved the protocol.");
    expect(m[1].from).toContain("alex@example.org");
    expect(m[1].text).toBe("Please send the DUA draft.");
  });
  it("plain notes are not emails", () => { expect(looksLikeEmail("IRB approved. From: nowhere")).toBe(false); });
});
