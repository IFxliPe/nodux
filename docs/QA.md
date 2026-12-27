# Quality assurance

What is tested, how to run it, and what is still checked by hand.

## Test layers

| Layer | Tool | Where | What it covers |
|---|---|---|---|
| Backend unit and API | pytest, pytest-cov | `backend/tests` | CSV validation, metrics (Decimal, rounding), insights, export and explorer export (formula injection, en/es/fr headers, `invalid_locale`), Ask (query rules and executor, en/es/fr parser phrases, fuzzy and unknown-value cases, `/query` API against an independent pandas computation), messy rows and derived columns (title rows, totals rows, empty columns, brackets and code/label pairs with near-misses that must stay, the committed messy sample through the API, cached equals uncached), table cache (token answers equal file answers on every generic endpoint for CSV and XLSX, cache off gives the same body, 410 on unknown or expired tokens, `file_and_token`, sheet switch by token, forget always 204, LRU and byte cap, thread safety), settings, security middleware (headers, rate limit, body size), error format. CI fails under 90% line coverage. |
| Frontend unit | Vitest | `frontend/src/**/*.test.ts` | Pure modules: palette search, added blocks and Ask pins, simulator (parity with Python), PNG file names, motion math, NODUX mask geometry, scroll frames, theme, i18n, API client, number formatting, explorer helpers (insight sentences, cross-filter state, chart geometry), Ask client, builder state and example questions. Dashboard: pack cube, decimals, findings and drivers with parity against Python fixtures, state reducer and undo history, storage of a stale or foreign entry, brush keys, drop index, "Why?" sentences, remote drill query. |
| End-to-end | Playwright (Chromium) | `frontend/e2e` | Real production build plus real backend. Landing: every act renders, last call to action reachable, theme toggle persists, language menu, reduced motion gives static sections. Upload: sample file profiled, "Open sales dashboard", dashboard built, revenue matches a value computed by the test itself from the CSV, export returns the same figure with the expected file name, unsupported file rejected. Explorer: survey CSV and XLSX profiled (600 rows, 11 columns), type override applied, no sales option for the survey or for XLSX, sales sample offers both; Dashboard, Columns, Relationships and Trends pages; cross-filter by a category bar gives the row count the test counts itself from the CSV; filter chip and "Clear filters". Ask: an English count matches the count the test makes from the CSV; Spanish and French questions answered; a partial question opens the builder pre-filled (Group by, Column), no number shown until "Run"; when two questions are sent quickly, the latest wins. Explorer export: the Spanish filtered view downloads `<stem>-explore.csv` with Spanish headers and the filtered row count. Languages (`i18n.spec.ts`): upload, explorer pages, Ask and export in es and fr, decimal comma figures, and a scan of every page for leftover English UI text. Dashboard (`dashboard.spec.ts`): the survey opens on the Dashboard (5 KPIs, 6 blocks, 600 rows), clicking Germany filters to the row count the test counts from the CSV while the country block keeps its 6 bars, the retail time brush by keyboard (Shift+arrows, Escape), a product × month with no rows gives the empty headline and "—" KPIs, hide + Ctrl+Z + Ctrl+Y + reload keeps the layout, restore, "Why?" lists 2 drivers, drill by region with breadcrumbs, a weak file (no dimension) opens on the overview with no "Why?" or brush; es and fr dashboards have no English finding sentences. Power tools (`power.spec.ts`): Ctrl+K filters by a value (row count checked against the CSV), adds and removes a block, Escape returns focus; a note on a bar survives a reload and can be deleted; zoom is a modal closed by Escape; "Download PNG" names the file `<stem>-<title>.png`; the print sheet hides the site chrome and the Ask dock; the simulator shows "(now X)" equal to the mean the test computes from the CSV, moves with the slider and draws one ghost bar; the Ask dock pins a count as a block that follows filters and a median as a fixed pin; presentation moves with the keys; Spanish palette and presentation. Messy Excel (`messy.spec.ts`, M15b): the "Try Messy Excel" sample opens on the Dashboard with the "Fixes made while reading this file" line, whose button opens the columns view with the title-rows, total-row and empty-column notices; the headline does not pair Âge with Tranche d'âge, the Columns page notes "Looks like brackets of Âge" and "Codes for Pays", axe passes on the profile and the Columns page; in Spanish the notices are translated. Table cache (`table-cache.spec.ts`): after the upload, every explore/dashboard/query call sends `table_token` and no file; a 410 on the dashboard is recovered silently by resending the sample id (an own file is resent as the file); a slow upload shows the free-server hint. First visit (`upload.spec.ts`, M15c): three sample cards above "Or use your own file" in both themes (axe, no horizontal scroll); "Try Customer survey" sends `sample` and no file and opens the Dashboard within 5 s. Front door (`front-door.spec.ts`, M16): `/upload?sample=survey` opens the Dashboard and drops the parameter (a reload shows the plain page), an unknown id shows the plain page with no error, the landing "Try a sample" reaches the survey Dashboard, and the landing in en/es/fr has no stale claim (AI, sales CSV, 4 languages, sign-in) and shows the engine's answer from `landing-facts.json` formatted for the locale (axe). No console errors. Landing facts: `backend/tests/test_landing_facts.py` fails when `landing-facts.json` drifts from the engine (run `backend/scripts/make_landing_facts.py`). Join (`join.spec.ts`, M17): survey sample + the countries list, the first suggestion reads 559 of 600, the banner shows 559 matched and Canada (41), the joined profile has 15 columns, the hint on the Dashboard opens the Dimensions dialog, `region` becomes a dimension and its Europe bar filters to the row count the test computes from both CSVs, Ask answers "mean satisfaction by region", Undo join gives back 11 columns; uploaded files get no countries button, and a lookup with `Spain` and ` spain` is refused with the `lookup_key_not_unique` text and "Repeated: Spain"; the Spanish banner reads "559 de 600 filas coinciden (93,2 %)"; axe on the join section and the banner in both themes. Dimensions (`dimensions.spec.ts`, M18): `channel` replaces `subscribed` in the dialog, its blocks appear, a channel filter gives the row count the test computes from the CSV, a reload keeps both, "Back to automatic" restores the layout; Ctrl+K "use channel"; focus stays in the dialog and Escape gives it back; a remembered column that is gone falls back to automatic with a note shown once; Spanish dialog; axe in both themes. Sharing (`share.spec.ts`, M19): each link is made during the test and opened in a second browser context. A survey view with a filter, a chosen dimension and a note arrives whole, with the row count the test takes from the CSV, survives a reload, and its token is in no request (axe in both themes); an own `.xlsx` with a changed column type asks for the file and refuses another one with no request to the API; a view of the second sheet of `two-sheets.xlsx` opens on that sheet; the recipient's saved dashboard is byte-identical until "Keep"; a link cut in half gives a notice; a second link pasted in the same tab opens; notes can be left out; Copy falls back to selecting the link; a joined table has no link. The same file checks that an edit made just before leaving is saved and that the page behind a dialog is inert. `collectErrors` leaves out 410 answers: parallel workers share the 8-entry table cache, and an evicted token is recovered by the app. Calculated columns (`calculated.spec.ts`, M20): `revenue` written with the insert buttons shows the mean the test computes from the CSV; a weekday column filters the Dashboard and Ask ranks revenue by it; an edited Dashboard takes a new column in and keeps its filter and note, also after a reload; a new column with the name of a removed one starts clean; a type change that breaks a formula is refused, with the form open too; saved columns that no longer fit are announced and come back; a shared link brings its columns and leaves the recipient's own until "Keep"; a join and "Undo join" keep the column; with an API older than v0.15.0 nothing is shown; Spanish section, error and weekdays, axe in both themes. Counts on 2026-12-26 (M20 S3): pytest 880, Vitest 669, end-to-end 198 passed + 2 skipped. |
| Accessibility | axe-core via Playwright | `frontend/e2e` | WCAG 2.0-2.2 A/AA rules; serious and critical violations fail. Landing (dark and light), upload page, dashboard (dark and light), explorer (light with a filter, dark on Relationships), Ask page with an answer and the builder (light and dark), explorer Dashboard page (light, and dark after editing). The helper waits for finite animations to end first, so colours mid-fade are not measured. |
| Responsive | Playwright projects | `frontend/e2e` | Every E2E test runs at 1440×900 (desktop) and 390×844 (mobile); pages must not scroll sideways. |
| Static checks | ESLint, TypeScript | `frontend` | `npm run lint`, `npm run typecheck`. |
| Dependencies | pip-audit, npm audit | CI | Known vulnerabilities (npm: high and above). |

