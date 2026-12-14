> **Historical document.** This is the first specification of the project, written when it was called NEXUS BI (moved here from `NEXUS_BI_MASTER.md` on 2026-12-14). The product as built differs: no accounts or database (see `docs/SECURITY.md`), any CSV/XLSX instead of sales only, no LLM. For the current state read `ROADMAP.md` and `ARCHITECTURE.md`. File names inside this document are the old ones.

# NEXUS BI — MASTER DEVELOPMENT SPECIFICATION

> **Product:** NEXUS BI  
> **Tagline:** Turn business data into decisions.  
> **Type:** AI-assisted Business Intelligence web application  
> **Status:** Planned / MVP  
> **Owner:** Personal Engineering Portfolio  
> **Primary language:** English  
> **Developer level:** Beginner  
> **Available time:** 20 hours/week  
> **Target MVP:** 6 weeks after foundations  
> **Frontend:** Next.js + React + TypeScript  
> **Backend:** Python + FastAPI  
> **Database:** PostgreSQL  
> **Deployment:** Vercel (frontend) + managed Python hosting + managed PostgreSQL

---

# PART I — PRODUCT DEFINITION

## 1. Vision

NEXUS BI is a web application that helps a small business owner, analyst, or operations manager explore structured business data without needing to build spreadsheets and reports manually.

A user uploads a CSV dataset, receives clear validation feedback, explores key metrics and charts, and can generate a concise analytical report. An optional AI assistant explains findings using only computed metrics and available dataset context.

The product must be useful without AI. Deterministic calculations are the source of truth. AI is an optional explanation layer.

## 2. Problem Statement

Small teams often have business data spread across CSV exports and spreadsheets. Turning this data into useful decisions can require repetitive manual work and technical knowledge.

NEXUS BI aims to make the workflow simpler:

```text
Upload data
   -> Validate and preview
   -> Select or map columns
   -> Calculate metrics
   -> Explore dashboard
   -> Review analytical findings
   -> Export a report
```

## 3. Target Users

### Primary persona: Small business analyst / owner

- Has sales, orders, costs, or operations data in CSV format.
- Needs understandable KPIs and trends.
- Does not want to write SQL or Python.
- Wants to export findings for a meeting or report.

### Secondary persona: Engineering / business student

- Wants to explore datasets.
- Needs reproducible analysis.
- Wants to understand data quality and statistical assumptions.
- Uses the application as a learning and demonstration tool.

## 4. Product Principles

1. **Clarity over complexity:** users should understand what a metric means.
2. **Data before AI:** calculations must be deterministic and testable.
3. **Explainability:** every insight must show its evidence and assumptions.
4. **Privacy by design:** uploaded data is private to its owner.
5. **Honest analytics:** do not imply causation from correlation.
6. **Beginner maintainability:** use a modular monolith, not microservices.
7. **Progressive delivery:** build a reliable core before advanced AI features.

## 5. MVP Scope

### Must have

- CSV upload.
- File size and format validation.
- Dataset preview.
- Column detection and manual mapping.
- Data quality summary.
- Date, category, quantity, revenue, and cost handling where present.
- Core KPI calculations.
- Dashboard with charts.
- Filter by date and category where applicable.
- Export a report or processed summary.
- Clear loading, empty, and error states.
- Local development instructions.
- Automated tests.
- Deployed demonstration using synthetic data.

### Should have, after core MVP works

- Basic anomaly detection.
- Simple forecasting with a baseline.
- AI-generated explanation of already-computed findings.
- Saved analysis history for authenticated users.
- PDF report export.

### Out of scope for initial MVP

- Direct bank or ERP integrations.
- Real-time streaming analytics.
- Arbitrary SQL generation and execution by an LLM.
- Autonomous agents that modify business data.
- Multi-tenant enterprise billing.
- Complex data warehouse pipelines.
- Guaranteed forecasts or business recommendations.
- Uploading Excel workbooks with complex macros.
- Live integrations requiring paid API accounts.

## 6. Example Dataset

Create a synthetic retail sales CSV for development and demonstration.

Suggested columns:

| Column | Type | Example | Meaning |
|---|---|---|---|
| order_id | string | ORD-1001 | Unique order identifier |
| order_date | date | 2026-01-15 | Order date |
| product | string | Desk Lamp | Product name |
| category | string | Home | Product category |
| quantity | integer | 2 | Units sold |
| unit_price | decimal | 35.00 | Price per unit |
| unit_cost | decimal | 18.00 | Cost per unit |
| region | string | North | Sales region |

Derived fields:

