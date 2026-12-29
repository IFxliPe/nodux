# Nodux Studio — Roadmap

> Last verified against the repository: 2026-12-29 (M24 done, v0.19.0 live).
> This file separates what **exists** from what is **planned**. The repository is the source of truth; if this file and the code disagree, the code wins and this file must be fixed.

Status words used below:

- **Done**: implemented and checked as stated.
- **Partial**: some of it exists.
- **Planned**: nothing exists yet.

## Current state, verified

| Area | State | Evidence |
|---|---|---|
| Live demo | **Done (M10, 2026-12-09).** Frontend on Vercel, backend on Render (free plan, deployed by hand), uptime check every 10 minutes. | https://nodux-studio.vercel.app, https://nexus-bi-api.onrender.com/api/v1/health |
| Backend | **Done.** FastAPI: health, CSV validation, sales metrics (Decimal), insights, CSV export, generic profile/explore for CSV and XLSX, Ask (`/query`), explorer export, dashboard pack, short-lived table cache (token instead of re-upload), join of a lookup table (M17), chosen Dashboard dimensions (M18), calculated columns (M20), chosen Dashboard measures (M21), reading of real files (M22), Ask that uses every word (M23) and answers percentages (M24). Security headers, rate limit, body cap. Version 0.19.0. | `backend/app/`, 1851 `pytest` tests, 98 % coverage, pip-audit clean |
| Frontend | **Done.** Next.js 16, React 19, TypeScript strict, Tailwind 4. Landing "Sky + Layers" (own WebGL2 slabs), `/upload` with sales dashboard, generic explorer and Ask. | `npm run lint`, `typecheck`, `build`, `npm audit` clean |
| Languages | **Done (M12, 2026-12-10).** en, es, fr everywhere (German removed). Numbers and dates follow the language; column names and values from the file are never translated. | `frontend/src/lib/i18n/`, `e2e/i18n.spec.ts` (English-leftover scan in es and fr) |
| Automated tests | **Done.** pytest 1851, Vitest 724, Playwright 268 + 2 skipped (desktop 1440 and mobile 390, axe accessibility). | `docs/QA.md` |
| Continuous integration | **Done (M9).** GitHub Actions: backend tests + coverage + pip-audit, frontend lint/types/tests/build/audit, end-to-end. | `.github/workflows/ci.yml` |
| Performance | Landing Lighthouse mobile on a local production build: performance 98, accessibility/best practices/SEO 100, LCP 2.2 s, CLS 0 (2026-12-10). | `docs/DEPLOYMENT.md` release checks |
| Git | Every push needs the owner's authorisation. | `git status` |

Known technical debt:

- Backend notices without a code (encoding, blank lines, renamed columns) stay in English on es/fr pages.
- The `/upload` page title (server metadata) stays in English.
- The Render free plan sleeps without traffic; the uptime workflow keeps it awake most of the month.

## Milestones

The order follows the master protocol. Two adjustments are explained at the end of this file.

### Milestone 1 — Premium Visual Experience (done, awaiting review)

Goal: the home page shows the approved hybrid identity, led by the Intelligence Sphere, and the rejected first hero is gone.

Done: everything below. Evidence and results were in `docs/reviews/milestone-1/` (removed in the 2026-12-14 cleanup; still in the git history).

Scope:

1. **Orbital time ring**: a thin ring of particles with graduation marks that passes **behind and in front of** the sphere (real depth), built in the sphere engine so both renderers draw it. It reads as a timeline axis, not a decorative orbit.
2. **Three floating interface cards**: business performance, data structure and validation, profitability and margin. Glass look, no invented figures, each marked **Planned**. The sphere stays dominant.
3. **Hero composition** on `/`: minimal header, the approved headline, supporting text and call to action on the left, sphere with ring and cards on the right, soft ambient light. A deliberate mobile composition (sphere above the text, one card), not a scaled-down desktop.
4. **Capabilities section** (light, "paper" surface) with the five planned capabilities, each marked **Planned**. It is the target of the call to action `#capabilities`, which today leads nowhere.
5. **Removal of the first hero** and the other leftovers listed above.
6. Accessibility, responsive behaviour and reduced motion checked at desktop, tablet and mobile.
7. Documentation updated.

Acceptance criteria:

