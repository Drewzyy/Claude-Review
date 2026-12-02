# Development Status

## Works now (v0.2.0)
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
- Unit tests (vitest), 28 passing. Mac universal .dmg built by GitHub Actions.

## Not built yet
Every other section in the sidebar says "Not built yet". In milestone order:
- M1 remainder: encrypted SQLite storage, inactivity lock, audit log, resource monitor.
- M3 screen intelligence: screen capture, Apple Vision OCR, Accessibility API reading.
- M4 automation: input control, orange overlay, TAKEOVER and STOP with global hotkeys.
- M5 training (10 patients), M6 wiring engines to real screen text (engines exist, no chart input yet), M7 registry and Obsidian, M8 hardening.
- Signed and notarized builds, signed in-app updater.
- Windows adapter, Chrome extension.

## Known limitations
- App is unsigned, so macOS Gatekeeper warns on first open (see README).
- Branching functions (`datediff`, `sum`, `if`, smart variables beyond event prefix) are not evaluated yet.

- Engines have no UI yet. They run in tests only.
- Mac builds run only when the version in `src-tauri/tauri.conf.json` changes. Tests run on every push.