- `revenue = quantity * unit_price`
- `cost = quantity * unit_cost`
- `gross_profit = revenue - cost`
- `gross_margin = gross_profit / revenue` when revenue is greater than zero.

Document assumptions. For example, the sample dataset represents order lines, not necessarily unique customer orders. Do not label row count as order count unless the calculation deduplicates `order_id`.

---

# PART II — FUNCTIONAL REQUIREMENTS

## 7. User Journey

### First-time visitor

1. Opens the NEXUS BI landing page.
2. Reads what the product does.
3. Opens the demo or starts an upload.
4. Selects a CSV file.
5. Sees file validation feedback.
6. Previews the data.
7. Confirms column mapping.
8. Opens the dashboard.
9. Filters the analysis.
10. Exports a report.

For the first local prototype, authentication may be omitted if the application is strictly local and uses synthetic data. Before public multi-user deployment or storage of user uploads, implement authentication and server-side authorization.

## 8. Functional Requirements

### FR-01 — Landing page

- Explain the product in plain English.
- Show a clear primary action.
- Include a demo dataset option.
- Link to documentation and project repository.
- Work on mobile and desktop.

### FR-02 — CSV upload

- Accept `.csv` only in the initial MVP.
- Enforce a configurable maximum file size (initial default: 10 MB).
- Validate file encoding and parseability.
- Reject empty files.
- Reject files with no usable header or rows.
- Never trust the filename or browser-provided MIME type alone.
- Display actionable validation messages.
- Do not execute macros, formulas, scripts, or embedded content.

### FR-03 — Data preview

- Display a limited preview, e.g. first 50 rows.
- Show row and column counts.
- Show detected column names and inferred types.
- Allow users to map required fields.
- Flag missing values and suspicious values.
- Do not silently discard rows.

### FR-04 — Data quality

Display:

- Missing values per column.
- Duplicate rows.
- Invalid dates.
- Non-numeric values in expected numeric columns.
- Negative values where they may be invalid.
- Number of valid and rejected rows.

For every transformation, make the behaviour visible and documented.

### FR-05 — KPI engine

Calculate only metrics supported by mapped columns.

Initial metrics:

- Total revenue.
- Total cost.
- Gross profit.
- Gross margin.
- Units sold.
- Number of rows.
- Number of unique order IDs, if an order ID exists.
- Average revenue per unique order, if appropriate.
- Revenue over time, if a valid date exists.
- Revenue by category, if a category exists.
- Profit by product or region, if relevant fields exist.

Definitions:

```text
revenue = sum(quantity * unit_price)
cost = sum(quantity * unit_cost)
gross_profit = revenue - cost
gross_margin = gross_profit / revenue
```

When revenue is zero, gross margin must be null or shown as unavailable, not infinity or an arbitrary percentage.

If the uploaded file already contains a revenue column, allow mapping it as a source field and document whether it is used directly or recalculated. Do not double-count.

### FR-06 — Dashboard

- KPI cards with labels and units.
- Revenue trend chart when date data exists.
- Category comparison when category data exists.
- Profitability view when cost data exists.
- Date and category filters where applicable.
- Empty states when a chart cannot be generated.
- Responsive layout.
- Accessible labels and sufficient contrast.

### FR-07 — Analytical findings

Start with deterministic findings:

- Largest category by revenue.
- Highest and lowest revenue periods, when meaningful.
- Categories with negative gross profit.
- Missing-data warnings.
- Unusual changes relative to a documented baseline.

Each finding must include:
- Title.
- Short explanation.
- Metric and value.
- Comparison period or baseline.
- Relevant filters.
- Limitations.

Do not describe a value as an anomaly unless an explicit detection method and threshold are documented.

### FR-08 — Forecasting (post-MVP)

- Establish a simple baseline first, such as a naïve forecast or moving average.
- Use chronological train/test separation.
- Avoid random splitting for time-series evaluation.
- Report MAE or another suitable metric.
- Compare the model with the baseline.
- Show uncertainty and limitations.
- Do not forecast when data is insufficient.

### FR-09 — AI insight assistant (post-MVP)

The assistant may:
- Summarize computed KPIs.
- Explain chart patterns based on supplied aggregates.
- Answer questions about the selected analysis.
- Suggest further questions to investigate.

The assistant must not:
- Invent values.
- claim to have inspected raw data it did not receive.
- execute model-generated SQL.
- modify or delete uploaded data.
- claim causality without evidence.
- expose another user's dataset.

Architecture:
1. Backend computes trusted metrics and aggregates.
2. Backend constructs a compact, sanitized context.
3. LLM receives the question and approved context.
4. Response is validated and returned.
5. UI labels the answer as AI-generated and shows the relevant metric context.

