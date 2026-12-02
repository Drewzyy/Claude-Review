# Architecture

- `src/core/` pure TypeScript logic, no UI, fully unit tested. `csv.ts`, `redcap.ts` (dictionary model), `branching.ts` (logic evaluator).
- `src/App.tsx` React UI.
- `src-tauri/` Rust shell. Will host OS adapters (macOS: ScreenCaptureKit, Vision OCR, AXUIElement, CGEvent; Windows: UI Automation, Windows.Media.Ocr, SendInput) behind one trait so the abstraction engine is shared.
- Screen reading priority: accessibility tree, then OCR, then visual match, then coordinates as a last resort. Citrix windows expose no accessibility tree, so OCR is the main path there.
- Clinical and study rules live in data (imported dictionaries and protocol rules), never in code.

Decision: core logic in TypeScript first because it can be tested anywhere and reused by the Chrome extension. Performance-heavy parts (capture, OCR, input) go in Rust.
