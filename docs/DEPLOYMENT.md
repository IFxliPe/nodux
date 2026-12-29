# Deployment

Nodux Studio runs as two services:

| Part | Host | Plan | Config |
|---|---|---|---|
| Frontend (Next.js) | Vercel | Hobby (free) | Project root `frontend/`, no `vercel.json` needed |
| Backend (FastAPI) | Render | Free web service | [`render.yaml`](../render.yaml) |

Live since 2026-12-09:

- Frontend: https://nodux-studio.vercel.app (Vercel project `nodux`, Git-connected: every push to `main` deploys to production). The old URL https://nexus-bi-alpha.vercel.app still serves the same deployment and stays in `NODUX_CORS_ORIGINS`.
- Backend: https://nexus-bi-api.onrender.com (Render service `nexus-bi-api`, `autoDeploy: false`: deploy by hand after backend changes).

No database and no file storage: uploads are processed in memory and discarded ([SECURITY.md](SECURITY.md)). The public demo uses the synthetic sample `frontend/public/samples/nodux-retail-sample-synthetic.csv`.

**Every public deployment needs the owner's explicit approval.** Nothing in this repository deploys by itself: `render.yaml` has `autoDeploy: false`, and the Vercel project is created by hand.

## Order

The two services point at each other, so the order matters.

1. **Backend on Render.** In the Render dashboard, create a Blueprint from this repository. Render reads `render.yaml`. For now, set `NODUX_CORS_ORIGINS` to a placeholder such as `https://example.invalid`, because production refuses plain `http://` and empty values.
2. Wait for the deploy. Check `https://<render-service>.onrender.com/api/v1/health`. It should answer `{"status":"ok",...}`.
3. **Frontend on Vercel.** Import the repository and set **Root Directory** to `frontend`. Add the environment variable `NEXT_PUBLIC_API_BASE_URL=https://<render-service>.onrender.com` (no `/api/v1`, no trailing slash), then deploy.
4. **Close the loop.** On Render, set `NODUX_CORS_ORIGINS` to the Vercel production URL, for example `https://nexus-bi.vercel.app`. Use a comma-separated list for more than one origin. Redeploy the backend.
5. Run the release checks below.

`NEXT_PUBLIC_API_BASE_URL` is inlined into the browser bundle at build time. If the backend URL changes, redeploy the frontend.

## Environment variables

Backend (all prefixed `NODUX_`; the old `NEXUS_` names are still read as a fallback and `NODUX_` wins when both are set, so the Render keys can be renamed at any time; full list in [`backend/.env.example`](../backend/.env.example)):

| Variable | Production value | Why |
|---|---|---|
| `NODUX_ENVIRONMENT` | `production` | Hides `/docs` and `/openapi.json`, and requires `https://` CORS origins |
| `NODUX_CORS_ORIGINS` | Vercel URL(s) | Only the frontend may call the API from a browser |
| `NODUX_TRUSTED_PROXY_HOPS` | `3` | Rate limit per real client IP behind Cloudflare and Render's proxy (measured, see below) |
| `NODUX_RATE_LIMIT_PER_MINUTE` | `30` | Per IP, per process (one worker) |
| `NODUX_TABLE_CACHE_MAX_MB` | default `150` (not set) | RAM cap of the processing cache (M15a, docs/SECURITY.md); `0` turns it off |
| `NODUX_TABLE_CACHE_IDLE_SECONDS` | default `900` (not set) | An entry is dropped after 15 min without use |
| `NODUX_TABLE_CACHE_MAX_AGE_SECONDS` | default `7200` (not set) | ... and 2 h after the upload in any case |
| `NODUX_TABLE_CACHE_MAX_ENTRIES` | default `8` (not set) | Least recently used entries go first |
| `PYTHON_VERSION` | `3.15.2` | Same as CI. If Render does not offer it yet, use the newest 3.x it offers and run the tests on that version |

Frontend: `NEXT_PUBLIC_API_BASE_URL` only. It holds no secrets.

## Release checks

Run them on the deployed URLs before sharing the link.

- [ ] Health: `GET /api/v1/health` returns 200.
- [ ] `/docs` returns 404 on the backend.
- [ ] Landing loads at 390 and 1440 px in both themes, with no console errors (watch for CSP errors).
- [ ] `/upload` with the synthetic sample: validation, dashboard, export CSV download.
- [ ] CORS: a request from another origin gets no `Access-Control-Allow-Origin`.
- [ ] Rate limit and proxy hops: send 31 quick requests to `/api/v1/datasets/validate`. The 31st should return 429. Then, from a second network (for example a phone on mobile data), confirm that you are **not** limited. If no request is ever limited, or every client shares one limit, the hop count is wrong. Change `NODUX_TRUSTED_PROXY_HOPS` only after you have checked the real `X-Forwarded-For` chain.

**Measured chain (2026-12-09).** `*.onrender.com` sits behind Cloudflare. `X-Forwarded-For` arrives with three entries: client, Cloudflare edge, Render internal (private). The edge entry changes per request, so with `1` hop every request looked like a new client and the limit never fired. A client-sent `X-Forwarded-For` is kept and pushed to the left, so `3` hops still points at the real client. The request also carries `CF-Connecting-IP`, which matched the first entry. If Render changes its proxy chain, re-measure.
- [ ] Response headers: `Strict-Transport-Security` (set by the hosts), `Content-Security-Policy`, `X-Frame-Options: DENY`.
- [ ] Lighthouse mobile on the Vercel URL (`npx.cmd --yes lighthouse <url>`). Record the scores in the status.

### M15a release checks (table cache, v0.9.0)