- `/` renders the new hero. Headline, supporting text and call to action are the approved copy, unchanged.
- The ring is visibly behind the sphere on one half of its path and in front on the other, in WebGL2 and in the Canvas 2D fallback.
- Cards carry the **Planned** badge and contain no business figures.
- The call to action scrolls to a real `#capabilities` section.
- Reduced motion: no rotation and no ring movement; the page is complete without animation.
- No horizontal overflow at 1440, 768 and 390 px wide. Text contrast meets WCAG AA (calculated). Keyboard focus is visible.
- Measured frame rate with the ring on this machine: at least 60 fps on the default GPU, and the existing fallbacks still work.
- `FlowBackdrop.tsx`, `strands.ts` and their styles are deleted, and nothing references them.
- `npm run lint` and `npm run build` pass. No console errors in the browser at the three widths.
- A local Git commit exists. Nothing is pushed.

Risks: the ring adds a fourth layer to the shader and to the Canvas 2D renderer (both must match, which is checked by pixel comparison); the cards use translucent surfaces over an animated canvas (a real blur is expensive, so a non-blurred glass look is the default and any blur is measured first).

### Milestone 2 — Application Architecture (done 2026-12-04)

Goal: a frontend and a backend that talk to each other in a structured, configurable way.

Includes the original first milestone that was never completed: the frontend calls `GET /api/v1/health` and shows the answer.

- Backend: settings from environment variables with startup validation, narrow CORS, API prefix, consistent error format, `.env.example`.
- Typed API contract between the two sides.
- Project structure review (`api`, `core`, `schemas`, `services`) with only the folders that have content.
- Backend test setup (`pytest`, `httpx`) and the first API tests.

Acceptance: both apps start with documented commands, the browser shows the backend's answer, a request from a non-allowed origin is rejected, tests pass.

### Milestone 3 — Data Upload and Validation (done 2026-12-04)

Secure CSV upload (size and type limits, encoding, parse errors without stack traces, no formula execution), column detection and manual mapping, data preview, data-quality report, useful validation messages. A synthetic retail sample file, clearly labelled as synthetic.

Acceptance: valid files accepted; empty, malformed, oversized and unsupported files rejected with clear messages; no rows silently dropped; unit and API tests for both cases.

### Milestone 4 — Business Intelligence Engine (done 2026-12-04)

Deterministic revenue, cost, gross profit and gross margin in the Python backend, with documented formulas and behaviour for zero revenue, missing values and duplicate order identifiers. Pandas and NumPy only when justified.

Acceptance: formulas match their documentation; zero revenue gives an unavailable margin, not infinity; results are reproducible and tested.

Done: `POST /api/v1/datasets/analyze` with optional date and category filters, pure Python `Decimal` (no pandas), formulas in `docs/METRICS.md`, 25 new tests.

### Milestone 5 — Interactive Dashboard (done 2026-12-04)

KPI cards, revenue trend, category and profitability views, date and category filters, loading, empty and error states.

Acceptance: the dashboard shows backend results only; filters change the figures correctly; no chart is drawn from missing data.

Done: dashboard on `/upload` after validation. KPI cards, monthly revenue line (breaks at months with no rows), revenue and margin by category, revenue by region, a table view per chart. Date and category filters are sent to the backend. Loading, empty and error states (with retry). Charts are hand-written SVG/HTML, no chart library. Money is formatted from the backend strings without floats. Browser verified at 390 and 1440 px; figures cross-checked with an independent Python sum. No frontend tests yet.

### Milestone 6 — Explainable Insights (done 2026-12-04)

Rule-based findings computed from validated aggregates, each with evidence, baseline, filters and limitations. AI explanations only if justified, grounded in computed metrics, with a non-AI fallback.

Done: six rules (month change, concentration, lowest margin, loss making, excluded rows, short history) with limitations, attached to the analyze answer and shown below the KPIs. No LLM. Thresholds in `docs/METRICS.md`, "Insights".

### Milestone 7 — Reporting and Export (done 2026-12-04)

Downloadable summary of the filtered analysis, with spreadsheet formula injection protection and tests.

Done: `POST /api/v1/datasets/export` returns the filtered analysis (metadata, summary, month/category/region tables, insights, notices) as a UTF-8 CSV report; text from the upload is escaped against formula injection, computed figures are not. "Download summary (CSV)" button on the dashboard exports exactly the filters on screen. CSV only (no new dependency); spec in `docs/METRICS.md`, "Export". 20 new pytest, 2 new vitest. Browser verified.

### Milestone 8 — Persistence and Security (done 2026-12-05)

Evaluate PostgreSQL where persistence is justified; authentication and authorisation before any private data is stored; retention and deletion rules; secure configuration; security review.

