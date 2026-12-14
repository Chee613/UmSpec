# Chrome Web Store release: 2.2.0

Upload `umspec-release.zip`, built with `python scripts/build_release_zip.py`. The build removes the development `key` field from `manifest.json`; the store keeps the published extension ID.

## What's new (for the "What's new" box)

- **Dates from announcements**: tests, reschedules and class changes that a lecturer announces go to Google Calendar by themselves. AI announcement reading (on by default, can be turned off) reads posts the built-in rules cannot; every AI answer is checked against the post first. Anything unclear waits in Review.
- **More official dates in Calendar**: quiz opening times, Turnitin and other activity deadlines, and lecturers' group events.
- **Calendar no longer waits for Drive**: dates sync alongside a long file sync instead of after it.
- **Faster course list**: file counts appear at once on later visits and are refreshed in the background; a first visit checks courses several at a time.
- **Side panel hub**: the toolbar icon opens the planner beside Spectrum, with one-click setup, flip cards, collapsible course lists and a language menu.
- **Logo button**: click it to sync; right-click to choose courses.
- Fixes: dates that were sometimes missed between syncs, and Review now shows each post's real title, soonest first.

## Permission justifications (Privacy practices tab)

| Permission | Justification |
| --- | --- |
| `storage` | Saves preferences, sync progress and planner data on the device. |
| `identity` | Connects the student's own Google account for Drive and Calendar (no passwords are handled). |
| `activeTab`, `scripting` | Opens the exporter panel on the Spectrum tab the student is using. |
| `alarms` | Schedules planner reminders and the toolbar badge, and resumes a background Drive update. |
| `sidePanel` | Shows the planner beside the Spectrum page. |
| `offscreen` | Reads the student's selected Spectrum courses in the background so a Drive update can continue after the tab is closed. |
| `notifications` (optional) | Deadline and class reminders, only after the student turns reminders on. |
| Host `https://spectrum.um.edu.my/*` | Reads the student's own courses, files, calendar and announcements through their signed-in session. |

**Single purpose:** Help Universiti Malaya students organise their own SPeCTRUM course materials and dates (ZIP, Google Drive, Google Calendar and a planner).

**Remote code:** No. All extension code is bundled.

**Data use disclosures:** course content and dates are sent only to the student's own Google Drive/Calendar after they connect. AI announcement reading (on by default, can be turned off in Settings → Calendar) sends course announcement posts and the course's known dates to the UM Spec proxy and Google Gemini. Optional AI features (proforma analysis, Read groups with AI) send course documents or course structure there after an in-product disclosure. No analytics, no advertising, no sale of data. Privacy policy URL: `https://chee613.github.io/UmSpec/privacy.html` (built from `PRIVACY.md`). Homepage URL: `https://chee613.github.io/UmSpec/`. These are the same pages Google's OAuth verification checks.

## Before you submit

1. **Google OAuth consent screen**: Calendar scopes (`calendar.app.created`, `calendar.calendarlist.readonly`) are sensitive. While the app is in *Testing*, only listed test users can connect Drive or Calendar. Publish the consent screen and complete Google's verification for general use. ZIP export and the planner work without it.
2. **OAuth client**: the Chrome extension client ID in `manifest.json` must name the published store ID.
3. **AI proxy**: the `umspec-ai` Cloudflare Worker (with `/api/v1/course/layout`) must be deployed and have its Gemini keys set.
4. Run `node --test tests/*.test.cjs` (all must pass), build the zip, and load the unpacked build once to confirm it starts.
5. Update the store screenshots: planner overview with the sync status panel, Spectrum course page with the OCC bar, and a Drive course folder.