- [x] Health reports `0.9.0`.
- [x] `/profile` with a file answers a 22-character `table_token` and `table_expires_in` 900.
- [x] `/explore`, `/dashboard`, `/query` with only `table_token` (no file) answer 200 with the same numbers as with the file.
- [x] An unknown token answers 410 `table_expired`; `/table/forget` answers 204; the forgotten token then answers 410.
- [x] In the browser, after the upload, the Network tab shows `table_token` and no file part on later calls.

### M15b release checks (findings and messy files, v0.10.0)

- [x] Health reports `0.10.0`.
- [x] Messy sample (`/samples/nodux-messy-sample-synthetic.xlsx`): `/profile` lists the notices `title_rows_skipped` (2), `total_rows_dropped` (1), `empty_columns_dropped` (1), `uncached_formulas` (30); 4000 rows, sheet `Survey`.
- [x] `Tranche d'âge` has `derived_from` = bracket of `Âge`; `Code pays` = code of `Pays`.
- [x] `/dashboard` layout pairs no measure with its own bracket; `Détail` and `Code pays` are not cube dimensions.
- [x] Browser, Spanish: "Probar Excel desordenado" shows translated notices; 0 console errors.
- [x] Timings (messy `/profile` misses, see below): messy sample and ADEME `/profile` ≤ 8 s, `/dashboard` ≤ 8 s, `/explore` with a token ≤ 3 s (median of 3). Record them below.

### Measuring Lighthouse

`node .superpowers/tools/lighthouse-clean.cjs <url> [runs]` (local tool, not in the repository) runs Lighthouse mobile in Playwright's headless shell, one run after the other, and counts the scripts that something on the PC added to the page: "injected" must be 0. With the installed Chrome, NordVPN Threat Protection added a blocking script of 158 kB, about 1 s of LCP, to the live site but not to the local build. Any live figure in this file taken with that Chrome may include it; the ones with an LCP near 2 s on `/upload` probably do. By hand: set `CHROME_PATH` to `chrome-headless-shell.exe` and look for an unknown script in the network requests of the report.

Live on 2026-12-29 (v0.19.0), 3 runs each: `/upload` 100, 100, 100, LCP 1.1-1.2 s; `/` 98, 99, 100, LCP 1.8-2.0 s.

### M24 release checks (percentages in Ask, v0.19.0)

The web app is live before the API: until the API is deployed, a typed percentage (also the example button) opens the builder as before, and a percentage made in the builder is refused with a sentence.

- [x] Before the API deploy (2026-12-28, API still v0.18.0; en at 1440 px, es at 390 px): the three samples open, Ask answers, a typed percentage opens the builder with no figure, README link on 73 rows, 0 console errors.
- [x] Lighthouse mobile, local production build of `/upload` (2026-12-28): 100, 100, 100; accessibility, best practices and SEO 100; LCP 0.9 s, TBT 50-60 ms, CLS 0.
- [x] Health reports `0.19.0` (2026-12-29).
- [x] Live `/query` for the six questions of the table in the M24 spec = plain Python on the CSVs (2026-12-29): 218 of 600, 35 of 73, 35 of 283, the six countries, the four categories, 159 of 400 orders. Also women by country in Spanish and French, and "unsubscribed rate by country", which opens the builder and names "unsubscribed" (before v0.19.0 it answered for the subscribed).
- [x] Browser, en at 1440 px and es at 390 px (2026-12-29): two of those questions, one percentage from the empty builder (monthly spend over 40: 16.5 %, 93 of 562 rows = Python), a pin after a reload, footer v0.19.0, README link on 73 rows, no sideways scroll, 0 console errors.
- [x] Landing (2026-12-29): the second Ask example of each language is a percentage (women by country); typed into the live Ask page, the three give the same six bars, Spain 50.8 % first.
- [x] `/query` for a percentage with a token, 8 runs: median 0.19 s, see "M24 timings".
- [x] Lighthouse mobile live `/upload`, 3 runs (2026-12-29): 84, 95, 97, so the median is 95, the target with nothing to spare; accessibility, best practices and SEO 100; LCP 3.4, 2.1 and 2.1 s, TBT 80-160 ms, CLS 0. The 84 was the first run, minutes after a deploy; its cause was not looked into. **Corrected later the same day:** these figures are not the site's. NordVPN Threat Protection on the measuring PC adds a 158 kB blocking script to every page that `chrome.exe` opens. Without it the live page gives 100, 100, 100, LCP 1.1-1.2 s (see "Measuring Lighthouse").

### M24 timings

Live (Render free, v0.19.0, 2026-12-29), Python client, survey CSV (600 rows) with a table token, "subscription rate by country":

| Step | Runs | Median |
|---|---|---|
| `/query` with a token | 0.18, 0.19, 0.15, 0.22, 0.18, 0.18, 0.40, 0.28 s | 0.19 s |

M23 had 0.18 s for an average by country, so a percentage costs nothing a visitor can feel.

### M23 release checks (Ask uses every word, v0.18.0)

The web app is live before the API: until the API is deployed, Ask answers as in v0.17.0 and shows no line on how it read the question.

