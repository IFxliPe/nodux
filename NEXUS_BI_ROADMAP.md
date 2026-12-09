# NEXUS BI — Roadmap

> Last verified against the repository: 2026-11-30.
> This file separates what **exists** from what is **planned**. The repository is the source of truth; if this file and the code disagree, the code wins and this file must be fixed.

Status words used below:

- **Done**: implemented and checked as stated.
- **Partial**: some of it exists.
- **Planned**: nothing exists yet.

## Current state, verified

| Area | State | Evidence |
|---|---|---|
| Backend | **Partial (Milestone 2 done).** `GET /api/v1/health`, settings from `NEXUS_*` env vars validated at startup, narrow CORS, one error format, `.env.example`. No upload, validation or calculation yet. | `backend/app/`, 18 `pytest` tests pass |
| Frontend foundation | **Done.** Next.js 16, React 19, TypeScript (strict), Tailwind 4. Design tokens, Anybody and Geist fonts, light and dark surfaces. | `npm run lint` and `npm run build` pass |
| Frontend to backend connection | **Done (Milestone 2).** Typed client in `frontend/src/lib/api/`; the footer shows the live health answer, or offline with Retry. | Browser verified: online, offline, and a non-allowed origin blocked by CORS |
| Home page `/` | **Done (landing redesign, 2026-12-04).** "Sky + Layers": four scroll-driven acts, light/dark themes, four languages, static layout with reduced motion. Replaces the sphere hero, `/design` and `/lab`. | Browser verified at 390, 1440, 1887 and 2560 px, both themes, four languages |
| Automated tests | **Partial.** Backend `pytest` (81). Frontend Vitest for pure modules (32). No component or browser tests. | `backend/tests/`, `frontend/src/**/*.test.ts` |
| Continuous integration | **Planned.** | No `.github/workflows` |
| Git | Milestone 1 is pushed to `origin/main` (2026-11-30). Milestone 2 is pushed (2026-12-04). Each push needs the owner's authorisation. | `git status` |

Known technical debt:

- The landing's third-party slabs video was replaced by our own WebGL2 slabs scene in Milestone 10 (2026-12-09).
- No `.env.example`, no backend settings module.

## Milestones

The order follows the master protocol. Two adjustments are explained at the end of this file.

### Milestone 1 — Premium Visual Experience (done, awaiting review)

Goal: the home page shows the approved hybrid identity, led by the Intelligence Sphere, and the rejected first hero is gone.

Done: everything below. Evidence and results: `docs/reviews/milestone-1/MILESTONE_1_REVIEW.md`.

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

### Milestone 6 — Explainable Insights

Rule-based findings computed from validated aggregates, each with evidence, baseline, filters and limitations. AI explanations only if justified, grounded in computed metrics, with a non-AI fallback.

### Milestone 7 — Reporting and Export (done 2026-12-04)

Downloadable summary of the filtered analysis, with spreadsheet formula injection protection and tests.

Done: `POST /api/v1/datasets/export` returns the filtered analysis (metadata, summary, month/category/region tables, insights, notices) as a UTF-8 CSV report; text from the upload is escaped against formula injection, computed figures are not. "Download summary (CSV)" button on the dashboard exports exactly the filters on screen. CSV only (no new dependency); spec in `docs/METRICS.md`, "Export". 20 new pytest, 2 new vitest. Browser verified.

### Milestone 8 — Persistence and Security (done 2026-12-05)

Evaluate PostgreSQL where persistence is justified; authentication and authorisation before any private data is stored; retention and deletion rules; secure configuration; security review.

Done: persistence evaluated and **not** justified yet (no feature needs stored data); the app stays stateless and any future storage must ship with auth, retention and delete (`docs/SECURITY.md`). Security headers on API and web app (CSP), per-IP rate limit on dataset routes, request body cap that also covers chunked uploads (found in the security review), production refuses non-HTTPS CORS origins. pip-audit and npm audit clean.

### Milestone 9 — Quality Assurance

Unit, integration, end-to-end, accessibility, responsive, performance and security testing. Includes automated browser checks of the landing (act boundaries, reduced motion, themes), and GitHub Actions running lint, type checks and tests.

### Milestone 10 — Production Readiness

Documentation, production configuration, monitoring, deployment instructions, public demo with synthetic data, case study. **Any public deployment needs the owner's explicit authorisation.**

## Reasoning for the adjustments

1. **The capabilities section moves into Milestone 1.** The home page call to action points to `#capabilities`, which does not exist. Leaving a dead link on the home page is a defect, and the section is small. The other landing sections (problem, transformation, closing) are **not** scheduled before Milestone 5: they add no product value yet. They can be built inside Milestone 10, or earlier if the owner asks.
2. **The frontend to backend connection moves into Milestone 2.** It was the first milestone of the original plan and was never finished while the visual work took priority. It is a prerequisite for every data milestone, so it opens the functional work.
3. **Order otherwise unchanged.** Milestones 3 to 10 follow the protocol, because each depends on the previous one (validated data before calculations, calculations before the dashboard).

## Stopping points

Work stops at the end of each milestone for review, and always before: pushing to GitHub, a public deployment, paid services, external services needing credentials, destructive operations, or a change of product direction.
