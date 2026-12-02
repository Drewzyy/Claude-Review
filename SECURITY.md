# Security

- No network access at runtime. The webview CSP allows only `self` and the Tauri IPC channel. No telemetry, no cloud AI, no cloud OCR.
- Only planned network use: a user-started, signature-verified update check. Not built yet.
- Current build stores only a "setup done" flag locally. The loaded data dictionary lives in memory and is not saved. No patient data is stored.
- Planned: encrypted SQLite (key in macOS Keychain), auto-deleted temp screenshots, PHI-free logs, inactivity lock, local audit trail.
- ChartPilot will not bypass Citrix, endpoint protection, or institutional policy. If the OS or Citrix blocks capture or input, it stops and says why.
