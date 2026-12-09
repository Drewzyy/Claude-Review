# Security

- No AI service of any kind. All reading, matching and filling is plain code on the Mac. No telemetry, no cloud OCR.
- The webview CSP allows only `self` and the Tauri IPC channel. Outbound requests go through the Rust HTTP plugin, which is limited to: Discord webhooks, login.microsoftonline.com and graph.microsoft.com. Nothing else can be reached.
- Discord (optional, off until you paste a webhook): sends project name/short ID, stage, status changes, collaborator names (who to email) and due dates. Never patient data, email text or notes.
- Outlook (optional, needs a Microsoft app client ID): reads your mail with Mail.Read through Microsoft's own sign-in. The token is stored in the encrypted vault. Mail is matched to projects on the Mac.
- Chrome extension link: a local server on 127.0.0.1 only, a new random pairing code every launch, Chrome-extension origins only. Fill results carry variable names, never values. Autopilot never clicks Save or Submit.
- Reviews, dictionaries and study rules are saved only as AES-256-GCM ciphertext. The key is random, created on first run, and stored non-extractable in the app's IndexedDB. There is no passphrase (user choice), so the Mac login, screen lock and FileVault are the access control. Pasted chart text is never saved.
- Update button is the only network use: it fetches latest.json and the signed update from GitHub releases when clicked, verifies the minisign signature, and sends no data.
- Planned: auto-deleted temp screenshots, PHI-free logs, inactivity lock, local audit trail.
- ChartPilot will not bypass Citrix, endpoint protection, or institutional policy. If the OS or Citrix blocks capture or input, it stops and says why.
