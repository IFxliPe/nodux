# Nodux Studio — Architecture

> Describes what exists today. Planned parts are marked **Planned**. See `NEXUS_BI_ROADMAP.md` for the plan.
> Last verified: 2026-11-30.

## Overview

A modular monolith with two applications in one repository.

```text
Browser
  |
  v
frontend/   Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4
  |
  |  HTTP (Planned: the frontend does not call the backend yet)
  v
backend/    FastAPI, Pydantic (Python 3.15 virtual environment in backend/.venv)
```

| Part | State |
|---|---|
| Frontend | Landing page `/` (scroll-driven, four acts), `/upload` (validation and dashboard). Light and dark themes, four languages. |
| Backend | One endpoint: `GET /api/v1/health`. Settings from environment, narrow CORS, consistent error format, `pytest` tests. |
| Database | **Planned.** None is needed yet. |
| Automated tests | Backend: `pytest`. Frontend: Vitest for pure modules (`npm.cmd test`). |
| CI | **Planned.** |

## Frontend structure

```text
frontend/src/
├── app/
│   ├── layout.tsx          fonts (Inter Tight, Big Shoulders), metadata, skip link, BOOT_SCRIPT
│   ├── globals.css         theme tokens, header, glass recipe (Tailwind 4 @theme)
│   ├── page.tsx            home page: <Landing />
│   └── upload/page.tsx     CSV upload, validation report, dashboard
├── components/
│   ├── landing/            the landing (see below)
│   ├── layout/             SiteHeader, LanguageMenu, ThemeToggle, SiteFooter, BackendStatus
│   ├── upload/             UploadWorkspace, ValidationReport
│   └── dashboard/          Dashboard, KpiGrid, TrendChart, BarList, GroupTable
└── lib/
    ├── api/                typed backend client (types mirror backend schemas)
    ├── i18n/               dictionaries es/en/fr/de, locale rules, useLocale
    ├── theme.ts            theme rules + BOOT_SCRIPT (sets data-theme and lang before paint)
    ├── useTheme.ts         theme hook (useSyncExternalStore on <html data-theme>)
    ├── motion.ts           clamp, range, easing, lerp
    └── format.ts           string-only decimal formatting
```

Server components are the default. Client components: the landing, the header controls, the upload workspace and dashboard, `BackendStatus`.

## Themes and languages

`<html data-theme>` (`dark` or `light`) and `<html lang>` are set by an inline script (`BOOT_SCRIPT`) before the first paint: a valid stored choice wins, otherwise the system preference (`prefers-color-scheme`, `navigator.languages`), otherwise dark and English. React reads both attributes with `useSyncExternalStore`, so there is no flash and no context provider. Colours are CSS variables in `globals.css` mapped to Tailwind tokens (`bg-page`, `text-fg`, `border-line`, ...). French text uses a narrow no-break space (U+202F) before `? ! :` and `%`; a unit test checks it.

## Landing page

`src/components/landing/`

| File | Role |
|---|---|
| `Landing.tsx` | Client entry. Static layout when the visitor prefers reduced motion; otherwise starts the scroll engine. |
| `LandingStage.tsx` | Markup of the four acts (`act-word`, `act-ask`, `act-layers`, `act-start`) and `StageRefs`, the elements the engine moves. |
| `frame.ts` | Pure `computeFrame(p, view, pointer, zoomNeed)`: every layer's opacity, transform and flags for scroll progress `p`. Unit tested. |
| `useScrollEngine.ts` | One `requestAnimationFrame` loop that runs only when scroll, pointer, size or theme changed. Writes only transform, opacity, visibility and pointer-events. Draws the NODUX cover on a canvas, loads the slabs video near act 3 and pauses it when hidden. |
| `word-mask.ts` | Pure geometry: deepest point of the zoom glyph (the middle D) (distance transform) and the zoom needed for that stroke to cover the screen. Unit tested. |
| `AskDemo.tsx` | The example AI prompt: types the question, then shows a synthetic answer card. Resets when the act leaves. |
| `assets.ts` | Cloud photos (Unsplash licence, `public/landing/`) and the slabs video URLs. |
| `landing.css` | Resting states, mobile layout (max-width 820px) and the static (reduced-motion) layout. |

The page is 540vh tall; the stage is fixed and `contain: strict`. Keyboard focus on a control inside a hidden act scrolls to that act; nav links (`#act-*`) scroll to where their act is fully shown.

**Dev only:** the slabs video and its poster are third-party (motionsites.ai CDN). They must be replaced with our own video before production (Milestone 10). The URLs live only in `assets.ts`.

## Backend

```text
backend/
├── app/
│   ├── main.py             create_app(settings): CORS, error handlers, routers
│   ├── core/config.py      Settings (pydantic-settings, NEXUS_* env vars), validated at startup
│   ├── core/errors.py      one error format for every error; no stack traces in responses
│   ├── api/health.py       GET /api/v1/health
│   └── schemas/            response models (health, errors)
└── tests/                  pytest + FastAPI TestClient
```

- Settings: `NEXUS_ENVIRONMENT`, `NEXUS_CORS_ORIGINS` (comma-separated, explicit origins only, no `*`), `NEXUS_API_PREFIX`. See `backend/.env.example`. An invalid value stops startup.
- CORS: only the listed origins, methods `GET` and `POST`, header `Content-Type`, no credentials. A preflight from another origin gets `400`; a simple request gets no `Access-Control-Allow-Origin`, so the browser blocks it.
- Errors: `{"error": {"code": "<machine_code>", "message": "<text>", "details": [{"field", "message"}] | null}}`.
- `/docs` and `/openapi.json` are disabled when `NEXUS_ENVIRONMENT=production`.
- API contract: Pydantic models in `app/schemas/` are the source; `frontend/src/lib/api/types.ts` mirrors them by hand and checks the shape at runtime. Change both together.
- Dependencies are pinned in `requirements.txt` (runtime) and `requirements-dev.txt` (tests).

The frontend calls the backend directly from the browser at `NEXT_PUBLIC_API_BASE_URL` (default `http://localhost:8000`, inlined at build time; see `frontend/.env.example`).

## Security notes

- No secrets in the repository. `.env` files are ignored by Git; `.env.example` will list variable names only (Planned).
- CSV uploads (`POST /api/v1/datasets/validate`) are validated in memory and never stored: size limit checked on `Content-Length` and on the bytes read (5 MB default), row and column limits, `.csv` only, binary and UTF-16 files rejected, UTF-8 with Windows-1252 fallback, strict CSV parsing with safe error messages. Cell values are never evaluated; values that look like spreadsheet formulas are reported as warnings. Every data row is counted as valid or invalid; none is dropped silently. Limits: `NEXUS_UPLOAD_MAX_*` in `backend/.env.example`.
- Business figures (`POST /api/v1/datasets/analyze`) are computed only in the backend (`app/services/metrics.py`) with `Decimal` arithmetic and sent as decimal strings. Rows with errors are excluded and counted. Formulas and edge cases: `docs/METRICS.md`.
- Known limit: a request without `Content-Length` (chunked) is spooled by the multipart parser before the size check. A reverse proxy body limit is needed in production (Milestone 10).
- Persistence is Planned (Milestone 8).
- The `/lab` routes answer 404 in production builds.

## Decisions record

| Decision | Where |
|---|---|
| Modular monolith, no microservices | `NEXUS_BI_MASTER.md` |
| Landing "Sky + Layers" replaces the sphere hero; no GSAP or Lenis, one rAF loop | `docs/superpowers/specs/2026-12-04-landing-sky-layers-design.md` |
