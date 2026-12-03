# Security

- No network access at runtime. The webview CSP allows only `self` and the Tauri IPC channel. No telemetry, no cloud AI, no cloud OCR.
- Only planned network use: a user-started, signature-verified update check. Not built yet.
- Reviews, dictionaries and study rules are saved only as AES-256-GCM ciphertext. The key is random, created on first run, and stored non-extractable in the app's IndexedDB. There is no passphrase (user choice), so the Mac login, screen lock and FileVault are the access control. Pasted chart text is never saved.
- Update button is the only network use: it fetches latest.json and the signed update from GitHub releases when clicked, verifies the minisign signature, and sends no data.
- Planned: auto-deleted temp screenshots, PHI-free logs, inactivity lock, local audit trail.
- ChartPilot will not bypass Citrix, endpoint protection, or institutional policy. If the OS or Citrix blocks capture or input, it stops and says why.
