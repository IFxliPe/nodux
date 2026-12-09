# M11 — Generic datasets, explorer dashboard and Ask — design

Date: 2026-12-09. Status: draft, waiting for approval.

## Intent and why

Today NEXUS only understands one shape of data: retail sales with a fixed schema
(`order_id`, `order_date`, `quantity`, `unit_price`, ...). The goal of M11 is that
anyone can hand NEXUS **any table** (a company export, a personal spreadsheet, a
survey) and get, without configuration:

1. what the data contains and how good it is,
2. a summary and a detailed analysis that help take decisions,
3. a search box where they can ask questions about the data in plain words.

Audience: companies, individuals with their own data, and anyone visiting the
author's portfolio who wants to try it. The project's purpose is the portfolio /
CV / GitHub, so it must work for a stranger on the first try, on phone and desktop,
and must cost nothing to run.

Reference for the dashboard feel: the author's "Textile & AESA" app (app shell
with pages, distributions, group comparisons, correlations, tooltips, table views,
hover focus effects).

## Goals

- Accept `.csv` and `.xlsx` (sheet picker when a workbook has several sheets).
- Profile every column: inferred type, role, missing values, distinct values,
  summary statistics, data quality warnings. The user can override a type.
- Automatic analysis: overview KPIs, distributions, top categories, trends over
  time (when a date column exists), relationships between columns, group
  comparisons, generic insights.
- Ask: free text in English (first), Spanish and French, interpreted by rules
  into a structured query that Python executes. When the text is not fully
  understood, a guided query builder opens pre-filled with what was understood.
- Sales becomes a template: when a file looks like sales data, NEXUS offers the
  existing sales dashboard (M4–M7 path, exact `Decimal` money) next to the
  generic explorer.
- A second synthetic sample (survey-like), labelled synthetic.

## Non-goals (this milestone)

- Any paid service, any LLM. The query format is designed so an LLM can produce
  it later, but no LLM is added now.
- Database connections (SQL servers, Google Sheets), legacy `.xls`, joining
  several sheets or files.
- Persistence, accounts, saved dashboards (docs/SECURITY.md stays valid: the
  backend stores nothing).
- Machine learning (random forest, clustering), forecasting, data editing.

## Anti-goals (failure even if it works)

- A number on screen that Python did not compute, or a number shown for a
  question the system did not actually understand.
- User text executed as code: no `eval`, no `DataFrame.query`, no SQL built from
  text. Column names are matched against a whitelist from the file itself.
- The existing sales flow, its E2E tests or the landing breaking.
- A dashboard that is unusable on a phone or that freezes on 50 000 rows.

## Constraints

- Free hosting: Render free (512 MB RAM, 1 worker), Vercel hobby. Current limits
  stay: upload size, `NEXUS_UPLOAD_MAX_ROWS=50_000`, rate limit 30/min. New:
  max 200 columns.
- Stateless backend: every request re-sends the file (as today). The frontend
  keeps the `File` object in memory.
- Business numbers computed by Python only. Dashboard UI text in English (like
  /upload today); the Ask parser understands en/es/fr.
- Error format, security headers, CORS and middlewares from M2/M8 apply to new
  endpoints.

## Approaches considered (engine)

| | Approach | Trade-off |
|---|---|---|
| **A (chosen)** | pandas + openpyxl | Standard data stack (type inference, groupby, correlations, Excel). Recognised on a CV. +~50 MB install, fits Render free. Floats instead of `Decimal` for generic data. |
| B | Pure Python + `Decimal` (as today) | No new dependency, exact. Much hand-written code for inference, grouping and statistics; slow on 50 000 rows. |
| C | DuckDB | Very fast, questions map to SQL. SQL generated from user text is an injection risk; less known for a junior CV. |

Chosen by Claude (the author delegated the how, with "nothing paid" as the only
rule). Ask approaches: free rule-based parser + guided builder (chosen) vs. LLM
API (paid, rejected) vs. in-browser LLM (1–4 GB download, bad on phones,
rejected) vs. free API tiers (low limits, some train on data, rejected).

## Design

### Split into three sub-milestones (one session each, in order)

- **M11a — Engine (backend).** Loader, profiling, explore endpoint, generic
  insights, survey sample, tests, docs.
- **M11b — Explorer (frontend).** Upload with sheet picker, column profile with
  type overrides, explorer app shell with pages, sales-template switch, E2E.
- **M11c — Ask.** Parser en/es/fr, query endpoint, search box + guided builder,
  E2E.

### Backend (M11a)

New dependencies: `pandas`, `openpyxl`, `defusedxml` (openpyxl uses it against
XML attacks when installed).

`app/services/loader.py`
- CSV: reuse current encoding/delimiter handling, read all as text, then infer.
- XLSX: before opening, inspect the zip (`zipfile`): reject if total uncompressed
  size > 10× the upload limit or entries look suspicious (zip-bomb guard). Open
  with `openpyxl` `read_only=True, data_only=True`. List sheets; read the chosen
  one (default first). Header = first non-empty row.
- Limits: rows (existing), columns (200), cell text length. Duplicate / empty
  header names are renamed (`column_3`, `name_2`) and reported.

`app/services/profiling.py`
- Types: `number`, `integer`, `date`, `datetime`, `boolean`, `category`, `text`,
  `id`, `empty`, `constant`.
- Rules (on non-empty values): numeric if ≥ 95 % parse (accepts `1234.5`,
  `1,234.5`, `1.234,5`, `%`, currency symbols; decimal separator detected per
  column); date if ≥ 95 % parse with one consistent format (ISO first; `dd/mm`
  vs `mm/dd` decided by values > 12, ambiguous → day-first and a warning);
  boolean for yes/no/true/false/sí/no/oui/non/1/0; `id` if unique ratio ≥ 0.98
  and not a float; `category` if distinct ≤ 50 or distinct/rows ≤ 0.05; else
  `text`.