Done: persistence evaluated and **not** justified yet (no feature needs stored data); the app stays stateless and any future storage must ship with auth, retention and delete (`docs/SECURITY.md`). Security headers on API and web app (CSP), per-IP rate limit on dataset routes, request body cap that also covers chunked uploads (found in the security review), production refuses non-HTTPS CORS origins. pip-audit and npm audit clean.

### Milestone 9 — Quality Assurance (done 2026-12-05)

Unit, integration, end-to-end, accessibility, responsive, performance and security testing. Includes automated browser checks of the landing (act boundaries, reduced motion, themes), and GitHub Actions running lint, type checks and tests.

Done: Playwright + axe end-to-end tests at 1440 and 390 px, pytest coverage floor 90 %, GitHub Actions CI (backend, frontend, end-to-end). See `docs/QA.md`.

### Milestone 10 — Production Readiness (done 2026-12-09)

Documentation, production configuration, monitoring, deployment instructions, public demo with synthetic data, case study. **Any public deployment needs the owner's explicit authorisation.**

Done: live at https://nexus-bi-alpha.vercel.app (Vercel) with the API on Render; release checks, rollback and monitoring in `docs/DEPLOYMENT.md`; uptime workflow; `docs/CASE_STUDY.md`. Live Lighthouse mobile: performance 96–100, LCP 1.3–1.7 s, CLS 0.

### Milestone 11 — Generic Datasets and Ask (done 2026-12-09)

Any CSV or XLSX, not only sales: column profiling, roles, metrics per type, and questions in plain language.

