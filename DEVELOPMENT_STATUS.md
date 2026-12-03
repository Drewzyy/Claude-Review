# Development Status

## Works now (v0.7.0)
- Auto-find in Epic: taught navigation routes (Training Center). Clicks only approved routes, label must appear exactly once near where it was taught, blocked words (sign, order, accept, close, delete, submit...) never clicked, never types, patient banner checked after every screen read, expected text verified after each click with one retry, then reads extra pages by scrolling. Suggestions still need your Use.
- Orange click-through screen vignette and an always-on-top TAKEOVER / STOP panel while running. Cmd+Shift+. stops from anywhere. Moving the mouse also stops it. STOP is checked in Rust before every mouse event; only running again resumes.
- Screen reading ignores ChartPilot's own windows (fixes watch mode reading its own text in v0.6).
- 10 practice patient progress and per-field summary (learned, needs more examples, entered by hand every time, not seen).
- Excel registries: read .xlsx/.xls, save updates as a new dated copy (original untouched), verified.
- Synthetic example rules removed, including from saved studies. New studies start with no rules.
- Screen reading: Read part of screen (drag a box) and Watch screen (re-reads every 3 s only when the screen changed; STOP button and Esc; orange edge while watching). Uses macOS screencapture plus an Apple Vision text reader (ocr/main.swift) bundled with the app. Screenshots are deleted right after reading. Not yet tested on a real Citrix session.
- Evidence finder: suggestions per field from screen text (numbers, dates, options, yes/no with negation check), earliest first, with the source line. Uses study terms, else words from the field label, plus learned terms. Fields show "N found". Use fills value, source, time and excerpt; negated mentions go in as Unverified.
- Training Center: each Use with a location records where the field was found. Approve, remove, undo. Learned needs approval plus 3 successes.
- Patient Registry: choose CSV/TSV, pick ID column (MRN/DOB needs explicit approval), map columns to fields, preview, back up then save, re-read to verify.
- Obsidian: choose vault folder, export study rules, learned locations and rule history. No patient data.
- Activity History: local log of actions, no patient data.
- Studies: Study menu at the top, several studies each with their own forms, rules and reviews.
- Add a form without a dictionary: extension Read this form, or copy the page yourself, then Paste from clipboard. Format is detected automatically (extension capture, page HTML, or dictionary CSV text). Pasted forms have no branching logic; the dictionary CSV adds it.
- Update button (circle next to version): checks signed release, asks, installs, restarts. Falls back to opening the download page. Needs the TAURI_SIGNING_PRIVATE_KEY repo secret for signed update files.
- Encrypted saving with a device key (AES-256-GCM, non-extractable key in IndexedDB), no passphrase at the user's request. Protection relies on the Mac login and FileVault. Multiple reviews per study by record ID. Chart text is never saved.
- Extension: Read this form, Fill from ChartPilot (reads clipboard, no pasting).
- Review workspace: per-form fields with live branching, value checks, evidence (source, time, searched locations, excerpt), five states, search strategy panel, chart-text term search, transfusion log with reconciled counts, report with counts, CSV export (excerpts off by default), REDCap fill data.
- Chrome extension: fills text, dropdown, radio, yes/no and checkbox fields, re-reads each to verify, handles fields revealed by branching, refuses to overwrite existing values unless allowed, never saves. Tested against a mock REDCap form in Chromium, not yet a live REDCap instance.

- Tauri v2 + React + TypeScript desktop shell, dark UI, sidebar for all planned sections.
- In-app Setup checklist (macOS permissions, institutional check, dictionary export).
- REDCap data dictionary import: CSV parsing, all field types, choices, validation, required, identifier flags, warnings for duplicates and missing choices.
- Branching logic evaluator: `=`, `<>`, `!=`, `<`, `>`, `<=`, `>=`, `and`, `or`, `not`, parentheses, checkbox `[var(code)]`, event-prefixed variables. Unsupported syntax (functions like `datediff`) returns "unknown" instead of guessing.
- Live preview: set test values and see which conditional fields appear.
- Study config as data (`studies/example.json`, synthetic). COBTT rules must come from its protocol file, which has not been imported yet.
- Missing-data states: NOT_FOUND, NOT_DOCUMENTED (only when the study's absence rule applies and every required location was searched), UNVERIFIED, CONFLICT.
- Field value validation (verification layer 5): choice codes, checkbox subsets, integer, number, fixed decimals (refuses to round), min/max, dates and datetimes in the field's display format. `today`/`now` bounds are flagged, not checked.
- Timestamp parsing for Epic formats without timezone drift; rejects 2-digit years unless a pivot is configured; never invents a time; explicit window boundaries.
- Transfusion reconciliation: seven statuses, orders and issues never counted, dedupe by unit number across sources, un-numbered entries flagged as possible duplicates (never merged), no mL conversion unless the protocol gives one, numeric total left blank whenever anything is uncertain.
- Registry engine (CSV, TSV): match by study ID (MRN/DOB refused unless approved), duplicate-row detection, change preview (fill, same, mismatch), approved columns only, no overwrite without permission, save verification that nothing else moved.
- Cross-field checks (verification layer 7): hidden fields with values, empty required fields, sums, date order.
- Learning rules: versioned, rollback, approval required, success/fail/correction stats, "learned" needs approval plus repeated success, rejects rule text that looks like an identifier.
- Unit tests (vitest), 36 passing. Mac universal .dmg built by GitHub Actions.

## Not built yet
Every other section in the sidebar says "Not built yet". In milestone order:
- M1 remainder: audit log, resource monitor. (Storage is encrypted webview storage, not SQLite yet.)
- M3 screen intelligence: screen capture, Apple Vision OCR, Accessibility API reading.
- M4 automation: input control, orange overlay, TAKEOVER and STOP with global hotkeys.
- M5 training (10 patients), M6 wiring engines to real screen text (engines exist, no chart input yet), M7 XLSX support, registry file backup and write, Obsidian export, M8 hardening.
- Signed and notarized builds, signed in-app updater.
- Windows adapter, Chrome extension.

## Known limitations
- App is unsigned, so macOS Gatekeeper warns on first open (see README).
- Branching functions (`datediff`, `sum`, `if`, smart variables beyond event prefix) are not evaluated yet.

- No app-level lock: anyone logged into the Mac account can open saved reviews.
- Auto-find clicking, overlay, hotkey and takeover are untested on a real Mac and Citrix session.
- Windows build not made yet (Mac only).
- Storage is encrypted webview storage, not SQLite.
- Mac builds run only when the version in `src-tauri/tauri.conf.json` changes. Tests run on every push.