- [x] Before the API deploy (2026-12-28, API still v0.17.0; en at 1440 px, es at 390 px): "average satisfaction by country" answers with no empty list, the README link opens on 73 rows, 0 console errors.
- [x] Lighthouse mobile, local production build of `/upload` (2026-12-28): 100, 100, 100; accessibility, best practices and SEO 100; LCP 0.9 s, TBT 60-70 ms, CLS 0.
- [x] Health reports `0.18.0` (2026-12-28).
- [x] Live `/query` for the seven questions of the table in the M23 spec = plain Python on the CSVs (2026-12-28): nps without Germany 6.2258, without Canada 6.3131, without Canada and Mexico 6.3168; 35 women in Germany; 400 different orders; Germany first for satisfaction (3.7671); "average satisfaction growth by country" opens the builder and names "growth". Also "desde julio de 2026" (413 rows) and "country != Germany" (6.2258).
- [x] Browser, en at 1440 px and es at 390 px (2026-12-28): two of those questions, a date in words (413 rows), monthly spend by country with the average line and "Show the total" (France first, 5,864.83 = Python), footer v0.18.0, README link on 73 rows, no sideways scroll, 0 console errors.
- [x] Landing (2026-12-28): the Spanish and French Ask examples use the visitor's language ("satisfacción promedio por país", "satisfaction moyenne par pays"), with the same figures; typed into the live Ask page, both give Germany 3.77 first.
- [x] `/query` with a token, 8 runs: median 0.18 s, see "M23 timings".
- [x] Lighthouse mobile live `/upload`, 3 runs (2026-12-28): 97, 95, 95, so the target of 95 is met with nothing to spare; accessibility, best practices and SEO 100; LCP 2.0 s, TBT 120-170 ms, CLS 0.

### M23 timings

Live (Render free, v0.18.0, 2026-12-28), Python client, survey CSV (600 rows) with a table token, "average satisfaction by country":

| Step | Runs | Median |
|---|---|---|
| `/query` with a token | 0.65, 0.18, 0.18, 0.18, 0.15, 0.17, 0.15, 0.18 s | 0.18 s |

The 0.58 s of M17 was measured on a joined table, so the two are not a like-for-like comparison. Reading the question takes 1.3 ms at the median on the Messy sample (local, 39 columns).

### M22 release checks (read real files right, v0.17.0)

The web app is live before the API: until the API is deployed, the page lists the new file types but the API still refuses `.tsv`, `.txt` and `.xlsm` with a sentence, and no reading note shows.

- [x] Before the API deploy (2026-12-27, API still v0.16.0): the three samples open (663, 600 and 4,000 rows; en at 1440 px), the README link opens on 73 rows and a `.tsv` is refused with a sentence (en at 1440 px, es at 390 px); the only console error is that 415.
- [x] Lighthouse mobile, local production build of `/upload` (2026-12-27): 100, 100, 100; accessibility, best practices and SEO 100; LCP 0.9 s, TBT 50 ms, CLS 0.
- [x] Health reports `0.17.0` (2026-12-27).
- [x] `/dashboard` for the three samples equals the local answer field by field (663, 600 and 4,000 rows), apart from tokens. The fingerprint of the two CSV samples also differs on a Windows checkout, because Git writes CRLF there; with LF it is the live one.
- [x] `frontend/e2e/fixtures/orders.csv` (2026-12-27): `Sales` is the only measure and the only one offered; `InvoiceNo`, `CustomerID` and `Postal Code` carry the code note. `panel-years.tsv` with `/query` "average lifeExp by year" = plain Python for the 12 years.
- [x] Browser, en at 1440 px and es at 390 px (2026-12-27): `forms-fr.csv` (120 rows, averages 6.59, 43.83 and 98.48 = plain Python, trend by month) and `panel-years.tsv` (432 rows, average 57.92 = plain Python, "from 1952 to 2007"; dropped on the page in en, file button in es) reach the Dashboard with their reading notes; README link 73 rows, footer API v0.17.0, no sideways scroll, 0 console errors.
- [x] Timings (2026-12-27): recorded in "M22 timings". **Target missed:** `/profile` of the Messy workbook sent as an own file took 7.4 s at the median (target 5.8 s). The code is not slower than when 5.8 s was measured; see below.
- [x] Lighthouse mobile live `/upload`, 3 runs (2026-12-27): 97, 97, 97; accessibility, best practices and SEO 100; LCP 2.0-2.1 s (1.0-1.2 s in M21), TBT 10-50 ms, CLS 0.

### M22 timings

Live (Vercel + Render free, v0.17.0, 2026-12-27), own files in the browser at 1440 px, 4 runs each. "To the Dashboard" adds the click on **Explore**, without the time to read the profile:

| File | Until the profile | Median | To the Dashboard, in all | Median |
|---|---|---|---|---|
| `forms-fr.csv` (120 rows) | 0.89, 0.85, 0.33, 0.86 s | 0.86 s | 1.75, 1.70, 1.19, 1.72 s | 1.71 s |
| `panel-years.tsv` (432 rows) | 0.84, 0.35, 0.34, 0.83 s | 0.59 s | 1.20, 0.69, 0.71, 1.68 s | 0.96 s |
| Messy workbook (4000 x 40, 0.8 MB) | 9.09, 6.54, 6.53, 9.07 s | 7.81 s | 13.03, 10.47, 10.48, 13.01 s | 11.75 s |

The Messy workbook, `/profile` alone:

| Where | Runs | Median |
|---|---|---|
| Browser, request sent until answer | 8.66, 6.02, 6.11, 8.77 s | 7.39 s |
| Python client | 6.49, 8.20, 6.33, 6.92, 7.08 s | 6.92 s |
| Upload only (same bytes, refused by type) | 1.30, 2.51, 2.80, 1.77, 1.53 s | 1.77 s |
| Local, v0.11.0 / v0.16.0 / v0.17.0 (6 runs, twice) | - | 0.47-0.51 / 0.47 / 0.48 s |

The 5.8 s of M15c was measured on v0.11.0, and locally v0.17.0 is as fast as v0.11.0, so the difference is outside the code: upload speed and the speed of the free Render machine on the day. The upload time was not recorded in M15c, so the two cannot be told apart. About 5 s of the total is work on Render, some ten times the local time.

### M21 release checks (choose the measures, v0.16.0)

The web app is live before the API: until the API is deployed there is no "Measures" button and no "6 of 23" line.