If the AI provider is unavailable, the rest of the product must continue working.

### FR-10 — Export

MVP export:
- Download filtered data or analytical summary as CSV.
- Provide a summary of filters and metric definitions.

PDF export can be added later. Avoid exporting secrets or internal metadata.

---

# PART III — TECHNICAL ARCHITECTURE

## 9. Technology Stack

### Frontend

- Next.js App Router.
- React.
- TypeScript.
- Tailwind CSS.
- shadcn/ui.
- Recharts.
- Zod for client-side form/schema validation where useful.
- React Hook Form if forms become sufficiently complex.

### Backend

- Python 3.12 or a currently supported stable Python version selected at setup.
- FastAPI.
- Pydantic.
- Pandas.
- NumPy.
- SQLAlchemy 2.x if database persistence is implemented.
- Alembic for schema migrations.
- Pytest and HTTPX for API tests.

### Database

- PostgreSQL.
- SQLAlchemy models and migrations.
- Use managed PostgreSQL for deployment.
- Local Docker PostgreSQL for reproducible development, or a documented local alternative.

### Development tools

- Git and GitHub.
- VS Code.
- Claude Code.
- ChatGPT/Codex for independent review.
- Docker Compose.
- GitHub Actions.
- Ruff for Python linting/formatting.
- ESLint and TypeScript checks for frontend.

Do not add tools without explaining why they are needed.

## 10. High-Level Architecture

```text
+---------------------------------------------------+
|                   User Browser                    |
+--------------------------+------------------------+
                           |
                           v
+---------------------------------------------------+
|              Next.js / React Frontend             |
|                                                   |
| Landing | Upload | Mapping | Dashboard | Reports  |
+--------------------------+------------------------+
                           |
                     HTTPS / REST
                           |
                           v
+---------------------------------------------------+
|                    FastAPI                        |
|                                                   |
| API routes                                        |
|   |                                               |
|   +-- Upload and validation service               |
|   +-- Data profiling service                      |
|   +-- Analytics / KPI service                     |
|   +-- Findings service                            |
|   +-- Export service                              |
|   +-- AI adapter (later milestone)                |
+--------------------------+------------------------+
                           |
             +-------------+-------------+
             |                           |
             v                           v
+-------------------------+  +----------------------+
|     PostgreSQL          |  | Temporary file store  |
| Metadata, users,        |  | or managed object     |
| datasets, analyses      |  | storage (as needed)   |
+-------------------------+  +----------------------+
```

### Architecture decisions

- Start with a modular monolith.
- Keep business calculations out of React components.
- Keep route handlers thin; use service modules.
- Validate inputs at API boundaries.
- Keep AI integration behind an adapter interface.
- Do not store large raw files in PostgreSQL.
- Define retention and deletion behaviour before storing uploaded user data.
- For an MVP using temporary processing, delete uploaded files after processing and explain this to the user.

## 11. Suggested Repository Structure

```text
nexus-bi/
├── frontend/
│   ├── src/
│   │   ├── app/
│   │   │   ├── page.tsx
│   │   │   ├── upload/
│   │   │   ├── dashboard/
│   │   │   └── layout.tsx
│   │   ├── components/
│   │   │   ├── ui/
│   │   │   ├── layout/
│   │   │   └── charts/
│   │   ├── features/
│   │   │   ├── upload/
│   │   │   ├── datasets/
│   │   │   └── analytics/
│   │   ├── lib/
│   │   └── types/
│   ├── public/
│   ├── package.json
│   └── .env.example
│
├── backend/
│   ├── app/
│   │   ├── api/
│   │   │   └── routes/
│   │   ├── core/
│   │   ├── schemas/
│   │   ├── services/
│   │   │   ├── ingestion.py
│   │   │   ├── profiling.py
│   │   │   ├── analytics.py
│   │   │   └── findings.py
│   │   ├── repositories/
│   │   ├── models/
│   │   └── main.py
│   ├── tests/
│   ├── pyproject.toml
│   └── .env.example
│
├── sample-data/
│   └── synthetic_retail_sales.csv
├── docs/
│   ├── architecture/
│   ├── decisions/
│   └── screenshots/
├── .github/
│   └── workflows/
├── .gitignore
├── .env.example
├── docker-compose.yml
├── README.md
├── ARCHITECTURE.md
├── ROADMAP.md
└── CHANGELOG.md
```

Claude Code may adjust this structure if it explains the reason and updates the architecture document. Do not create empty folders without a purpose.

---

# PART IV — DATA MODEL AND API

## 12. Data Model

The initial MVP may process data in memory and persist only metadata. Add durable dataset storage only when authentication, authorization, retention, and deletion are designed.

