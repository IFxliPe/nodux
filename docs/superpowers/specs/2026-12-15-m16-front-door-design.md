# M16 — Truthful front door (design)

Date: 2026-12-15. Status: decided by Claude under the owner rule of 2026-12-14 ("never ask, decide, record the calls, report after"). Calls are marked **Call:**.

## Why

M15 made the app itself CV ready: samples open in about 1 s, messy files load, the README has a 30-second tour. But the first things a recruiter or a student reads still describe the product as it was in M10:

- Landing (`frontend/src/lib/i18n/{en,es,fr}.ts`, landing section): "Drop a sales CSV", "Upload a CSV", "Dates, quantities and prices checked", "4 languages" (there are 3 since M12), "Computed in Python. The AI explains, never invents" (there is no AI model in the product), "Nothing is stored without your consent" (the rule is stronger: nothing is ever saved).
- The landing Ask demo shows an invented answer ("Home: 41.8% margin … 1,204 rows") and the touch-only dashboard preview shows invented bars (`DashPreview.tsx`: `BARS`, `48.2k`, `+12.4%`). They are labelled "Synthetic example", but the product's own rule is "Python computes every number, nothing is invented"; the landing is the one place that breaks it.
- Header: "Sign in — Coming soon". The owner decided on 2026-12-10: no accounts, ever (CV project). A button for a feature that will never come reads as unfinished.
- `docs/CASE_STUDY.md` "Limits" still says "Only retail sales CSV files", "CSV only", "English only". The case study is linked from the README status line.
- The landing calls to action go to `/upload`; a visitor still has to find and click a sample card. The README tour has three steps; the landing could make it one.

Success: every sentence on the landing, the header, the README and the case study is true for v0.12.0; every number shown on the landing comes from the real engine on a public sample and a test fails if they drift; one click from the landing opens a sample Dashboard.

## Goals

1. Landing copy (en/es/fr) describes the current product: any CSV or Excel file, automatic dashboard, Ask in three languages, messy files cleaned, files never saved, no AI model.
2. Landing figures are real: the Ask demo answer and the dashboard preview come from the engine on the synthetic samples, stored in a generated facts file, checked by a backend test (same pattern as `scripts/sync_samples.py` + `test_sample_files_match_frontend`).
3. Header without "Sign in". "Get started" keeps its anchor.
4. Deep link `/upload?sample=<id>` (`sales`, `survey`, `messy`) opens that sample straight on the Dashboard; landing calls to action use it.
5. `docs/CASE_STUDY.md` rewritten for v0.12.0 (what it does, how numbers stay exact, decisions, measured results, honest limits); README feature table tidied (rows marked "(backend)" that now have a UI, version).
6. Per-page metadata checked (`/` and `/upload` titles and descriptions in line with the new copy); Lighthouse mobile on `/upload` measured for the first time and recorded.

## Non-goals

- No new data features (joins, sharing, PDF), no LLM, no accounts, no storage.
- No visual redesign of the landing (acts, photos, WebGL slabs, NODUX zoom stay). Only text, the two demo components' data, and link targets change.
- README and case study stay in English (repository convention). Translating them is out of scope.

## Anti-goals (a failure even if it technically works)

- A landing figure that differs from what the app shows for the same sample and question.
- A landing Lighthouse regression (mobile perf must stay ≥ 95, LCP as today ±0.3 s): the facts file is static JSON imported at build time, no API call from the landing.
- A deep link that sends the visitor's own file anywhere, or that accepts an id outside the three samples.

## Approaches

| | What | Trade-off |
|---|---|---|
| A. Copy only | Fix the sentences, keep the invented demo figures | Cheapest; the landing keeps breaking the product's one rule (no invented numbers). |
| **B. Truthful front door (picked)** | Copy + demo figures generated from the engine + test + deep link + case study | Two sessions; the landing becomes evidence of the rule instead of an exception. |
| C. Live landing | The landing calls the API and renders a real mini dashboard | Real-time but a cold Render start (up to a minute) or the rate limit would break the first impression, and it adds network work before LCP. Rejected. |

**Call:** B. Why: the project's selling point for a CV is "exact numbers, nothing invented"; the front door should prove it, and static generated facts keep today's Lighthouse scores.

## Design