## Run locally (Windows, PowerShell)

```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest --cov=app

cd ..\frontend
npm.cmd run lint
npm.cmd run typecheck
npm.cmd test

# End-to-end: build against the E2E backend port, then run.
# Playwright starts the backend (port 8100) and `next start` (port 3100) itself.
$env:NEXT_PUBLIC_API_BASE_URL = "http://127.0.0.1:8100"
npm.cmd run build
npx.cmd playwright install chromium   # first time only
npm.cmd run test:e2e
```

Run Vitest from PowerShell: under Git Bash the suites fail to start (environment issue, not a test failure).
After the E2E build, rebuild without the variable (or with your own `.env.local`) before using `npm start` for normal work.

## Continuous integration

`.github/workflows/ci.yml` runs on every push to `main` and every pull request:

1. `backend`: pytest with coverage (minimum 90%), pip-audit.
2. `frontend`: lint, typecheck, Vitest, production build, npm audit.
3. `e2e` (after both pass): Playwright with axe; the HTML report is uploaded when it fails.

## Findings fixed during M9

- Light theme accent `#16968c` had 3.26:1 contrast as text and behind white button text (axe `color-contrast`). Changed to `#0f766e` (about 4.9:1 on the page, 5.5:1 with white text).

## Still manual

- Performance: Lighthouse on a production build (scores in the project status; re-measured at M10).
- Screen reader pass (NVDA or VoiceOver) and full keyboard walkthrough.
- Browsers other than Chromium (Firefox, Safari).
- Ask: try questions beyond the tested phrases on your own files; check that every answer's interpretation sentence matches what you meant (keywords: `docs/ASK.md`).
- Visual review of the scroll animation itself (E2E checks layout and states, not how motion looks).
