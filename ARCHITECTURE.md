# Nodux Studio — Architecture

> Describes what exists today. See [ROADMAP.md](ROADMAP.md) for milestones and what comes next.
> Last verified: 2026-12-14 (v0.11.0).

## Overview

A modular monolith with two applications in one repository. There are no accounts and no database: a file is read in memory, held for a short time in a RAM cache, and never written to disk (see [docs/SECURITY.md](docs/SECURITY.md)).

```text
Browser
  |
  v
frontend/   Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4   -> Vercel
  |
  |  HTTPS, multipart forms (file or table_token), JSON answers
  v
backend/    FastAPI, Pydantic, pandas, python-calamine (Python 3.15)       -> Render
```

| Part | State |
|---|---|
| Frontend | Landing `/` (scroll-driven, four acts) and `/upload` (upload, column profile, explorer with Dashboard, Columns, Relationships, Trends and Ask pages, sales dashboard). Light and dark themes; English, Spanish and French. |
| Backend | Health, sales validation/analysis/export, generic profile/explore/dashboard/query/export for any CSV or XLSX, in-memory table cache. |
| Database | None, by decision (no accounts, no server storage). |
| Tests | `pytest` (coverage floor 90 %), Vitest, Playwright E2E with axe. Details: [docs/QA.md](docs/QA.md). |
| CI | GitHub Actions: backend, frontend and E2E jobs on every push; an uptime check every 10 minutes. |

## Frontend structure

```text
frontend/src/
├── app/
│   ├── layout.tsx          fonts, metadata, skip link, BOOT_SCRIPT and LANDING_MODE_SCRIPT
│   ├── globals.css         theme tokens, header, glass recipe (Tailwind 4 @theme)
│   ├── page.tsx            home page: <Landing />
│   └── upload/page.tsx     upload workspace
├── components/
│   ├── brand/              NoduxLogo
│   ├── landing/            the landing (see below)
│   ├── layout/             SiteHeader, LanguageMenu, ThemeToggle, SiteFooter, BackendStatus
│   ├── upload/             UploadWorkspace, ProfileView (sheet picker, type overrides), SalesWorkspace, ValidationReport,
│   │                       join and shared-link cards
│   ├── explorer/           Explorer shell, pages/ (Overview, Columns, Relationships, Trends, Ask), charts/, ask/
│   ├── dashboard/          the generated dashboard: DashboardPage, KPIs, blocks, filters, drill, notes,
│   │                       simulator, command palette, dimensions, measures, sharing, presentation, Ask dock, charts/
│   └── sales/              the sales dashboard (KpiGrid, TrendChart, BarList, GroupTable, insights, CSV export)
└── lib/
    ├── api/                typed backend client (types mirror backend schemas), table tokens
    ├── pack/               exact decimal maths on the dashboard pack (BigInt): cube, findings, drivers, simulate
    ├── dashboard/          dashboard state (reducer, undo/redo, local storage), drill, brush, palette, PNG export
    ├── share/              a Dashboard view in a link: token, limits, file fingerprint (M19)
    ├── calculated/         calculated columns: definitions, memory per file, form text; no maths (M20)
    ├── explore/            explorer text, filters, chart geometry, samples
    ├── ask/                guided query builder, example questions, answer titles, what the parser assumed
    ├── insights/           sales insight sentences
    ├── i18n/               landing dictionaries, locale rules; app/ = app dictionaries and useAppText
    ├── theme.ts, useTheme.ts, landingMode.ts, securityHeaders.ts, format.ts, motion.ts
    └── ...
```

Server components are the default. The landing, the header controls and everything under `/upload` are client components.

## Themes and languages

`<html data-theme>` (`dark` or `light`) and `<html lang>` are set by an inline script (`BOOT_SCRIPT`) before the first paint: a valid stored choice wins, otherwise the system preference, otherwise dark and English. Stored keys are `nodux-theme` and `nodux-locale` (old `nexus-*` keys are migrated). React reads both attributes with `useSyncExternalStore`, so there is no flash and no context provider. Numbers and dates are formatted per locale in `lib/format.ts`; English output is the reference. French uses a narrow no-break space before `? ! :` and `%`.

## Landing page

`src/components/landing/`: `Landing.tsx` picks the mode, `LandingStage.tsx` holds the four acts, `frame.ts` (pure, unit tested) computes every layer for a scroll position, `useScrollEngine.ts` runs one `requestAnimationFrame` loop that writes only transform and opacity, `word-mask.ts` finds the zoom point inside the NODUX word, `Slabs.tsx` + `slabs-gl/` draw the layered slabs with our own WebGL2 scene (poster image when the GPU is slow or software-rendered). `LANDING_MODE_SCRIPT` marks the page before paint as static (reduced motion), touch (CSS scroll-driven animations, `DashPreview.tsx`) or desktop (JS engine).

