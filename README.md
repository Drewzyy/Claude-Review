# ChartPilot

Local-only desktop app to help with clinical chart abstraction from Epic (via Citrix) into REDCap. Nothing leaves your computer.

Current version is an early build. See DEVELOPMENT_STATUS.md for what works today.

## Download for Mac

**Download link:** https://github.com/drewzyy/claude-review/releases/latest

You need to be signed in to GitHub if this repo is private.

1. Open the link above.
2. Under **Assets**, click the file ending in `.dmg` (for example `ChartPilot_0.1.0_universal.dmg`). Works on Apple Silicon (M1, M2, M3) and Intel.
3. Open the downloaded `.dmg` and drag **ChartPilot** into **Applications**.
4. Open ChartPilot from Applications.
5. If macOS says it "cannot be opened" or "can't verify the developer": open **System Settings > Privacy & Security**, scroll down, click **Open Anyway**, then confirm.
6. If macOS says the app "is damaged": open **Terminal** and run this, then open the app again:
   ```
   xattr -dr com.apple.quarantine /Applications/ChartPilot.app
   ```
   This happens because the app is not yet signed with an Apple Developer certificate. It is not actually damaged.
7. The app opens to a **Setup** checklist. Follow it.

## Install the Chrome extension (fills REDCap)

1. On the same download page, click `ChartPilot-Chrome-Extension.zip` and unzip it.
2. In Chrome, go to `chrome://extensions`.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and pick the unzipped folder.
5. Click the puzzle icon in the toolbar and pin ChartPilot.

## How to do a chart review

1. In ChartPilot, load your REDCap data dictionary (REDCap Configuration).
2. Open **Start Review**, type the study record ID (not the MRN), click **Open review**, and pick the form (instrument).
3. Work through the fields with Epic open. For each one, enter the value, source, time, and where you searched, or mark it Not found, Not documented, Unverified or Conflict. Fields that depend on other answers appear on their own, like REDCap.
4. Paste chart text into the Chart text box to find lines matching the study's search terms.
5. Log blood products on the **Transfusion** tab to get reconciled counts for the time window.
6. On **Report**, click **Copy fill data**.
7. Open the REDCap form in Chrome, click the ChartPilot extension, paste, click **Fill and verify**.
8. Check the form yourself and save in REDCap. ChartPilot never saves or submits.

Reviews save automatically, encrypted with the passphrase you create on first launch. If you forget it, the saved reviews cannot be recovered. The app locks after 15 minutes idle (change it in Settings). Pasted chart text is never saved.

## Build it yourself

Needs Node 22 and Rust.
```
npm install
npm test
npm run tauri dev      # run in development
npm run tauri build    # build the .app and .dmg
```

A new Mac build is made automatically by GitHub Actions (`.github/workflows/release-mac.yml`) when the version changes, or manually from the Actions tab with "Run workflow". The Mac build runs only when `version` in `src-tauri/tauri.conf.json` changes (or when started by hand). Bump it in `package.json` and `src-tauri/Cargo.toml` too.