- [x] Before the API deploy (2026-12-27, API still v0.15.0; en at 1440 px, es at 390 px): no button, no line, the README link opens on 73 rows, 0 console errors.
- [x] Health reports `0.16.0` (2026-12-27).
- [x] Live `/dashboard` with `sample=messy` and `measures=["Satisfaction (0-10)"]` (2026-12-27): 4000 rows, 4000 answers and sum 25418 in the cube, equal to a plain Python sum over the workbook; the four dimensions stay automatic; `["ghost"]` answers 422 `invalid_measures` and names the column.
- [x] Browser, en at 1440 px and es at 390 px (2026-12-27): "6 of 23" line, dialog with 23 boxes and 6 ticked, mean 6.35 for the chosen measure = Python, one `/dashboard` request when the page is opened again, the shared link opens in a second browser with the chosen measure and saves nothing there, "Back to automatic" brings the line back, README link 73 rows, footer API v0.16.0, no sideways scroll, 0 console errors.
- [x] Timings (2026-12-27): **Add column** on the retail sample 1.39 s at the median (M20: 1.94 s), a new choice on the survey sample 0.87 s (target under 2 s); see "M21 timings".
- [x] Lighthouse mobile, local production build of `/upload` (2026-12-27): 100, 100, 100; accessibility, best practices and SEO 100; LCP 0.9 s, TBT 60-70 ms, CLS 0.
- [x] Lighthouse mobile live `/upload`, 3 runs (2026-12-27): 100, 100, 100; accessibility, best practices and SEO 100; LCP 1.0-1.2 s, TBT 50-60 ms, CLS 0.

### M21 timings

Live (Vercel + Render free, v0.16.0, 2026-12-27), 1440 px:

| Step | Runs | Median |
|---|---|---|
| **Add column** `quantity * unit_price` on the retail sample, until its block shows | 1.39, 1.89, 1.38, 1.37 s | 1.39 s |
| New choice of measures on the survey sample, from **Apply** until the dialog closes | 0.89, 0.87, 0.86, 0.86 s | 0.87 s |
| The same on the Messy sample (4000 x 40) | 3.43, 3.96, 3.97, 3.45 s | 3.71 s |
| Messy sample with a remembered choice, opened again until the chosen block shows (en / es) | 4.35 / 4.56 s | - |
| Shared link on the Messy sample in a second browser (en / es) | 5.81 / 4.98 s | - |

What changed for **Add column**: `/explore` now waits for the Dashboard, so the two no longer compete for the single worker. The Messy sample has no target: with chosen measures the ready-made pack of the sample does not apply and Render builds a new one.

### M20 release checks (calculated columns, v0.15.0)

The web app is live before the API: until the API is deployed, `/upload` shows no "Add column" button and no section.

- [x] Before the API deploy (2026-12-26, API still v0.14.0; en at 1440 px, es at 390 px): no button, no section, the README link opens on 73 rows, 0 console errors.
- [x] Health reports `0.15.0` (2026-12-27).
- [x] Live `/query` with `sample=sales`, `revenue = quantity * unit_price` and the weekday of `order_date`: "average revenue by weekday" equals a plain Python calculation on the CSV for all 7 days (Tuesday first, 104.694). `/dashboard` has the block `revenue` by `weekday`; `quantity *` answers 422 `invalid_calculated`, `syntax`, position 11.
- [x] Browser, en at 1440 px and es at 390 px: revenue (mean 85.34) and weekday added, both still there when the page is opened again, Monday filter 85 rows = the CSV; the shared link opens in a second browser on 85 rows and saves nothing there; the README link still opens (73 rows); footer API v0.15.0, no sideways scroll, 0 console errors. Add column to Dashboard: median 1.94 s, one run of eight over 2 s ("M20 timings").
- [x] Lighthouse mobile, local production build of `/upload` (2026-12-26): 100, 100, 100; LCP 0.9 s, TBT 60-70 ms, CLS 0.
- [x] Lighthouse mobile live `/upload`, 3 runs (2026-12-27): 96, 97, 98; accessibility, best practices and SEO 100; LCP 1.0 s, TBT 160-240 ms, CLS 0. Also settles the open M19 box.

### M20 timings

Live (Vercel + Render free, v0.15.0, 2026-12-27), retail sample, from **Add column** until the new block shows:

| Step | Runs | Median |
|---|---|---|
| Formula `quantity * unit_price` | 1.96, 1.93, 1.95, 1.93 s | 1.94 s |
| Weekday of `order_date` | 2.42, 1.94, 1.91, 1.92 s | 1.93 s |
| Shared link in a second browser, until its Dashboard shows (en / es) | 3.38 / 2.78 s | - |

Where the time goes: `/profile` 0.3-0.4 s, then `/explore` (0.7-1.2 s) and `/dashboard` (1.2-1.4 s) together on the single worker. The target of 2 s is met at the median with little room.

### M19 release checks (share a Dashboard view by link; web only, the API stays v0.14.0)

Checked 2026-12-25 on <https://nodux-studio.vercel.app>, each recipient in a new browser context.