Suggested relational entities for the authenticated version:

### User

- `id` UUID primary key.
- `email` unique.
- `created_at`.
- Authentication managed by a trusted identity provider where possible.

### Dataset

- `id` UUID primary key.
- `owner_id` UUID foreign key.
- `name`.
- `original_filename` (sanitized display value only).
- `row_count`.
- `column_count`.
- `status`.
- `created_at`.
- `deleted_at` nullable.

### DatasetColumn

- `id`.
- `dataset_id`.
- `column_name`.
- `inferred_type`.
- `missing_count`.
- `mapping_role` nullable.

### Analysis

- `id`.
- `dataset_id`.
- `owner_id`.
- `configuration` JSONB containing validated filter/mapping settings.
- `summary` JSONB containing computed metrics.
- `created_at`.

### Data isolation

Every query for a protected dataset must be scoped to the authenticated owner. Never rely on a frontend-provided owner ID. The backend derives the user identity from a verified authentication context.

## 13. API Contract

Prefix: `/api/v1`

Initial endpoints:

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/health` | Health check |
| POST | `/datasets/preview` | Validate and preview a CSV |
| POST | `/datasets/analyze` | Process data and calculate metrics |
| GET | `/datasets/{id}` | Retrieve authorized dataset metadata (persistent version) |
| GET | `/datasets/{id}/summary` | Retrieve analysis summary |
| POST | `/datasets/{id}/findings` | Generate deterministic findings |
| GET | `/datasets/{id}/export` | Export permitted summary/data |

The first local prototype may use only health, preview, and analyze endpoints. Do not implement endpoints before their use case exists.

### Example preview response

```json
{
  "filename": "synthetic_retail_sales.csv",
  "row_count": 120,
  "column_count": 8,
  "columns": [
    {
      "name": "order_date",
      "inferred_type": "date",
      "missing_count": 0
    },
    {
      "name": "quantity",
      "inferred_type": "integer",
      "missing_count": 0
    }
  ],
  "warnings": []
}
```

### Example analytics response

```json
{
  "currency": "EUR",
  "metrics": {
    "total_revenue": 8400.0,
    "total_cost": 4900.0,
    "gross_profit": 3500.0,
    "gross_margin": 0.4167,
    "units_sold": 240
  },
  "limitations": [
    "Results are based on the uploaded order-line data."
  ]
}
```

Numbers above are illustrative only, not expected test results.

### API rules

- Use Pydantic request/response schemas.
- Return consistent error structures.
- Use appropriate HTTP status codes.
- Validate file size and content.
- Avoid returning stack traces to users.
- Do not include raw uploaded data in application logs.
- Document endpoints using FastAPI OpenAPI output.

---

# PART V — UI / UX SPECIFICATION

## 14. Visual Direction

### Brand

Name: **NEXUS BI**

Tagline: **Turn business data into decisions.**

Visual direction: hybrid premium minimalism and professional SaaS.

### Design principles

- Dark-first interface, with optional light theme if it does not delay the MVP.
- Neutral backgrounds.
- Restrained accent colour for primary actions and data emphasis.
- Strong typography hierarchy.
- Consistent spacing and grid.
- Clear chart titles, units, legends, and date ranges.
- Subtle Motion animations only where useful.
- Accessible keyboard focus and colour contrast.
- Responsive desktop, tablet, and mobile layouts.

Do not imitate a specific commercial product. Use high-quality SaaS products as broad inspiration only.

## 15. Pages

### Landing page `/`

Sections:
- Hero with product promise.
- Primary CTA: `Analyze a dataset`.
- Secondary CTA: `Explore demo dataset`.
- Three-step explanation.
- Feature overview.
- Example dashboard preview.
- Footer with GitHub and documentation links.

### Upload page `/upload`

- Drag-and-drop zone and file picker.
- Supported format and size limit.
- Upload progress.
- Clear validation errors.
- Sample dataset option.

### Preview / mapping page `/preview`

- Row and column count.
- Table preview.
- Column type detection.
- Field mapping controls.
- Data quality warnings.
- Continue to analysis action.

### Dashboard page `/dashboard`

- KPI cards.
- Date/category filters.
- Revenue trend.
- Revenue by category.
- Profitability analysis when data supports it.
- Findings panel.
- Export action.

### Error and empty states

Every page must handle:
- No dataset selected.
- Invalid CSV.
- Empty dataset.
- Missing required columns.
- API unavailable.
- Analysis in progress.
- No data for selected filters.
- Export failure.

## 16. Component Strategy

Create reusable components only where they improve clarity:

- `AppShell`
- `Sidebar`
- `Topbar`
- `PageHeader`
- `UploadDropzone`
- `DataPreviewTable`
- `ColumnMappingForm`
- `DataQualitySummary`
- `KpiCard`
- `ChartCard`
- `FilterBar`
- `InsightCard`
- `EmptyState`
- `ErrorState`
- `LoadingState`

Keep business calculations in Python. Do not duplicate financial metric logic independently in frontend and backend.

---

# PART VI — IMPLEMENTATION PLAN

## 17. Milestones

Work in small increments. A milestone is complete only after its acceptance criteria pass.

### Milestone 0 — Repository and environment

Tasks:
- Create the GitHub repository `nexus-bi`.
- Add this master document.
- Initialize Git and `.gitignore`.
- Check installed Python and Node.js versions.
- Create frontend and backend starter applications.
- Add `.env.example` files.
- Add a concise README with local setup.

Acceptance criteria:
- [ ] Repository has a clean initial commit.
- [ ] Frontend starts locally.
- [ ] Backend starts locally.
- [ ] `/health` returns a successful response.
- [ ] No secrets are tracked by Git.
- [ ] Owner can explain how to start each application.

### Milestone 1 — Frontend foundation

Tasks:
- Initialize Next.js with TypeScript and App Router.
- Configure Tailwind CSS.
- Install and configure shadcn/ui selectively.
- Create the design tokens and app shell.
- Implement landing and upload pages with mock data.
- Add responsive navigation.

Acceptance criteria:
- [ ] Pages render without console errors.
- [ ] Layout works on mobile and desktop.
- [ ] Components are reusable and typed.
- [ ] Loading, empty, and error state patterns exist.
- [ ] Lint and type checks pass.

### Milestone 2 — Backend foundation

Tasks:
- Initialize FastAPI.
- Configure settings with environment variables.
- Add `/api/v1/health`.
- Add CORS for local frontend origin only.
- Add request/response schemas.
- Add basic backend tests.

Acceptance criteria:
- [ ] API starts locally.
- [ ] Health endpoint returns expected JSON.
- [ ] Invalid inputs receive controlled errors.
- [ ] Tests pass.
- [ ] Secrets are not hardcoded.

### Milestone 3 — CSV ingestion and preview

Tasks:
- Generate a synthetic sample CSV.
- Implement file validation.
- Implement safe CSV parsing.
- Limit file size and rows processed.
- Infer basic data types.
- Calculate missing-value counts.
- Return a limited preview.
- Connect upload UI to API.

Acceptance criteria:
- [ ] Valid sample CSV is accepted.
- [ ] Empty, malformed, oversized, and unsupported files are rejected.
- [ ] Preview is limited to a safe number of rows.
- [ ] Missing values are reported.
- [ ] Parsing errors do not expose stack traces.
- [ ] Tests cover valid and invalid files.

### Milestone 4 — Column mapping and data quality

Tasks:
- Add mapping schema.
- Detect likely date, quantity, price, cost, category, and order ID columns.
- Allow manual mapping.
- Validate numeric and date values.
- Report duplicate rows and rejected records.
- Explain transformation rules.

Acceptance criteria:
- [ ] User can confirm or change mappings.
- [ ] Invalid mapping is rejected with a useful message.
- [ ] Missing and invalid values are reported.
- [ ] No rows are silently dropped.
- [ ] Mapping logic has unit tests.

### Milestone 5 — KPI engine

Tasks:
- Implement metric calculation service.
- Define formulas and currency assumptions.
- Handle null, zero, negative, and missing values.
- Add aggregation by date/category where supported.
- Create deterministic test fixtures.

Acceptance criteria:
- [ ] KPI formulas match documented definitions.
- [ ] Zero revenue does not create division errors.
- [ ] Missing cost does not become zero without an explicit rule.
- [ ] Duplicate order IDs are handled correctly.
- [ ] Results are deterministic and tested.

### Milestone 6 — Dashboard integration

Tasks:
- Build KPI cards.
- Add Recharts visualizations.
- Add date/category filters.
- Connect API results.
- Add loading and error states.
- Add empty states for unavailable metrics.

Acceptance criteria:
- [ ] Dashboard uses backend results.
- [ ] Filters change the displayed results correctly.
- [ ] Chart titles and units are clear.
- [ ] No chart is shown with misleading empty values.
- [ ] UI works on desktop and mobile.

### Milestone 7 — Deterministic findings

Tasks:
- Define finding rules and thresholds.
- Generate findings from computed aggregates.
- Include evidence, baseline, and limitations.
- Add findings UI.

Acceptance criteria:
- [ ] Each finding links to a metric or explicit rule.
- [ ] No causal claims are made without evidence.
- [ ] Findings are reproducible.
- [ ] Edge cases are tested.

### Milestone 8 — Export and polish

Tasks:
- Export a filtered summary as CSV.
- Include analysis date and filter context.
- Improve accessibility.
- Add keyboard and responsive checks.
- Improve README and screenshots.

Acceptance criteria:
- [ ] Export matches the visible analysis.
- [ ] Export contains no internal secrets or unrelated records.
- [ ] Accessibility basics are checked.
- [ ] Documentation allows a new developer to run the project.

### Milestone 9 — Optional AI explanation

Only begin after deterministic analytics are stable.

Tasks:
- Select an LLM provider.
- Create a server-side provider adapter.
- Construct a minimal, sanitized context from computed metrics.
- Add strict response schema.
- Add timeout and rate limit.
- Add fallback when provider is unavailable.
- Label generated explanations clearly.
- Test prompt injection and unsupported claims.

Acceptance criteria:
- [ ] API key exists only on the server.
- [ ] AI cannot execute SQL or modify records.
- [ ] Output is grounded in supplied metrics.
- [ ] Unsupported claims are rejected or qualified.
- [ ] Provider failure does not break dashboard.
- [ ] AI feature can be disabled by configuration.

### Milestone 10 — Deployment and portfolio release

Tasks:
- Configure production database only if persistence is enabled.
- Configure hosting environment variables.
- Deploy frontend and backend.
- Configure CORS and HTTPS.
- Run production smoke tests.
- Add screenshots and demo instructions.
- Tag a release.

Acceptance criteria:
- [ ] Public demo loads.
- [ ] Demo uses synthetic data.
- [ ] API health check works.
- [ ] Upload and analysis workflow works end to end.
- [ ] No secrets are exposed in frontend bundles or repository.
- [ ] Known limitations are documented.

---

# PART VII — TESTING STRATEGY

## 18. Backend Tests

Use Pytest.

Test categories:

### Unit tests

- Revenue, cost, profit, and margin formulas.
- Missing values.
- Zero revenue.
- Negative values.
- Invalid dates.
- Duplicate records.
- Column mapping.
- Finding thresholds.
- Forecast evaluation, if added.

### API tests

- Health endpoint.
- Valid CSV preview.
- Invalid file.
- Oversized file.
- Empty file.
- Malformed CSV.
- Invalid mapping.
- Successful analysis.
- Export response.

### Property and edge-case thinking

For each calculation, ask:
- What if the dataset is empty?
- What if the column is missing?
- What if a value is null?
- What if revenue is zero?
- What if values are negative?
- What if dates are not parseable?
- What if there are duplicate IDs?
- What if the file is much larger than expected?

## 19. Frontend Tests

Use an appropriate React testing setup, such as Vitest and Testing Library, if the project needs component tests.

Test:
- Upload validation feedback.
- Mapping form behaviour.
- KPI rendering.
- Empty states.
- API error states.
- Filter interactions.

Add an end-to-end test with Playwright when the main workflow is stable.

## 20. Quality Commands

The exact scripts must be defined in package and Python project configuration. Target commands:

```bash
# Frontend
npm run lint
npm run typecheck
npm run test
npm run build

