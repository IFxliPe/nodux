# Nodux Studio

**Drop in a spreadsheet, get a dashboard you can question.**

Nodux Studio reads any CSV or Excel table, works out what each column is, and builds an interactive dashboard on its own: key figures, the findings worth a look, and charts you can click to filter. You can then ask questions about the file in English, Spanish or French. Python computes every number; the browser only adds and divides parts that Python already computed, and nothing is invented by an AI model. Files are never saved: they stay in server memory while you work. (Formerly NEXUS BI, renamed in M13.)

## Try it in 30 seconds

Live: <https://nodux-studio.vercel.app/upload>

1. Open `/upload`.
2. Click **Try Customer survey** (a synthetic file). The Dashboard opens.
3. Click a bar to filter the whole dashboard, then open **Ask** and type a question such as "average satisfaction by country".

![Demo: the Customer survey sample opens on the Dashboard, a click on a bar filters it, and Ask answers "average satisfaction by country" with a bar chart.](docs/media/demo.gif)

The API runs on a free server: after a quiet hour the first request can take up to a minute.

> **Status:** working demo (v0.11.1). How it was built and what it does not do: [docs/CASE_STUDY.md](docs/CASE_STUDY.md).

## Implemented and planned

| | State |
|---|---|
| Landing page "Sky + Layers" (`/`: four scroll-driven acts, NODUX cut-out zoom, example AI prompt labelled synthetic; static sections with reduced motion) | Implemented |
| Light and dark themes (no flash on load) and three languages (en, es, fr) for the whole site: landing, upload, sales dashboard, explorer and Ask, with locale-aware numbers and dates | Implemented |
| Backend health endpoint `GET /api/v1/health` | Implemented |
| Backend settings from environment, narrow CORS, consistent error format | Implemented |
| Frontend to backend connection (live API status in the footer) | Implemented |
| CSV upload and validation (`/upload`, `POST /api/v1/datasets/validate`, column mapping, quality report, synthetic sample file) | Implemented |
| Metrics engine (`POST /api/v1/datasets/analyze`: revenue, cost, gross profit, gross margin, by month, category and region, with date and category filters; formulas in `docs/METRICS.md`) | Implemented |
| Interactive dashboard on `/upload` (KPI cards, monthly trend, category and region breakdowns, date and category filters, table views) | Implemented |
| Rule-based insights with evidence and limitations (in the analyze answer, shown below the KPIs) | Implemented |
| Report export (`POST /api/v1/datasets/export`: filtered summary as CSV, protected against spreadsheet formula injection; "Download summary" on the dashboard) | Implemented |
| Backend API tests (`pytest`) | Implemented |
| Frontend unit tests (Vitest: motion math, NODUX mask geometry, scroll frame, theme, i18n, API client) | Implemented |
| End-to-end and accessibility tests (Playwright + axe at 1440 and 390 px; see `docs/QA.md`) | Implemented |
| CI (GitHub Actions: tests, coverage, lint, types, build, audits, end-to-end) | Implemented |
| Deployment (Vercel + Render) and uptime check every 10 minutes (`.github/workflows/uptime.yml`; see `docs/DEPLOYMENT.md`) | Implemented |
| Generic engine for any CSV or XLSX (`POST /api/v1/datasets/profile`: column types, roles, quality warnings, sales detection; `POST /api/v1/datasets/explore`: overview, trend, Spearman / Cramér's V relationships, group comparisons, filters, rule-based insights; rules in `docs/METRICS.md`) | Implemented (backend) |
| Generic explorer on `/upload` for any CSV or XLSX (sheet picker, column profile with type changes, Dashboard / Columns / Relationships / Trends pages, cross-filter by clicking a category bar, table view for every chart; sales files can still open the sales dashboard) | Implemented |
| Ask (`POST /api/v1/datasets/query`: questions in English, Spanish or French turned into a structured query by a rule parser, computed by Python; unclear questions open a guided builder; no LLM; see `docs/ASK.md`) | Implemented |
| Explorer export (`POST /api/v1/datasets/explore/export`: the filtered explorer view as CSV with headers in en, es or fr, protected against formula injection; "Download this view (CSV)" in the explorer) | Implemented |
| Dashboard pack (`POST /api/v1/datasets/dashboard`: exact cube of counts and scaled sums over up to 4 key dimensions, ranked findings, automatic layout, KPIs; the browser only adds and divides its parts; rules in `docs/METRICS.md`) | Implemented (backend, M14a) |
| Short-lived processing cache (the generic endpoints answer a `table_token`; later calls send it instead of the file, an expired one is answered 410 and the web app resends the file once; `POST /api/v1/datasets/table/forget`; RAM only, 15 min idle / 2 h max, see `docs/SECURITY.md`) and faster XLSX reading (calamine) | Implemented (M15a, v0.9.0) |
| Messy real-life files and derived columns (title rows above the header, totals rows and empty unnamed columns removed with a translated notice; brackets of a measure and 1:1 code/label columns detected and left out of the findings; weak dimensions ranked last; French and Spanish id names; a third sample "Messy Excel", synthetic) | Implemented (M15b, v0.10.0) |
| First visit (three sample cards above the upload; a sample is sent by id, the server keeps the samples parsed in RAM, and it opens straight on the Dashboard; faster reading and typing of any file, proven identical by golden tests) | Implemented (M15c, v0.11.0) |
| Dashboard page, the first explorer page (a headline and summary that change with the filters, KPIs, six finding blocks; click a bar or a word to cross-filter, time brush, drill-down, "Why?" with exact drivers, tooltips, block menu, drag to reorder, undo/redo, layout remembered per file; all figures combined exactly from the pack) | Implemented (M14b) |
| Dashboard power tools (Ctrl+K palette, notes on bars and periods, zoom, PNG per block, PDF via print, what-if simulator, presentation mode, Ask dock with pinned answers, added blocks) | Implemented (M14c) |

Roadmap: [ROADMAP.md](ROADMAP.md). Architecture: [ARCHITECTURE.md](ARCHITECTURE.md).

## Technology

| Part | Technology |
|---|---|
| Frontend | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4 |
| Backend | Python, FastAPI, Pydantic, pydantic-settings |

## Run it locally

Developed and tested with Node.js 26, npm 11 and Python 3.15 on Windows. Other versions have not been tested. On Windows PowerShell, use `npm.cmd` instead of `npm` if scripts are blocked.

Frontend:

```powershell
cd frontend
npm.cmd install
npm.cmd run dev
```

Open `http://localhost:3000` (landing) and `http://localhost:3000/upload` (upload and dashboard). The footer of `/upload` shows the live backend status.

Optional: copy `frontend/.env.example` to `frontend/.env.local` to point at another backend URL.

Backend:

```powershell
cd backend
py -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload
```

Open `http://127.0.0.1:8000/api/v1/health` and `http://127.0.0.1:8000/docs`.

Settings come from `NODUX_*` environment variables (the old `NEXUS_*` names still work as a fallback) or `backend/.env` (see `backend/.env.example`). Invalid values stop the server at startup. Only the origins in `NODUX_CORS_ORIGINS` may call the API from a browser (default: `http://localhost:3000`, `http://127.0.0.1:3000`). Every error uses the format `{"error": {"code", "message", "details"}}`.

## Checks

```powershell
cd frontend
npm.cmd test
npm.cmd run typecheck
npm.cmd run lint
npm.cmd run build

cd ..\backend
.\.venv\Scripts\python.exe -m pytest --cov=app
```

End-to-end tests (Playwright) need a build made for the test backend port: see [docs/QA.md](docs/QA.md).

## Documentation

- [ROADMAP.md](ROADMAP.md): milestones, current state and what comes next.
- [docs/ORIGINAL_SPEC.md](docs/ORIGINAL_SPEC.md): the first product specification (historical; ROADMAP and ARCHITECTURE describe the product as built).
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md): production setup (Vercel + Render) and release checklist.
- [docs/superpowers/specs/2026-12-04-landing-sky-layers-design.md](docs/superpowers/specs/2026-12-04-landing-sky-layers-design.md): landing design.

## Data policy

Demonstration data will be synthetic and labelled as such. It does not represent any real company.
