# ⚡ UmSpec - SPeCTRUM Course Materials Exporter

> A browser extension for Universiti Malaya students to export selected SPeCTRUM course materials, keep them updated in Google Drive, and review dates for Google Calendar.

---

## ✨ Features

* **⚡ Zero-Touch 1-Click Export**: No checkboxes, no manual toggling, and no technical knowledge required. Click the button and the engine handles everything.
* **🎓 Automatic Academic Profile Detection**: Analyzes enrolled course codes to identify your Faculty, Bachelor Major (e.g., *Computer Science - Software Engineering*), and Academic Year/Semester.
* **🗂️ Adaptive Taxonomy Folders (Not Limited to Static Categories)**:
  Each course gets a folder per material type, created only when the course has that type. Words are matched whole ("example" is not "exam"), and the activity's title decides before its section:
  * `Course Info` — Proforma, course outline, syllabus, teaching plan
  * `Lecture Slides` — Lecture slides and notes (also the default)
  * `Tutorials` — Tutorials, exercises, worksheets
  * `Labs` — Lab sheets and practicals
  * `Assignments & Projects` — Briefs, rubrics, proposals, reports
  * `Past Year & Tests` — Past papers, mid-terms, tests, quizzes
  * `Source Code` — Code files (`.py`, `.java`, `.sql`, …)
  * `Recordings & Media` — Video and audio files

  In Google Drive, files are named after their Spectrum title with their place in the course in front: `W04` for Week 4 (or Minggu 4), `T03` Topic, `C02` Chapter, `B02` Bab, `L05` Lecture or Kuliah, `U`/`M`/`S` for unit, module and session (for example `W04 Normalization - Compact Notes.pptx`). Course folders keep three- and four-letter UM codes (`WIA2001`, `KXEX1110`), and each course folder has a **Links** Google Doc with its videos, online classes and websites, grouped by section. Submission, attendance and quiz pages are left out. Files from earlier versions are renamed and moved in place on the next sync; files you renamed or moved yourself are left alone.
* **📋 Auto-Generated Academic Audit Report**:
  Generates `SEMESTER_AUDIT_REPORT.md` at the root of the ZIP detailing:
  * Student Name, Faculty & Detected Programme
  * Enrolled course material health check (Active vs Empty/Missing content)
  * Discovered material taxonomy summary
* **Optional connections**: ZIP packaging and announcement extraction run locally. Google sync and proforma AI have separate connection/disclosure controls; see [Privacy](PRIVACY.md).

---

## 🚀 How to Install (Chrome, Edge, Brave)

1. **Clone or Download this repository**:
   ```bash
   git clone https://github.com/Chee613/UmSpec.git
   ```
   *(Or click **Code** $\rightarrow$ **Download ZIP** on GitHub and unzip it).*

2. **Open Extensions in your browser**:
   * **Chrome / Brave**: Go to `chrome://extensions`
   * **Microsoft Edge**: Go to `edge://extensions`

3. **Enable Developer Mode**:
   * Toggle **Developer mode** in the top-right corner.

4. **Load the Extension**:
   * Click **"Load unpacked"** (top-left).
   * Select the `UmSpec` folder containing `manifest.json`.

5. **Done!** The extension is installed and ready.

After updating the extension files, click **Reload** on UmSpec in the browser’s Extensions page, then refresh your SPeCTRUM tab. Existing tabs keep the previous injected UI until refreshed.

If `Extension context invalidated` appears during a reload, close **all** Spectrum tabs, reload UM Spec, clear its old error entries, and open Spectrum again. This retires older injected scripts in every tab. Version **2.2.0** is the current release; its popup and options page show the same version.

---

## 📖 How to Use

