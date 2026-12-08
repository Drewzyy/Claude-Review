# ChartPilot

Local-only desktop app to help with clinical chart abstraction from Epic (via Citrix) into REDCap. Nothing leaves your computer.

Current version is an early build. See DEVELOPMENT_STATUS.md for what works today.

## Download for Mac

**Download link:** https://github.com/drewzyy/claude-review/releases/latest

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

1. Pick your study from the **Study** menu at the top (or **+ New study**).
2. Add forms: open the form in REDCap in Chrome, click the extension, click **Read this form**, then in ChartPilot go to **REDCap Configuration** and click **Paste from clipboard**. Loading the data dictionary CSV as well adds branching logic.
3. Open **Start Review**, type the study record ID (not the MRN), click **Open review**, and pick the form (instrument).
4. Work through the fields with Epic open. For each one, enter the value, source, time, and where you searched, or mark it Not found, Not documented, Unverified or Conflict. Fields that depend on other answers appear on their own, like REDCap.
5. In **Read Epic**, type where you are in Epic, then click **Read part of screen** and drag a box over the Epic window, or click **Watch screen** while you scroll (STOP or Esc to end). Fields with matches show "found". Click a field, check the suggestion and its source line, click **Use**.
6. Log blood products on the **Transfusion** tab to get reconciled counts for the time window.
7. On **Report**, click **Copy fill data**.
8. Open the REDCap form in Chrome, click the extension, click **Fill from ChartPilot**.
9. Check the form yourself and save in REDCap. ChartPilot never saves or submits.

Reviews save automatically, encrypted with a key kept on your Mac. Keep your Mac login password, screen lock and FileVault on, since anyone who can log into your Mac account can open the app. Pasted chart text is never saved.

## Auto-find in Epic

In **Training Center > Navigation routes**, add a route (for example Labs). For each tab or link you would click, type its text exactly as on screen, click **Find on screen and add**, then click it yourself in Epic. Tick **Approved to run**. In Review, pick the route and click **Auto-find in Epic**. An orange edge and a TAKEOVER / STOP panel appear. Cmd+Shift+. or moving the mouse also stops it. ChartPilot never types in Epic and never clicks Sign, Order, Accept, Close or similar.

Needs Accessibility on (System Settings > Privacy & Security > Accessibility). Run Citrix in a window on your main display, not full screen.

## After updating

macOS may forget Screen Recording and Accessibility after an update. In both lists, remove ChartPilot with the minus button, add it back, and restart ChartPilot.

## Updating

Click the circle arrow next to the version number. ChartPilot checks for a new version, asks you, installs it and restarts. Your reviews are kept. If automatic update is not available it offers to open the download page.

## Build it yourself

Needs Node 22 and Rust.
```
npm install
npm test
npm run tauri dev      # run in development
npm run tauri build    # build the .app and .dmg
```

A new Mac build is made automatically by GitHub Actions (`.github/workflows/release-mac.yml`) when the version changes, or manually from the Actions tab with "Run workflow". The Mac build runs only when `version` in `src-tauri/tauri.conf.json` changes (or when started by hand). Bump it in `package.json` and `src-tauri/Cargo.toml` too.

## Research Tracker (0.8.0)
- Research Tracker in the sidebar shows every project as a card with its stage and IRB, DUA and REDCap status, plus Must email and Waiting on lists.
- Open a project and type or dictate in the Update box. Read update shows what it understood (statuses, stage, people to email or waiting on). Untick anything wrong, then Apply. The text is always saved to the project history.
- The engine is keyword matching on your Mac. Nothing is sent anywhere.
- Import an old tracker in Settings: drop its backup .json (best) or saved .html page. Must email and Waiting lists are not in those files, so add them again.

## 0.9.0: simpler app
Four sections: **Projects**, **Chart Review**, **Training**, **Settings**.
- **Projects**: every project as a card. Open one to type an update, drop files and emails (eml, pdf, docx, txt, REDCap dictionary or page, registry xlsx/csv) or paste email text. New items wait at the top; click Read them, check the preview, Apply.
- **Chart Review**: per study tabs for Reviews, REDCap form, Registry and Autopilot. Autopilot sends accepted values to the Chrome extension, which fills the open REDCap page under an orange tint, fills questions that appear as answers change, and never clicks Save. Move the mouse or press a key to take over.
- **Settings**: setup steps, Chrome extension pairing code, Discord alerts, Outlook sign-in, import/export, activity.
Nothing uses AI or API credits.

## 0.9.1: Epic traversal
Routes in Training can now include a **search** step (point to a box, give the text; the app types it and presses Enter) and a **scroll** step. A route clicks tabs you taught, searches, and scrolls through pages of a chart, checking the patient banner before every step and stopping if it changes or you move the mouse. It refuses to type or click action words (Sign, Order, Accept, Close).
Screen reads are never saved: the screenshot is deleted right after text is read, and the text stays in memory. The overlay and takeover are always visible; ChartPilot does not hide from or work around any monitoring.