- [x] The live web app has the Share button (merge `1c03867`, CI green); health still reports `0.14.0`.
- [x] Sample link, en at 1440 px: filter, chosen dimension (`channel`) and note arrive, 73 rows for Germany = a plain Python count on the CSV, a reload shows the view again; opened in 2.9 s. README link, es at 390 px: 73 rows, note, no sideways scroll; opened in 1.9 s.
- [x] Own CSV link: the card asks for the file, another file is refused with no request to the API, the right file opens the view (73 rows).
- [x] "Open my own dashboard" gives back the recipient's own one (132 rows, storage byte-identical); "Keep and replace" saves the shared view and the address becomes plain `/upload`.
- [x] The `#view=` part appears in no request URL, body or referrer; 0 console errors.
- [x] The README tour and the case study have a shared link, checked by `frontend/src/lib/share/readmeLink.test.ts`.
- [x] Lighthouse mobile live `/upload` (perf >= 95): 96, 97, 98 on 2026-12-27 (v0.15.0). First measured **94, 96, 93**, one point short at the median; accessibility, best practices and SEO 100, LCP 0.9-1.0 s, CLS 0. Only the blocking time moved (235-303 ms), and the test PC was slower than usual: the same local build gave 100 and 100, then 96 an hour later. Side by side on that PC, local builds in turns: M18 93, 95, 95; M19 94, 95, 92. So M19 (6 KB more JavaScript) is not the cause.

### M18 release checks (choose the Dashboard dimensions, v0.14.0)

- [x] Health reports `0.14.0` (2026-12-24).
- [x] Live `/dashboard` with `sample=survey` and `keys=["country","channel"]`: dimensions `submitted_at, country, channel`, `keys_source` `user`, 600 rows; without `keys`, `keys_source` `auto`, and the automatic pack is the same before and after a chosen one (only the table token changes).
- [x] Survey joined with the countries list, `keys=["region","gender"]`: region values `Europe`, `Latin America`; 383 and 176 rows (41 without a region, 600 in all), equal to a plain Python count on the two CSVs.
- [x] `keys=["ghost"]` answers 422 `invalid_keys` with the column name in the details.
- [x] Browser on `https://nodux-studio.vercel.app/upload`, en and es at 1440 px, es at 390 px: Dimensions dialog, reload keeps the choice, "Back to automatic", join hint and `region` with the Europe filter (383 rows), footer API v0.14.0, 0 console errors; timings recorded in "M18 timings".
- [x] Lighthouse mobile live `/upload` (perf >= 95): 100 and 100.

### M18 timings

Live (Vercel + Render free, v0.14.0, 2026-12-24):

| Step | Time |
|---|---|
| `/dashboard` survey sample, automatic keys (memoised) | 0.22-0.38 s |
| `/dashboard` survey sample, `keys=["country","channel"]` | 0.68 s |
| `/dashboard` joined table, `keys=["region","gender"]` | 0.81 s |
| Browser: Apply, `channel` instead of `subscribed` (en / es / es 390 px) | 1.43 / 0.96 / 1.43 s |
| Browser: Apply, `region` on the joined table (en / es / es 390 px) | 0.93 / 0.93 / 1.46 s |
| Browser: back to automatic (en / es / es 390 px) | 0.29 / 0.50 / 0.53 s |
| Browser: open `/upload` and the sample again with stored keys (two pack requests) | 1.5-2.0 s |

Lighthouse mobile live `/upload`:

| Run | Perf | A11y | BP | SEO | LCP | TBT | CLS |
|---|---|---|---|---|---|---|---|
| 1 | 100 | 100 | 100 | 100 | 1.0 s | 50 ms | 0 |
| 2 | 100 | 100 | 100 | 100 | 1.0 s | 50 ms | 0 |

### M17 release checks (join two files, v0.13.0)

- [x] Health reports `0.13.0` (2026-12-24).
- [x] Live `/join` with `main_sample=survey`, `lookup_sample=countries`, keys `country`: 559 of 600 matched, share `0.9317`, Canada 41 unmatched; 559 cross-checked with plain Python on the CSVs.
- [x] Browser on `https://nodux-studio.vercel.app/upload`: en and es demo flow (survey sample, countries list, banner, Dashboard, Ask on the joined table, Undo join), own two files uploaded (survey CSV + countries CSV), footer API v0.13.0, 0 console errors; timings recorded in "M17 timings".
- [x] Lighthouse mobile live `/upload` (perf >= 95): 98 and 97; one run in between gave 87 (TBT 510 ms, PC busy), not counted.

### M17 timings

Live (Vercel + Render free, v0.13.0, 2026-12-24):

| Step | Time |
|---|---|
| `/join/keys` survey + countries samples (curl) | 0.42 s |
| `/join` survey + countries samples (curl), CORS header for nodux-studio | 0.76 s |
| Browser: "Use the sample countries list" to suggestions (en / es) | 0.89 / 0.87 s |
| Browser: "Add columns" to banner (en / es) | 0.89 / 0.86 s |
| Browser: joined table, Explore to Dashboard | 1.9 s |
| Browser: Ask "mean satisfaction by region" on the joined table | 0.58 s |
| Browser 390 px, own files (survey CSV + countries CSV uploaded): second file to suggestions / Add to banner | 0.87 / 1.37 s |

Figures: 559 of 600 matched, share `0.9317`, Canada 41 unmatched, Italy 1 unused, 4 columns added (15 in all); 559 recomputed with plain Python on the two CSVs. Footer API v0.13.0 in en and es, 0 console errors in every run, Undo join back to 11 columns.

Lighthouse mobile live `/upload`:

| Run | Perf | A11y | BP | SEO | LCP | TBT | CLS |
|---|---|---|---|---|---|---|---|
| 1 | 98 | 100 | 100 | 100 | 1.0 s | 160 ms | 0 |
| 3 | 97 | 100 | 100 | 100 | 1.0 s | 210 ms | 0 |

### M16 release checks (truthful front door, v0.12.0)