### Facts file

- `backend/scripts/make_landing_facts.py` writes `frontend/src/components/landing/facts.json`.
- Ask demo, per locale (en, es, fr): one question that the rule parser answers on the survey sample without the builder (the question uses the sample's real column names, because column names are not translated — see `docs/ASK.md`). Stored: the question text, the parser's answer title (en: backend sentence; es/fr: rebuilt by the frontend like `lib/ask/describe.ts`), the top 3 groups with their values as the API's decimal strings, the row count. **Call:** questions `average satisfaction by country` (en), `media de satisfaction por country` (es), `moyenne de satisfaction par country` (fr); the plan checks each against the parser and picks a documented example from `docs/ASK.md` instead if one needs the builder.
- Dashboard preview (touch-only act 4): retail sample, revenue per month for the last 6 complete months (the sample covers Jan–Dec 2025, so Jul–Dec 2025), the total of those 6 months and the change against the 6 months before (Jan–Jun 2025), computed by the existing metrics engine (`services/metrics.py`) as decimal strings.
- Backend test `test_landing_facts_match_engine` recomputes everything from the samples and compares with the committed JSON (fails with "run make_landing_facts.py").
- Frontend formats with `lib/format.ts` in the visitor's locale; the "Synthetic example" label stays and now reads "Real output on synthetic data" (en/es/fr).

### Landing copy

All three dictionaries change together (the unit test already checks equal keys). Rules for the new text: no "AI", no "sales CSV"; say "CSV or Excel"; "3 languages"; "files are never saved"; the layers act describes read → clean → explain (types, title rows, totals, formulas; findings with exact figures; Ask). Exact wording is the builder's, within these rules and the `humanizer` style (plain, no sales language).

### Header

Remove the sign-in element and its keys `signIn`, `signInSoon` (en/es/fr). Keep theme and language controls. E2E/axe for the header updated.

### Deep link

- `/upload?sample=survey` (and `sales`, `messy`): on first render the upload page starts the same flow as clicking that sample card (send `sample=<id>`, open the Dashboard). Unknown values are ignored (normal upload page). The parameter is removed from the URL after use (`history.replaceState`), so a reload shows the plain upload page and the back button does not loop.
- Landing: primary call to action "Try a sample" → `/upload?sample=survey`; secondary "Use your own file" → `/upload`. Header "Get started" keeps scrolling to act 4.
- Next.js 16: `useSearchParams` needs a Suspense boundary; the builder reads `frontend/AGENTS.md` first.

### Case study and README

- `docs/CASE_STUDY.md` sections: Problem; What it does (v0.12.0); How the numbers stay exact (Python computes, cube of exact counts and scaled sums, browser BigInt combine, parity fixtures); Decisions (no LLM, no accounts and no storage, RAM cache with random tokens, free hosting); Results (tests counts, coverage, Lighthouse, live timings from `docs/DEPLOYMENT.md`); Limits (5 MB / 50,000 rows / 200 columns, free-server cold start, rule-based Ask needs real column names, three languages, synthetic samples); Stack.
- README: table rows updated (no stale "(backend)" marks where a UI exists), version v0.12.0.

### Version and checks

- Backend `app_version` 0.12.0 (facts script and test only; no API change). Render deploy is still needed so the footer and health agree.
- Release checks in `docs/DEPLOYMENT.md` "M16 release checks": landing en/es/fr has no stale phrase (E2E scan for "sales CSV", "AI", "4 languages", "Sign in"); deep link opens the survey Dashboard on the live site; landing figures equal the app's for the same question; Lighthouse mobile `/` and `/upload` recorded.

## Sessions

- S1 (frontend + script): facts script + test, landing copy en/es/fr, AskDemo/DashPreview from facts, header, deep link, unit tests and E2E.
- S2: case study, README, metadata, Lighthouse `/` and `/upload`, version, merge, push; stop for the owner's Render deploy; live checks.

## Left to the builder

Exact copy within the rules above; how the facts JSON is shaped; whether the deep link lives in `UploadWorkspace` or the page component; E2E file split.

## Next after M16 (recorded, not designed)

M17 candidate: join two files on a shared key ("where your data ties together"): key detection, a join preview with match rates, then the normal dashboard on the joined table.