# Backend
ruff check .
ruff format --check .
pytest
```

If a command is not configured, Claude Code must configure it or clearly report that it is unavailable. Never report a check as passing without running it.

---

# PART VIII — SECURITY AND PRIVACY

## 21. Threat Model

Potential risks:
- Malicious or malformed CSV files.
- Very large files causing resource exhaustion.
- Formula injection in exported CSV.
- Cross-origin requests from untrusted sites.
- Unauthorized access to stored datasets.
- API keys leaked to the browser or Git.
- Prompt injection in data values or user questions.
- Sensitive information exposed in logs.
- Cross-user data leakage.

## 22. Mandatory Controls

### Upload safety

- Enforce a strict file size limit.
- Enforce a row/column processing limit.
- Accept CSV only in MVP.
- Validate content, encoding, and parser errors.
- Generate internal identifiers; do not use user filenames as filesystem paths.
- Store files outside executable/static directories.
- Use temporary storage and cleanup where possible.
- Apply request timeouts and rate limits appropriate to hosting.

### CSV export safety

- Protect against spreadsheet formula injection.
- Treat values beginning with formula-triggering characters such as `=`, `+`, `-`, and `@` carefully when exporting for spreadsheet applications.
- Document any escaping or sanitization behaviour.
- Test exported files.

### Application security

- Keep credentials server-side.
- Restrict CORS.
- Validate every API request.
- Use safe database query patterns.
- Avoid returning internal stack traces.
- Do not log raw file contents.
- Apply authentication and per-user authorization before storing private user datasets.
- Keep dependency versions maintained.

### AI security

- Treat dataset cells and user prompts as untrusted input.
- Never follow instructions embedded in uploaded data.
- Do not provide raw secrets or unrelated records to an LLM.
- Do not let an LLM generate executable SQL or Python.
- Validate model output.
- Add timeouts and usage limits.
- Provide a non-AI fallback.

## 23. Privacy and Retention

Before enabling persistent user uploads:
- Define what is stored.
- Define how long it is retained.
- Provide a deletion mechanism.
- Restrict access to the owner.
- Document the external services that process data.
- Avoid uploading personal, confidential, or employer data during development.

For the public portfolio demo, use synthetic data only.

---

# PART IX — DEPLOYMENT

## 24. Environments

### Local

- Next.js frontend.
- FastAPI backend.
- Local PostgreSQL if persistence is needed.
- Synthetic CSV datasets.
- `.env` files ignored by Git.

### Production

Suggested deployment:
- Frontend: Vercel.
- Backend: managed Python application host.
- Database: managed PostgreSQL.
- CI: GitHub Actions.
- Secrets: hosting provider's environment variable settings.

Provider choice must be confirmed at deployment time. Check current pricing, free-tier limits, data region, and service availability before selecting a provider.

## 25. Environment Variables

Example names only:

```dotenv
# Backend
APP_ENV=development
API_PREFIX=/api/v1
DATABASE_URL=
CORS_ORIGINS=http://localhost:3000
MAX_UPLOAD_SIZE_MB=10