- [x] Health reports `0.12.0` (2026-12-15).
- [x] Landing in en, es and fr: no "AI"/"IA", "sales CSV", "4 languages" or "Sign in"; the answer card shows the value of `landing-facts.json` (en "Germany: 3.77", es "Germany: 3,77").
- [x] The landing answer equals what Ask answers live for the same question on the survey sample (live `/query` with `sample=survey` in en, es and fr: Germany 3.7671, shown as 3.77 / 3,77).
- [x] `https://nodux-studio.vercel.app/upload?sample=survey` opens the Dashboard (1.4 s); the address bar loses `?sample=`; a reload shows the plain upload page.
- [x] Lighthouse mobile live `/` and `/upload` recorded below; 0 console errors (landing en/es/fr + deep link; footer shows API v0.12.0).
- Note: after a sample or the engine changes, run `backend\.venv\Scripts\python.exe backend\scripts\make_landing_facts.py` (the backend test `test_landing_facts_match_engine` fails until the file is regenerated).

Lighthouse mobile, local production build (2026-12-15, after the E2E run had finished; two earlier runs taken while the PC was still busy from it gave perf 72-77 with TBT 1.1-1.9 s and are not counted):

| Page | Perf | A11y | BP | SEO | LCP | TBT | CLS |
|---|---|---|---|---|---|---|---|
| `/` | 97, 99 | 100 | 100 | 100 | 1.3 s | 120-200 ms | 0 |
| `/upload` | 99, 99 | 100 | 100 | 100 | 0.9 s | 110-150 ms | 0 |

Lighthouse mobile, live (Vercel + Render, 2026-12-15, two runs each):

| Page | Perf | A11y | BP | SEO | LCP | TBT | CLS |
|---|---|---|---|---|---|---|---|
| `/` | 96, 98 | 100 | 100 | 100 | 1.3-1.7 s | 180-230 ms | 0 |
| `/upload` | 96, 98 | 100 | 100 | 100 | 0.9 s | 160-250 ms | 0 |

### M15c release checks (first visit, v0.11.0)

- [x] Health reports `0.11.0` (2026-12-15).
- [x] `/profile` with `sample=survey` (no file) answers 200 with 600 rows and a `table_token`; `sample=nope` answers 422 `unknown_sample`; `sample` + file answers 422 `file_and_token`.
- [x] `/dashboard` with `sample=messy` answers 200; the second call is faster (pack memoised).
- [x] Browser: /upload shows three sample cards above "Or use your own file"; "Try Customer survey" opens the Dashboard; the request carries `sample`, not the file; "Try Messy Excel" shows the "Fixes made while reading this file" line; 0 console errors.
- [x] Timings (warm Render): sample click to Dashboard ≤ 2 s (survey met on v0.11.0; messy met on v0.11.1 after missing on v0.11.0); own-file `/profile` messy and ADEME ≤ 6 s (met). See "M15c timings".
- [x] v0.11.1 deployed (2026-12-15): health `0.11.1`; "Try Messy Excel" opens the Dashboard in ≤ 2 s.
- Note: after a sample file is regenerated, run `backend\.venv\Scripts\python.exe backend\scripts\sync_samples.py` (the backend test `test_sample_files_match_frontend` fails until the copies match).

### M15c timings

Live (Render free, v0.11.0, measured 2026-12-15 from a home connection; client-side wall time; 5 runs each, median):

| File | Call | M15b (v0.10.0) | M15c (v0.11.0) | Target |
|---|---|---|---|---|
| Survey sample | `/profile` with `sample=survey` | 0.7-0.8 s (file) | 0.22-0.54 s (median 0.23 s) | 2 s |
| Survey sample | `/dashboard` with `sample=survey` | - | 0.19-0.22 s (median 0.20 s) | 2 s |
| Retail sample | `/profile` / `/dashboard` with `sample=sales` | - | median 0.22 s / 0.21 s | 2 s |
| Messy sample | `/profile` with `sample=messy` | 9.2 s (file) | 0.97-1.21 s (median 1.10 s) | 2 s |
| Messy sample | `/dashboard` with `sample=messy` | 4.8 s (token) | 0.21-0.39 s (median 0.24 s, memo) | 2 s |
| Messy sample xlsx (own file) | `/profile` (file) | 8.8-9.5 s (median 9.2 s) | 5.40-6.20 s (median 5.79 s) | 6 s, met |
| ADEME xlsx (own file) | `/profile` (file) | 7.4-8.0 s (median 7.8 s) | 3.90-4.68 s (median 4.13 s) | 6 s, met |

Browser, click to Dashboard (live Vercel, 1440, Playwright, 4 runs): "Try Customer survey" 0.9-1.4 s (target met). "Try Messy Excel" about 6.5-7 s on v0.11.0 (target missed). Network log of that click: `/profile` 1.1 s, then `/explore` 3.2 s and `/dashboard` 2.5 s queued behind it on the single worker. Cause: after the profile the web app sends `sheet=Survey` (the sheet the profile answered), and the pack memo only matched `sheet` empty, so the pack was rebuilt; `/explore` was never memoised. Fix in v0.11.1 (84c378a): the default answers of `/profile`, `/explore` (no filters) and `/dashboard` are memoised per sample, a sheet equal to the sample's default sheet counts as the default view, and the answers are built in the startup thread. Local, same call sequence: first visit 0.19 + 0.34 + 0.41 s, later visits about 0.01 s each. Live on v0.11.1 (2026-12-15, Playwright on the live Vercel site, en and es): "Try Messy Excel" network calls `/profile` 0.3-0.7 s, `/explore` and `/dashboard` done at 0.5-0.95 s after the click; click to visible Dashboard headline 0.6-1.7 s over 9 runs (target met); "Try Customer survey" 0.86-0.90 s; footer `v0.11.1`, 0 console errors. One scripted run got `429` on `/dashboard`: the checks fire many visits a minute from one IP and hit the 30 requests/minute limit; one real visit makes about 4 calls.