- Roles derived from type: `measure` (number/integer, not id), `dimension`
  (category/boolean), `time` (date), `identifier`, `free_text`, `ignored`.
- Per column: count, missing (n and %), distinct, top 10 values with counts;
  numbers: min, max, mean, median, std, p25, p75, IQR outliers count, histogram
  (≤ 20 bins); dates: min, max, span, rows per period; text: avg length.
- Quality warnings: high missing (> 20 %), constant, mixed types (values that
  did not parse), ambiguous dates, duplicate rows count.
- Sales detection: if the columns can be mapped to the M3 canonical fields with
  the existing alias logic, return `sales_template: {mapping}`.
- Overrides: optional JSON form field `{column: type}` re-applied before
  analysis (same pattern as `mapping` in M3).

`app/services/explore.py`
- Overview: rows, columns, completeness %, duplicate rows, types breakdown.
- Per measure: distribution (histogram) and summary.
- Per dimension: top categories (count, and sum of the main measure if one).
- Time: if a `time` column exists, monthly (or daily/yearly, chosen by span)
  counts and sums of each measure, with gaps kept as breaks (like M5).
- Relationships: Spearman matrix between measures (pandas, no scipy), Cramér's V
  between dimensions with ≤ 50 categories, top 5 strongest pairs. Labelled as
  association, never causation.
- Group comparisons: for the top dimension × top measure pairs, mean/median per
  group with counts; groups with n < 5 flagged.
- Generic insights (rule-based, like M6, thresholds in docs/METRICS.md):
  strongest correlation, dominant category, outliers, high-missing columns,
  trend change between the last two periods, small sample.
- Number format in JSON: floats rounded to 4 significant decimals, `NaN`/`inf` →
  `null`. Sales template keeps its exact `Decimal` strings.
- Filters (optional form field): equality on dimensions, ranges on measures and
  dates; same shape that M11c queries use.

API (multipart, stateless, existing error format):
- `POST /api/v1/datasets/profile` → `{sheets, sheet, rows, columns[], warnings[], sales_template|null}`
- `POST /api/v1/datasets/explore` → `{overview, columns[], time|null, relationships, groups[], insights[], limitations[]}`
- Existing `/validate`, `/analyze`, `/export` unchanged (sales template).

### Frontend (M11b)

- `/upload` accepts `.csv,.xlsx`. Flow: drop file → sheet picker (if several) →
  profile view (table of columns with type badge, missing %, sample values, type
  override dropdown, warnings) → "Explore" (and "Open sales dashboard" when
  `sales_template` is present).
- Explorer app shell: sidebar on desktop, bottom tab bar on mobile. Pages:
  **Overview** (KPIs, quality, insights), **Columns** (one card per column,
  distribution/top values), **Relationships** (heatmap + strongest pairs +
  group comparison picker), **Trends** (only if a time column), **Ask** (M11c).
- Charts stay hand-made SVG/HTML (as M5, no chart library), each with a table
  view, tooltips, keyboard access. Click a category bar → filter the whole
  explorer (cross-filter chip, removable).
- Motion inspired by the reference app (page slide, hover focus on lists),
  transform/opacity only, off with reduced motion. Both themes.
- Samples: sales (existing) and survey (new) buttons, both labelled synthetic.

### Ask (M11c)

- Query format (JSON, validated by Pydantic; an LLM could produce it later):
  `{measure: {agg: count|sum|mean|median|min|max|distinct, column?}, group_by: [col]?, time_grain?, filters: [{column, op: eq|ne|gt|gte|lt|lte|between|in, value}], sort?: asc|desc, limit?: 1..50}`.
- Parser (`app/services/ask_parser.py`, pure Python): normalise text (lowercase,
  accents removed), detect language by keyword hits (en default), match column
  names with fuzzy matching (`difflib`, whitelist = the file's columns), keyword
  tables per language (sum/total/suma/somme, average/promedio/moyenne,
  by/por/par, top/mejores/meilleurs, between/entre, greater than/mayor que/
  supérieur à, per month/por mes/par mois, how many/cuántos/combien). Returns
  the query, a confidence, the recognised and unknown tokens, and an English
  interpretation sentence ("Sum of revenue by region, top 5").
- `POST /api/v1/datasets/query` (file + `text` or `query`): if confidence is
  enough, executes with pandas on whitelisted columns and returns
  `{query, interpretation, result: {columns, rows}, chart_hint}`; otherwise
  returns `needs_builder: true` with the partial query and no numbers.
- UI: search box with example questions generated from the file's columns;
  answer card (interpretation + chart + table); "Edit" opens the guided builder
  (dropdowns: aggregation, column, group by, filters) pre-filled.

## Testing and quality (all sub-milestones)

- pytest per service with small fixtures (CSV + XLSX built in tests), including
  zip-bomb, 201 columns, mixed types, ambiguous dates, empty sheet, formula
  cells, duplicate headers. Parser: table of en/es/fr phrases → expected query.
  Results cross-checked against independent computations.
- vitest for formatting and builder state; Playwright E2E: survey sample →
  profile → explorer pages → cross-filter; Ask question in each language;
  existing sales E2E unchanged; axe in both themes; desktop 1440 + mobile 390.
- Coverage floor 90 % kept; pip-audit / npm audit clean.
- Docs: docs/METRICS.md (generic rules and thresholds), docs/ASK.md (query
  format, keywords), README.

## Left to the builder

File/module names beyond those listed, exact thresholds within the stated
ranges, chart visual details, example questions wording, keyword lists beyond
the core ones, how the parser scores confidence (must be tested).