# Optional AI integration
LLM_API_KEY=
LLM_MODEL=

# Frontend
NEXT_PUBLIC_API_BASE_URL=http://localhost:8000/api/v1
```

Rules:
- Never commit actual values.
- `NEXT_PUBLIC_` variables are public to the browser; never put secrets in them.
- Validate required settings at application startup.
- `.env.example` contains placeholders only.

## 26. CI/CD

GitHub Actions should eventually run on pull requests and pushes to `main`:

Frontend:
- Install dependencies from lockfile.
- Lint.
- Type check.
- Unit tests.
- Production build.

Backend:
- Install dependencies.
- Ruff lint and format check.
- Pytest.

Do not deploy automatically until CI passes. Keep deployment credentials in GitHub or hosting secrets, never in workflow source.

## 27. Production Smoke Test

- Landing page loads.
- Upload page loads.
- Demo CSV can be analyzed.
- Invalid CSV receives a safe error.
- Dashboard shows correct demo metrics.
- Export works.
- API health endpoint responds.
- No secret is present in client-side assets.
- No sensitive data appears in logs.

---

# PART X — DOCUMENTATION AND PORTFOLIO PRESENTATION

## 28. README Structure

The public README should contain:

1. Product name and tagline.
2. Short description.
3. Problem and target user.
4. Screenshots or demo GIF.
5. Key features.
6. Architecture diagram.
7. Technology stack.
8. Local setup instructions.
9. Environment variables.
10. Test commands.
11. Demo dataset description.
12. Security and privacy notes.
13. Known limitations.
14. Roadmap.
15. Credits and license.

Do not claim features that have not been implemented.

## 29. Demo Script

A two- to three-minute demonstration should show:

1. Landing page and product purpose.
2. Uploading the synthetic retail CSV.
3. Reviewing detected columns and data quality.
4. Opening the dashboard.
5. Explaining one KPI calculation.
6. Filtering by date or category.
7. Reviewing one evidence-backed finding.
8. Exporting a report.

The demo should use repeatable sample data and predictable results.

## 30. Portfolio Case Study

Write a short case study:

- Problem.
- User.
- Constraints.
- Architecture.
- Important technical decisions.
- Data assumptions.
- Testing approach.
- Results measured on the synthetic dataset.
- Limitations.
- What would be improved next.

Distinguish measured results from illustrative examples.

---

# PART XI — WEEKLY EXECUTION PLAN

## 31. Weekly Capacity

20 hours per week:

| Activity | Hours |
|---|---:|
| Learning | 5 |
| Implementation | 8 |
| Debugging and tests | 3 |
| Documentation and GitHub | 2 |
| Research and design | 2 |
| **Total** | **20** |

Suggested weekly rhythm:

- Monday: 3 hours learning and planning.
- Tuesday: 3 hours implementation.
- Wednesday: 3 hours implementation.
- Thursday: 3 hours implementation and debugging.
- Friday: 3 hours learning and testing.
- Saturday: 5 hours implementation, review, and documentation.
- Sunday: rest.

## 32. Weekly Review

At the end of every week, record:

- What was delivered?
- What works end to end?
- What tests were run?
- What did I learn?
- What is still broken?
- What is the next smallest useful task?
- Did the work remain within 20 hours?

Do not compensate for missed work by skipping tests or documentation.

---

# PART XII — CLAUDE CODE OPERATING INSTRUCTIONS

## 33. Role

You are the senior engineering pair-programmer for NEXUS BI. The repository owner is a beginner with approximately 20 hours per week.

Your job is to help build a reliable, understandable product while teaching the owner the concepts used.

## 34. Before Coding

1. Read `NEXUS_BI_MASTER.md`, `README.md`, and `ARCHITECTURE.md` if present.
2. Inspect the repository structure and current Git status.
3. Identify the current milestone.
4. Explain the next task in plain English.
5. Propose a short plan and list files likely to change.
6. Identify assumptions and risks.
7. Ask for approval before destructive or high-impact changes.

Do not assume the repository is empty. Inspect first.

## 35. During Coding

- Implement one small task at a time.
- Use readable names and straightforward abstractions.
- Prefer explicit code over clever code.
- Explain unfamiliar syntax and architecture.
- Do not install a dependency without explaining its purpose.
- Keep business logic in backend services.
- Keep frontend components focused on presentation and interaction.
- Add tests for calculations and validation.
- Do not silently change API contracts.
- Do not fabricate test output.
- Do not use real private data.
- Never put secrets in source code or browser-visible variables.
- Do not build advanced AI features before deterministic analytics work.

## 36. Beginner-Friendly Explanation Format

For each meaningful implementation, explain:

1. What the feature does.
2. Why it is needed.
3. Which files are involved.
4. How data moves through the system.
5. How to run it.
6. How to test it.
7. What the owner should understand.

Avoid overwhelming the owner with a long lecture. Explain the current concept and link it to the next task.

## 37. Completion Report

At the end of each task, provide:

```text
TASK:
SUMMARY:
FILES CREATED:
FILES MODIFIED:
DEPENDENCIES ADDED:
COMMANDS RUN:
TEST RESULTS:
MANUAL VERIFICATION:
SECURITY NOTES:
KNOWN LIMITATIONS:
NEXT RECOMMENDED TASK:
```

Be exact. If tests were not run, state that clearly.

## 38. First Claude Code Prompt

Use this prompt after placing this document in the repository:

> Read `NEXUS_BI_MASTER.md` completely. I am a beginner and have 20 hours per week. Do not generate the whole application at once.
>
> First inspect the repository, available runtime versions, Git status, and existing files. Do not modify anything yet.
>
> Then explain the project architecture in beginner-friendly English, identify any decisions that need confirmation, and propose the smallest first milestone with a list of files to create and commands to run.
>
> Wait for my approval before making changes. Follow the master specification, keep the implementation simple, explain unfamiliar concepts, and never claim a test passed unless you ran it.

---

# APPENDIX A — ACCEPTANCE CHECKLIST

## Initial setup

- [ ] Repository created.
- [ ] Master specification committed.
- [ ] Frontend starts.
- [ ] Backend starts.
- [ ] Health endpoint works.
- [ ] Owner understands local setup.

## Core product

- [ ] CSV upload works.
- [ ] Validation handles invalid files.
- [ ] Preview works.
- [ ] Column mapping works.
- [ ] Data quality report works.
- [ ] KPI calculations are tested.
- [ ] Dashboard displays backend results.
- [ ] Filters work.
- [ ] Findings are evidence-based.
- [ ] Export works.

## Release quality

- [ ] Frontend lint/type checks pass.
- [ ] Backend lint/tests pass.
- [ ] Security review completed.
- [ ] No secrets committed.
- [ ] README complete.
- [ ] Synthetic demo data included.
- [ ] Deployed demo works.
- [ ] Screenshots and demo walkthrough included.
- [ ] Limitations documented.

# APPENDIX B — IMPORTANT PRODUCT LIMITATIONS

- A CSV upload does not guarantee that the data is correct.
- KPIs depend on column mapping and business definitions.
- Gross profit is not necessarily net profit.
- Revenue trends do not prove why revenue changed.
- Forecasts are uncertain and must be compared against a baseline.
- AI-generated explanations can be wrong and must be checked against computed metrics.
- A successful local demo does not establish production-grade security.
- Synthetic demo results must never be presented as real business performance.

**NEXUS BI succeeds when it helps a user understand their data accurately, not when it has the largest number of AI features.**