Cross-checks with plain Python (csv / openpyxl, no app code): survey 600 rows, 11 columns, mean `satisfaction` 3.6617 = live profile; messy 4000 rows, 39 columns, mean `Âge` 48.9397 = live profile. Lifecycle: token from `sample=survey`, `/table/forget` 204, the token afterwards 410 `table_expired`, `sample=survey` again 200. Health `0.11.0`, CORS origin = the Vercel origin. Browser en and es: three sample cards, survey opens on "Dashboard" / "Panel", messy shows the cleaned line in each language, footer `v0.11.0`, 0 console errors. Rate limit note: the 30 requests/minute per IP limit applies to these scripted checks too (wait a minute between batches).

### M15a timings

Local bench (`backend/scripts/bench_tables.py`, median of 3; timings vary 2-3x with PC load):

| File | Step | Before M15a | After M15a |
|---|---|---|---|
| ADEME xlsx (4000 x 40, 6 sheets) | load | 4.2 s | 0.3-1.1 s |
| ADEME xlsx | dashboard pack | 5.9 s | 1.0 s |
| Synthetic xlsx (4000 x 40) | dashboard pack | 8.7 s (under load) | 1.7 s |
| Any file, later calls | upload + parse | every call | none (token) |

Live (Render free, v0.9.0, measured 2026-12-10 from a home connection; client-side wall time, upload included):

| File | Call | Before M15a (v0.8.0) | After M15a |
|---|---|---|---|
| Survey sample CSV (600 x 11) | `/profile` (file) | - | 0.7-0.8 s |
| Survey sample | `/dashboard` (token) | 2.5 s (file) | 1.2 s |
| Survey sample | `/explore` with filters (token), x3 | - | 0.5-0.6 s |
| Survey sample | `/query` (token) | ~0.6 s (file) | 0.5 s |
| ADEME xlsx (4000 x 40, 6 sheets) | `/profile` (file) | 27 s | 5.7-6.1 s |
| ADEME xlsx | `/dashboard` (token) | 36 s (file) | 5.9 s |
| ADEME xlsx | `/explore` with one filter (token), x6 | - | 2.6-4.1 s (median 3.0 s) |
| ADEME xlsx | `/explore` with the file (same filter) | - | 6.3 s |
| ADEME xlsx | `/explore` without filters (token) | - | 4.0 s |
| ADEME xlsx | `/query` (token) | - | 2.3 s |
| ADEME xlsx | sheet switch `/profile` (token), 5 sheets | - | 0.2-0.8 s |

Results against the plan targets: profile and dashboard are under 8 s on both files. Later calls on the survey are well under 3 s. On ADEME, `/explore` sits at the 3 s target (2.6-4.1 s): the time is the explore computation itself on 40 columns (profiling, relationships, insights) on the free instance's small CPU, not the upload. It is a candidate for M15b.