## Backend

```text
backend/app/
├── main.py                 create_app(settings): middleware, error handlers, routers
├── core/
│   ├── config.py           Settings (NODUX_* env vars, NEXUS_* still read as a fallback), validated at startup
│   ├── errors.py           one error format; no stack traces in responses
│   └── security.py         security headers, rate limit per client IP, body size limit
├── api/                    health.py, datasets.py (all dataset routes)
├── schemas/                Pydantic request and response models (the API contract)
└── services/
    ├── csv_validation, dataset_schema, metrics, insights, report    sales path (M3-M7)
    ├── tabular, xlsx_parts, messy, typing_rules, date_reader, derivedloading and typing any CSV/XLSX
    ├── profiling, explore, explore_insights, filters, explore_report generic explorer
    ├── dashboard_candidates, dashboard_cube, dashboard_pack, pack_numbers   dashboard pack
    ├── ask_parser, ask_query                                         Ask (rule parser, no LLM)
    ├── ask_words, ask_names, ask_time                                its keywords, names in three languages, dates in words (M23)
    ├── ask_share                                                     which rows are the part and which the whole of a percentage (M24)
    ├── calculated, formula                                           columns the visitor adds, formula parser (M20)
    ├── join                                                          lookup join of two held tables, key suggestions (M17)
    ├── table_cache                                                   RAM cache of loaded and typed tables, and joined tables
    └── samples                                                       the public samples (3 cards + the countries lookup), parsed once per process (app/samples/)
```

Routes (prefix `/api/v1`): `GET /health`; sales `POST /datasets/{validate,analyze,export}`; generic `POST /datasets/{profile,explore,dashboard,query,explore/export}` (file, `table_token` or `sample` id; all take `calculated`, the visitor's own columns; `dashboard` also takes `keys`, the key columns the person chose, and `measures`, the number columns to measure); `POST /datasets/table/forget`; join `POST /datasets/join/keys` and `POST /datasets/join` (each side a `table_token` or `sample`, no files; the joined table is a new cache entry with its own token, used by every generic route).

- Middleware order: security headers > CORS > rate limit > body size.
- CORS: only the listed origins, `GET` and `POST`, no credentials. Production refuses non-`https` origins.
- Errors: `{"error": {"code": "<machine_code>", "message": "<text>", "details": [...] | null}}`. The frontend translates by `code`.
- `/docs` and `/openapi.json` are disabled when `NODUX_ENVIRONMENT=production`.
- API contract: the Pydantic models in `app/schemas/` are the source; `frontend/src/lib/api/types.ts` and `*Types.ts` mirror them by hand and check the shape at runtime. Change both together.
- Dependencies are pinned in `requirements.txt` (runtime) and `requirements-dev.txt` (tests).

## Numbers

Every business number is computed in Python with exact arithmetic (`Decimal`, scaled integers) and sent as decimal strings. The dashboard pack is an exact cube of sums and counts; the browser may only combine those parts (add, divide) with BigInt, and parity fixtures (`frontend/src/lib/pack/__fixtures__/packs.json`, from `backend/scripts/make_pack_fixtures.py`) prove browser == Python. No metric comes from an AI model. Formulas and thresholds: [docs/METRICS.md](docs/METRICS.md). Ask grammar: [docs/ASK.md](docs/ASK.md).

## Decisions record

| Decision | Where |
|---|---|
| Modular monolith, no microservices | [docs/ORIGINAL_SPEC.md](docs/ORIGINAL_SPEC.md) |
| Landing "Sky + Layers", no GSAP or Lenis, one rAF loop | `docs/superpowers/specs/2026-12-04-landing-sky-layers-design.md` |
| No persistence, no accounts | [docs/SECURITY.md](docs/SECURITY.md) |
| Generic datasets, explorer, Ask without LLM | `docs/superpowers/specs/2026-12-09-m11-generic-datasets-design.md` |
| Ask uses every word or opens the builder | `docs/superpowers/specs/2026-12-27-m23-ask-design.md` |
| Dashboard pack: Python computes, browser combines | `docs/superpowers/specs/2026-12-10-m14-creative-dashboard-design.md` |
| In-memory table cache with a random token | `docs/superpowers/specs/2026-12-10-m15-cv-ready-design.md` |
| A shared view travels in the link, not on a server | `docs/superpowers/specs/2026-12-24-m19-share-view-design.md` |
| Calculated columns: sent with each request, own parser, no `eval` | `docs/superpowers/specs/2026-12-25-m20-calculated-columns-design.md` |
| Hosting: Vercel + Render free | [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) |
