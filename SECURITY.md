# Security

- No network access at runtime. The webview CSP allows only `self` and the Tauri IPC channel. No telemetry, no cloud AI, no cloud OCR.
- Only planned network use: a user-started, signature-verified update check. Not built yet.
- Reviews (values, sources, times, excerpts), the dictionary and study rules are saved only as AES-256-GCM ciphertext, keyed from your passphrase with PBKDF2-SHA256 at 600k iterations. The key exists only in memory while unlocked. Inactivity lock drops the key and decrypted data. Pasted chart text is never saved.
- Planned: auto-deleted temp screenshots, PHI-free logs, inactivity lock, local audit trail.
- ChartPilot will not bypass Citrix, endpoint protection, or institutional policy. If the OS or Citrix blocks capture or input, it stops and says why.