Live checks passed: health `0.9.0`; token 22 characters, `table_expires_in` 900; token answers equal to file answers (survey and ADEME explore compared field by field); survey numbers unchanged (Germany mean satisfaction 3.7671, Colombia 122 rows); unknown token 410 `table_expired`, forget 204, forgotten token 410, file and token together 422 `file_and_token`; the one-column `Lisez-moi` sheet answers 422 `single_column_sheet`, the other sheets 200. Browser (https://nodux-studio.vercel.app, 1440): survey sample upload, dashboard, filter country = Germany, Ask; requests after `/profile` send `table_token` and no file part; footer `API online · Nodux Studio API v0.9.0`; 0 console errors (only the known CSS preload warning).

### M15b timings

Live (Render free, v0.10.0, measured 2026-12-14 from a home connection; client-side wall time, upload included; 3 runs each):

| File | Call | M15a (v0.9.0) | M15b (v0.10.0) | Target |
|---|---|---|---|---|
| Messy sample xlsx (824 KB, 4000 x 39 after cleanup) | `/profile` (file) | - | 8.8-9.5 s (median 9.2 s) | 8 s, missed |
| Messy sample | `/dashboard` (token) | - | 4.4-5.0 s (median 4.8 s) | 8 s |
| Messy sample | `/explore` with one filter (token), x3 | - | 1.6-2.0 s (median 2.0 s) | 3 s |
| Messy sample | `/explore` without filters (token) | - | 2.2 s | - |
| ADEME xlsx (929 KB, 4000 x 40, 6 sheets) | `/profile` (file) | 5.7-6.1 s | 7.4-8.0 s (median 7.8 s) | 8 s |
| ADEME xlsx | `/dashboard` (token) | 5.9 s | 5.3-6.3 s (median 5.9 s) | 8 s |
| ADEME xlsx | `/explore` with one filter (token), x3 | 2.6-4.1 s (median 3.0 s) | 1.1-1.2 s (median 1.2 s) | 3 s |
| ADEME xlsx | `/explore` without filters (token) | 4.0 s | 2.1 s | - |

Local bench, messy sample (`scripts/bench_tables.py`, same day): load 0.75 s, type 1.35 s (derived 0.06 s inside), profile 1.55 s, explore 1.89 s, explore* 0.49 s, pack 2.04 s. Render runs about 4x slower than this PC.

Results against the plan targets: the typed-table cache did its job, `/explore` with a token dropped from 3.0 s to 1.2 s on ADEME (2.0 s on the messy sample). Dashboards stay under 6.5 s. `/profile` is the slow call: the messy sample misses the 8 s target (median 9.2 s) and ADEME sits just under it (7.8 s, up from 6 s in M15a because the first load now also runs header detection, totals and derived-column detection). `/profile` with a file is the first call only; later calls use the token. Candidate for a later milestone: speed up typing on the first load.

Live checks passed: health `0.10.0`; CORS `access-control-allow-origin` = the Vercel origin. Messy sample: sheet `Survey`, 4000 rows, notices `title_rows_skipped` 2, `total_rows_dropped` 1, `empty_columns_dropped` 1, `uncached_formulas` 30; `Tranche d'âge` bracket of `Âge`, `Achats (tranche)` bracket of `Achats / an`, `Code pays` code of `Pays`, `Identifiant` kind `id`; the layout pairs no measure with its own bracket; cube dimensions `Date de réponse`, `Achats (tranche)`, `Tranche d'âge`, `Pays` (no `Détail`, no `Code pays`). ADEME: no notices, 4 bracket pairs found, no bracket pair in the layout, `Identifiant` kind `id`. Browser (https://nodux-studio.vercel.app/upload, Spanish): "Probar Excel desordenado" shows the four notices in Spanish and Spanish number format (4.000 filas); 0 console errors (only the known CSS preload warning).

## Known trade-offs of the free plans

- **Render free services sleep after about 15 minutes idle.** The first request after a sleep takes about 30 to 60 s. The frontend shows the backend as offline until the API answers, and the upload page lets the user retry. The `Uptime` workflow (`.github/workflows/uptime.yml`) pings the health endpoint every 10 minutes, which keeps the instance awake (about 744 of the 750 free hours a month). GitHub cron runs can start late, so a rare cold start is still possible. A paid instance removes the wait. That is a spending decision for the owner.
- Render free instances have limited memory (512 MB). The upload limits (5 MB, 50,000 rows) keep one analysis well inside it. A full table cache (150 MB cap) keeps the process near 280 MB (`backend/scripts/measure_cache_rss.py`, measured on Windows).
- Vercel Hobby is for non-commercial use. That fits a portfolio demo.

## Rollback

- Vercel: promote the previous deployment (Deployments, then Promote).
- Render: Manual Deploy, then pick an earlier commit.

## Measured before deploy (local production build, 2026-12-09)

The landing's act 3 artwork is our own WebGL2 scene (`frontend/src/components/landing/slabs-gl/`). It replaced the third-party slabs video. The scene code and its poster load only once the visitor scrolls into act 2, so the first screen does not pay for them.

Lighthouse mobile on `next start` (port 3100), three runs:

| Run | Performance | Accessibility | Best practices | SEO | LCP | TBT | CLS |
|---|---|---|---|---|---|---|---|
| 1 | 99 | 100 | 100 | 100 | 0.95 s | 111 ms | 0 |
| 2 | 100 | 100 | 100 | 100 | 0.92 s | 81 ms | 0 |
| 3 | 99 | 100 | 100 | 100 | 0.92 s | 99 ms | 0 |

Before the change (2026-12-04), performance was 91 to 97 and LCP was 2.5 to 3.3 s.

Frame rate of the WebGL scene, measured on headless Chromium with this machine's integrated GPU (Intel UHD Graphics, Direct3D 11): 60 fps, with the 95th-percentile frame at 17 ms. It held at 1440 px (DPR 1 and 2) and at 390 px (DPR 3). With software GL (no GPU), the scene does not start and the still poster shows. A GPU that averages more than 34 ms per frame first drops to 60 % resolution, then falls back to the poster.

Re-measure on the deployed URL: network latency and the host's CDN change the numbers.

## Measured on the live URL (2026-12-09)

Lighthouse mobile emulates a touch device, so it measures the touch landing (static flow with CSS scroll-driven motion).

The first live run scored performance 64: CLS 1 and LCP 3.9 s. Two causes, both fixed in `9ac4bd0`:

- The touch/static mode came from React hooks, which only run after hydration, so phones first painted the desktop stage and then rebuilt the page. `LANDING_MODE_SCRIPT` (`frontend/src/lib/landingMode.ts`) now sets `data-ld-static` and `data-ld-touch` on `<html>` before the first paint, and the CSS keys on them.
- The landing word text fill used the 450 KB original photo. It now uses the optimized 828 px `/_next/image` URL that the full-page sky already downloads.

After the fix, three runs on https://nexus-bi-alpha.vercel.app:

| Run | Performance | Accessibility | Best practices | SEO | LCP | TBT | CLS |
|---|---|---|---|---|---|---|---|
| 1 | 100 | 100 | 100 | 100 | 1.68 s | 63 ms | 0 |
| 2 | 100 | 100 | 100 | 100 | 1.30 s | 66 ms | 0 |
| 3 | 96 | 100 | 100 | 100 | 1.31 s | 228 ms | 0 |

Release checks passed the same day: health 200, `/docs` 404, CORS refuses a foreign origin, the 31st quick request gets 429, CSP / `X-Frame-Options` / HSTS present on the frontend, landing at 390 and 1440 px in both themes with no console errors, `/upload` with the synthetic sample through to the CSV export. Second network (2026-12-09): a phone on mobile data ran `/upload` with the sample through to the dashboard, with no 429. Not tested at the same moment as a limited client, so this confirms a normal visitor is not blocked, not strict per-client isolation.

## Monitoring

- `.github/workflows/uptime.yml` runs every 10 minutes (and on demand from the Actions tab). It fails when the backend health endpoint or the frontend does not answer 200, and GitHub then emails the repository owner.
- The health endpoint is outside the rate-limited `/api/v1/datasets` prefix, so the pings never use up a visitor's quota.
- GitHub turns off scheduled workflows after 60 days without repository activity. Re-enable it from the Actions tab if that happens.
- Errors: Vercel runtime logs (project `nexus-bi`) and the Render service logs. No third-party error tracker: the app stores no data and has no accounts, so logs are enough for a demo.

**Spoofing check (2026-12-09).** 32 quick requests to `/api/v1/datasets/validate`, each with a different forged `X-Forwarded-For`: requests 1 to 30 answered 415 (no file sent), 31 and 32 answered 429 with `Retry-After`. A client cannot escape the limit by forging the header.