1. Sign in to **[SPeCTRUM UM](https://spectrum.um.edu.my)**.
2. **First time:** click the round UM Spec logo in the bottom-right corner. The UM Spec side panel opens at **Set up and sync**. One click there picks this semester's courses and a Drive folder (for example `2026-2027 Semester 1`), signs in to Google for Drive and Calendar on one screen, and runs the first sync. Change courses or the folder later from **Open courses** or Settings.
3. **After that:** click the logo to sync again. It refreshes the planner (announcements, deadlines, materials) and runs your saved Drive and Calendar sync. Right-click the logo, or choose **Open courses** in the side panel's **Sync** tab, to change which courses are synced.
4. **ZIP instead of Drive:** in the same course dialog, choose **Save to → ZIP file**, tick your courses and click **Download ZIP**. Your browser saves `SPeCTRUM_Smart_Export_<Date>.zip` with the course materials and a `SEMESTER_AUDIT_REPORT.md`.
5. **Dates:** open **Dates** in the course dialog. Official Spectrum deadlines and every announcement date with a known day go to your **UM Spec** Google Calendar. Announcements without one definite day ("next Friday", two possible dates) or that may be cancellations wait in **Review** for you to date or ignore. Once your class group (OCC) is known, posts that name only other OCCs are skipped.
6. **Keep it fresh:** UM Spec checks for new files and dates whenever you open SPeCTRUM in this browser, and Drive updates carry on in the background after you leave the page.

---

## 🛡️ Privacy & Security Guarantee

* **Optional Google/AI services**: Drive and Calendar send selected content directly to Google after connection; optional proforma AI uses its configured proxy after disclosure.
* **No copied Spectrum cookies**: Uses the signed-in browser session. Google tokens stay in Chrome identity/worker memory.
* **Open Source**: Full transparency for the UM student community.

---


## Planner

Click the UM Spec toolbar icon to open it as a side panel beside Spectrum. It is the one place for everything: the planner views plus a **Sync** tab with the ZIP/Drive, Google account and Calendar controls. The pop-out button opens it in its own window; **Alt+Shift+P** or the OCC bar on a course page opens it as a full page. It refreshes from Spectrum while a Spectrum tab is open, at most every 30 minutes, or when you choose **Refresh**.

| View | What it shows |
| --- | --- |
| Calendar | Month grid with assignment, quiz, attendance, notice and event tags (dots or counts) and the selected day's agenda |
| List | Timeline by date with a Today marker, newest/oldest order and a per-course sidebar |
| Timetable | Weekly class grid built from attendance sessions, a live "now" line, and CSV, calendar (.ics), PNG and print/PDF export |
| Materials | Every course's files by section with type filters, search, in-page PDF/image/video preview, "In Drive" badges and ZIP course packs |
| Sync | Drive and Calendar status, ZIP or Drive saving, Google connection, Calendar and file preferences, and **All settings ↗** for the full options page |
| Settings | OCC per course (detected automatically from your groups or attended classes), reminders, English/Bahasa Melayu/中文 and light/dark theme |

Deadlines show **Overdue**, **To do** or **Submitted** from Spectrum's own outstanding-action list. Attendance shows **Check-in open**, **Present** or **Absent**; the check-in button opens Spectrum so you mark it yourself. UM Spec never submits attendance automatically.

The OCC bar on course pages hides activities labelled for other OCCs (use **Show items from every OCC** to dim them instead). OCC is detected from your groups, attendance and locked items; before a manual sync UM Spec asks you to confirm any it could not detect (Settings → Files → **Set my OCC**). Optional **Read groups with AI** handles unusual labels such as "G1" or a lecturer's section; it sends only the course structure, never your details. Reminders are optional browser notifications before deadlines and classes, and the toolbar badge counts deadlines due within 48 hours or overdue.

The parsers follow standard Moodle attendance, calendar and forum layouts and are covered by synthetic tests; check them against a signed-in Spectrum account after any Spectrum upgrade.

## Drive, Calendar and course updates

| Feature | Behaviour |
| --- | --- |
| ZIP | Existing one-click offline snapshot; no Google account required |
| Google Drive | Organised semester/course folders, changed-file updates, pause/resume and conflicts instead of overwriting student edits |
| Google Calendar | Dedicated calendar for official dates and announcement dates, stable event IDs and configurable reminders |
| Announcements | Local English/Malay date extraction, source evidence and meeting links; dated announcements are added automatically and the rest wait in a review queue (soonest first) |
| Daily use | Remembered courses, a seven-day upcoming panel and recent changes |

The **Sync** tab has Home and Settings sections. The course dialog separates Courses, Dates and Settings, with paged lists that fit the window. Download videos, automatic Drive updates, official date sync, announcement checks and proforma AI analysis default on for new preferences; saved choices are preserved. Turn off **Settings → Files → Download videos** to save video links; hosted recordings and Drive files over 50 MiB remain linked. Google features require connection, and proforma AI requires its first-use disclosure.

ZIP exports show the interactive Chrome Dino Runner with jump controls, cancellation/retry, and a completion screen. After exporting, use **Back to courses** to return to selection. The popup waits for Spectrum account verification before enabling settings; **Open courses** remains available during loading.

**Google setup is required before connection.** See [developer setup](docs/GOOGLE_SETUP.md), or use the bundled Google setup guide from the extension popup. No client secret is packaged.

1. Reload the extension and refresh Spectrum after updating.
2. Open Courses, select courses, then set the semester folder under Settings → Files.
3. Choose ZIP, or connect Drive from the **Sync** tab and run a manual sync. **Set up and sync** in the Sync tab does steps 2, 3 and the Calendar connection in one click.
4. After a successful Drive pass, automatic updates check on Spectrum visits unless you turn them off.
5. Connect Calendar separately from Drive, then open Dates → Analyse dates. Official dates sync when enabled. Every announcement date with a known day is added to Calendar automatically, once per sitting even if several posts repeat it, and an edited post moves its own entry. A date without a start and an end time becomes an all-day entry. Announcements without one definite day, possible cancellations and AI readings that do not match the post wait in Dates → Review. Once your OCC is known, announcement forums and posts that name only other OCCs are skipped.

Events appear in the separate **UM Spec** calendar under the connected Google account. If that calendar is hidden, UM Spec tells you how to turn it on. Each deadline shows Spectrum's submission status, and deadlines for another OCC are marked "not your OCC". Dates reports the saved count, pending reviews and sync errors; Settings → Calendar reports Calendar's own connection status.

Checks start when Spectrum is open and signed in, with a 15-minute cooldown per feature. A started Drive update continues in the background after you leave the page; nothing runs while Chrome is closed. Drive initially buffers one file up to 50 MiB; larger files and videos configured as links get an explicit linked-only result.

Google integration is Chrome-first and still needs an authenticated live pilot after OAuth setup. Keep ZIP available on other supported Chromium browsers until their Google sign-in paths are verified.

## Telegram bot (optional)

Chat with your courses from your phone. Ask *"What's due this week?"* or *"Send me the week 4 slides for WIA2001"*, and the bot answers from what UM Spec synced to Drive and Calendar. It runs free on Google Apps Script with a Gemini API key. It never sees your SPeCTRUM password, and its Google access is read-only.

It needs Drive and Calendar connected here first. **[Set up the UM Spec Bot →](https://github.com/Chee613/gdg-workshop/tree/main/agentic-ai/umspec-bot)**

## Development checks

Run **node --test tests/*.test.cjs** for the dependency-free regression suite. Build the extension with **python scripts/build_release_zip.py**; this includes the background/shared/setup files and excludes backend secrets and test fixtures.

The suite includes actual bundled-JSZip export checks and simulated Google API recovery checks. It does not prove live OAuth or Spectrum deployment compatibility. See [implementation status](docs/IMPLEMENTATION_STATUS.md) for remaining release gates.

## Credits

Planner header photo: [Dewan Tunku Canselor at night](https://commons.wikimedia.org/wiki/File:Dewan_Tunku_Canselor_at_night.jpg) by PeaceSeekers, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), via Wikimedia Commons. Resized and compressed for the extension.

## 📄 License

Distributed under the [MIT License](LICENSE). Built for the Universiti Malaya student community.

UI icons use [Solar Bold Duotone](https://www.svgrepo.com/collection/solar-bold-duotone-icons/) by [480 Design](https://github.com/480-Design/Solar-Icon-Set), listed under the [CC Attribution license on SVG Repo](https://www.svgrepo.com/author/Solar%20Icons/). The bundled SVGs are adapted with theme colours and decorative accessibility attributes. Icons: Book, Square Academic Cap, Download, Restart, Danger Circle, Check Circle, Close Circle, Bolt, and Folder With Files.
