# Development Status

## Works now (v0.1.0)
- Tauri v2 + React + TypeScript desktop shell, dark UI, sidebar for all planned sections.
- In-app Setup checklist (macOS permissions, institutional check, dictionary export).
- REDCap data dictionary import: CSV parsing, all field types, choices, validation, required, identifier flags, warnings for duplicates and missing choices.
- Branching logic evaluator: `=`, `<>`, `!=`, `<`, `>`, `<=`, `>=`, `and`, `or`, `not`, parentheses, checkbox `[var(code)]`, event-prefixed variables. Unsupported syntax (functions like `datediff`) returns "unknown" instead of guessing.
- Live preview: set test values and see which conditional fields appear.
- Unit tests (vitest). Mac universal .dmg built by GitHub Actions.

## Not built yet
Every other section in the sidebar says "Not built yet". In milestone order:
- M1 remainder: encrypted SQLite storage, inactivity lock, audit log, resource monitor.
- M3 screen intelligence: screen capture, Apple Vision OCR, Accessibility API reading.
- M4 automation: input control, orange overlay, TAKEOVER and STOP with global hotkeys.
- M5 training (10 patients), M6 abstraction and transfusion engine, M7 registry and Obsidian, M8 hardening.
- Signed and notarized builds, signed in-app updater.
- Windows adapter, Chrome extension.

## Known limitations
- App is unsigned, so macOS Gatekeeper warns on first open (see README).
- Branching functions (`datediff`, `sum`, `if`, smart variables beyond event prefix) are not evaluated yet.