Done: `/profile` and `/explore` (types, roles, quality warnings, Spearman / Cramér's V, group comparisons, rule-based insights, filters), explorer UI with cross-filters, Ask (`/query`: rule parser for en/es/fr plus a guided builder, no LLM, `docs/ASK.md`). Deployed v0.5.0.

### Milestone 12 — App Languages and Explorer Export (done 2026-12-10)

Whole app in en, es and fr with locale-aware numbers and dates; explorer CSV export; deferred minors.

Done: app dictionaries (`frontend/src/lib/i18n/app/`), German removed, formatting without float rounding, `POST /api/v1/datasets/explore/export` (v0.6.0), Ask answer kept across pages, failed type change restores the last good types, completeness "—" with no rows, httpx deprecation warning filtered. Verified by `e2e/i18n.spec.ts`. Deployed 2026-12-10 (v0.6.0).

### Milestone 13 — New Identity: Nodux Studio (done 2026-12-10)

The product is renamed from NEXUS BI (a crowded name) to **Nodux Studio**: *nodus*, Latin for knot or node, the point where data is tied together. Logo "Eslabón" (two interlocked rings), favicon, Apple icon and share image; landing cut-out NODUX (zoom into the middle D); copy in en/es/fr; sample and download file names `nodux-*`; stored theme and language migrated from the old keys; backend names and v0.7.0. Kept on purpose: `NEXUS_*` env prefix, Render service name, dated specs and plans. Spec: `docs/superpowers/specs/2026-12-10-m13-nodux-identity-design.md`.

### Next (planned)

- **M14 — Creative dashboard**: an automatic dashboard per file that the user can rearrange, extend (KPIs, chart types, pinned Ask answers) and that "speaks" (titles that state what each chart shows). Saved in the browser until M15. **M14a done 2026-12-10**: the backend dashboard pack (`POST /api/v1/datasets/dashboard`, v0.8.0, see `docs/METRICS.md` "Dashboard pack"). **M14b done 2026-12-10**: the Dashboard page is the first explorer page (living headline, KPIs, finding blocks with cross-filter, time brush, drill-down, "Why?", editing, undo/redo, remembered per file; see `docs/METRICS.md` "Dashboard UI"). **M14c done 2026-12-10**: power tools (Ctrl+K palette, notes, zoom, PNG/PDF export, what-if simulator, presentation, Ask dock with pinned answers, added blocks; `docs/METRICS.md` "Power tools"). M14 done.
- **M15 — CV ready** (owner decided 2026-12-10: no accounts, no server storage): first visit perfect, robust on messy real files, README demo. Design `docs/superpowers/specs/2026-12-10-m15-cv-ready-design.md`. **M15a done 2026-12-10**: speed and table cache (calamine XLSX reader, faster candidate scoring, RAM-only table cache with random tokens, v0.9.0; `docs/SECURITY.md` "Short-lived processing cache"). **M15b done 2026-12-14**: findings and messy files (title/total rows, empty columns, coded notices in en/es/fr, derived columns left out of the findings, weak dimensions last, typed tables cached per token, messy synthetic sample, v0.10.0; `docs/METRICS.md` "Derived columns"). Live 2026-12-14: `/explore` with a token 1.2-2.0 s; first `/profile` of a messy 4000 x 40 workbook 9.2 s on Render free (target 8 s missed, `docs/DEPLOYMENT.md` "M15b timings"). **Cleanup done 2026-12-14**: settings read `NODUX_*` (old `NEXUS_*` still read as a fallback), roadmap renamed `ROADMAP.md`, first spec moved to `docs/ORIGINAL_SPEC.md`, old review and hero docs deleted, `components/sales` (sales dashboard) and `components/dashboard` (generated dashboard), `ARCHITECTURE.md` rewritten. **M15c S1-S2 done 2026-12-14**: faster loading and typing (golden fixtures prove identical output), pinned public samples sent by id (`sample` form field, v0.11.0), sample cards above the upload, a sample opens on the Dashboard. **M15c S3 2026-12-15**: README "Try it in 30 seconds" with a demo GIF (`docs/media/demo.gif`, `frontend/scripts/record-demo.mjs`); live checks on v0.11.0 (`docs/DEPLOYMENT.md` "M15c timings"): own-file `/profile` messy 5.8 s and ADEME 4.1 s (targets met), survey sample click to Dashboard about 1 s (met), messy sample click about 7 s (missed: memo missed on the default sheet name). Fix v0.11.1 (default answers memoised and warmed at startup). v0.11.1 deployed 2026-12-15: messy sample click to Dashboard 0.6-1.7 s (met). **M15c done 2026-12-15.**
- **M16 — Truthful front door** (designed 2026-12-15, `docs/superpowers/specs/2026-12-15-m16-front-door-design.md`): landing copy in en/es/fr matches the current product, landing figures generated from the engine on the samples (test keeps them equal), no "Sign in", deep link `/upload?sample=<id>` from the landing, case study rewritten, Lighthouse on `/upload`, v0.12.0. **Done 2026-12-15**: local Lighthouse mobile `/` 97-99, `/upload` 99; live v0.12.0 checks passed (landing en/es/fr answer = live Ask, deep link 1.4 s, Lighthouse mobile live `/` and `/upload` 96-98, others 100, 0 console errors). 
- **M17 — Join two files** (designed 2026-12-15, `docs/superpowers/specs/2026-12-15-m17-join-design.md`): "Add columns from another file" on the profile page. Left join on one key (unique lookup key after strip/casefold/"7.0"->"7"), suggested key pairs, banner with matched/unmatched rows and Undo join, joined table = new cache entry usable on every page, synthetic countries lookup sample, v0.13.0. **Done 2026-12-24** (700 pytest, 521 Vitest, 134 E2E + 2 skipped; live v0.13.0: 559/600 = Python, add columns to banner under 1.4 s, Lighthouse mobile live `/upload` 97-98, `docs/DEPLOYMENT.md` "M17 timings").
- **M18 — Choose the Dashboard dimensions** (designed 2026-12-24, `docs/superpowers/specs/2026-12-24-m18-choose-dimensions-design.md`): "Dimensions" dialog and Ctrl+K commands pick the key columns, Python rebuilds the pack (`keys` form field, `key_options`), the choice is remembered per file, a hint offers the joined columns, the join error names the repeated keys, v0.14.0. **Done 2026-12-24** (725 pytest, 558 Vitest, 148 E2E + 2 skipped; live v0.14.0: region counts = Python, a new choice shows in under 1.5 s, Lighthouse mobile live `/upload` 100, `docs/DEPLOYMENT.md` "M18 timings").
- **M19 — Share a Dashboard view by link** (designed 2026-12-24, `docs/superpowers/specs/2026-12-24-m19-share-view-design.md`): a Share button gives a link that holds the view (layout, filters, dimensions, notes, pins) in the URL fragment, never the rows; it opens on a sample or on the same file, and the recipient's own dashboard stays untouched. Also the three M18 minors (save on leave, inert page behind dialogs, share ranks). Web app only, no API change. **Done 2026-12-25** (725 pytest, 601 Vitest, 176 E2E + 2 skipped; live checks passed and the README has a shared link, `docs/DEPLOYMENT.md` "M19 release checks"; Lighthouse mobile live `/upload` 94 at the median against a target of 95, same as M18 side by side).
- **M20 — Calculated columns** (designed 2026-12-25, `docs/superpowers/specs/2026-12-25-m20-calculated-columns-design.md`): the visitor adds columns computed by Python (a formula such as `quantity * unit_price`, a part of a date, number ranges); they work on every generic page, come first on the Dashboard, are remembered per file and travel in shared links. v0.15.0. **Done 2026-12-27** (880 pytest, 669 Vitest, 198 E2E + 2 skipped; live: figures = plain Python, a new column shows in 1.9 s at the median, Lighthouse mobile live `/upload` 97; `docs/DEPLOYMENT.md` "M20 release checks" and "M20 timings").
- **M21 — Choose the Dashboard measures** (designed 2026-12-27, `docs/superpowers/specs/2026-12-27-m21-choose-measures-design.md`): the Dashboard measures 6 number columns at most and says nothing about the rest (17 of 23 left out on the Messy Excel sample). A "Measures" dialog and Ctrl+K commands choose them, Python rebuilds the pack, the choice is remembered and shared, and a file with a remembered choice opens with one Dashboard request. v0.16.0. **Done 2026-12-27** (905 pytest, 690 Vitest, 224 E2E + 2 skipped; live: figures = plain Python, a new choice shows in 0.9 s on the survey sample, a new calculated column in 1.4 s, Lighthouse mobile live `/upload` 100; `docs/DEPLOYMENT.md` "M21 release checks" and "M21 timings").
- **M22 — Read real files right** (designed 2026-12-27, `docs/superpowers/specs/2026-12-27-m22-read-real-files-design.md`): 12 public datasets and typical exports showed averages of postal codes and years, and timestamps read as identifiers. New rules read dates, years, months, codes, repeated names and no-answer words after the existing ones, so the samples keep every figure; each leaves a note on the column. `.tsv`, `.txt`, `.xlsm` and UTF-16 open. v0.17.0. **Done 2026-12-27** (1128 pytest, 699 Vitest, 240 E2E + 2 skipped; live: figures = plain Python, a form export reaches the Dashboard in 1.7 s; first read of the Messy workbook 7.4 s, target 5.8 s missed though the code is as fast as before, `docs/DEPLOYMENT.md` "M22 timings").
- **M23 — Ask answers the question that was asked** (designed 2026-12-27, `docs/superpowers/specs/2026-12-27-m23-ask-design.md`): of 100 plain questions Ask answered 12 as meant, and over all 133 in the list it gave 36 a figure for another question, because it skipped words it did not know ("without Germany" gave the average of Germany). No word is skipped any more; excluding words, dates in words, ranks, counts of different values, and names in part or in another of the three languages are understood, and each assumption is shown on the answer. v0.18.0. **Done 2026-12-28**, live and checked (`docs/DEPLOYMENT.md` "M23 release checks").
- **M24 — Percentages in Ask** (designed 2026-12-28, `docs/superpowers/specs/2026-12-28-m24-percentages-design.md`): "what percentage of respondents use the app?" and 115 other plain questions about shares all open the builder, which has no percentage either. A percentage becomes a kind of query that Python computes and shows with its two numbers ("35 of the 73 rows"), read in three languages, made in the builder, and kept in pins and shared links. The list of 46 questions held back while it was written: 44 as expected, none wrong. v0.19.0. **Done 2026-12-29**, live and checked (`docs/DEPLOYMENT.md` "M24 release checks").
- **M25 — Comparisons in Ask** (designed 2026-12-29, `docs/superpowers/specs/2026-12-29-m25-comparisons-design.md`): two periods or two groups side by side, with the difference and, for what adds up, the change in percent ("quantity in December 2025 vs November 2025", "which category grew the most in quantity"). Today Ask answers none of them as meant, and "compare nps of women and men" gives one average of both together. The answer says when a period is only partly in the file. Also: the builder no longer drops a condition without a value in silence. v0.20.0. **Planned**: `docs/superpowers/plans/2026-12-29-m25-comparisons.md`.

## Reasoning for the adjustments

1. **The capabilities section moves into Milestone 1.** The home page call to action points to `#capabilities`, which does not exist. Leaving a dead link on the home page is a defect, and the section is small. The other landing sections (problem, transformation, closing) are **not** scheduled before Milestone 5: they add no product value yet. They can be built inside Milestone 10, or earlier if the owner asks.
2. **The frontend to backend connection moves into Milestone 2.** It was the first milestone of the original plan and was never finished while the visual work took priority. It is a prerequisite for every data milestone, so it opens the functional work.
3. **Order otherwise unchanged.** Milestones 3 to 10 follow the protocol, because each depends on the previous one (validated data before calculations, calculations before the dashboard).

## Stopping points

Work stops at the end of each milestone for review, and always before: pushing to GitHub, a public deployment, paid services, external services needing credentials, destructive operations, or a change of product direction.
