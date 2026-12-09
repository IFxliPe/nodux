# M11b Explorer UI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn `/upload` into a generic flow (CSV/XLSX, sheet picker, column profile with type overrides) that opens an explorer app shell (Overview, Columns, Relationships, Trends) with cross-filtering, and keeps the sales dashboard as a template.

**Architecture:** The browser keeps the `File` in memory and re-sends it on every request (stateless backend, M11a endpoints `/profile` and `/explore`, unchanged). `UploadWorkspace` becomes a small state machine: profile, then either the explorer or the existing sales flow (moved, not rewritten, into `SalesWorkspace`). Pure logic (formatting, filter state, insight text, chart geometry) lives in `src/lib/explore/*` and is unit-tested; components stay thin. Charts are hand-made SVG/HTML, like M5.

**Tech Stack:** Next.js 16 (App Router, client components), React, Tailwind tokens from `globals.css`, vitest, Playwright + `@axe-core/playwright`.

**Spec:** `docs/superpowers/specs/2026-12-09-m11-generic-datasets-design.md` (section "Frontend (M11b)"; backend response shapes in `backend/app/schemas/explore.py`).

## Global Constraints

- Work on branch `feat/m11b-explorer` from `main` (7fc3db4 or later). Do not push or merge without the user's OK.
- Read `frontend/AGENTS.md` and the relevant guide in `node_modules/next/dist/docs/` before writing Next.js code.
- Commands: `npm.cmd` (frontend), `backend\.venv\Scripts\python.exe` (backend). Run vitest from PowerShell (fails under Git Bash). Typecheck: `npx.cmd --no-install tsc --noEmit` from `frontend/`.
- Every number on screen comes from the backend response. The frontend formats; it never computes a business figure (sums, means, shares). Counting array lengths for UI text ("3 of 11 columns") is allowed.
- Dashboard UI text in English (like `/upload` today). Samples labelled synthetic.
- No chart library. Each chart has a table view (`<details><summary>Show as table</summary>`, the M5 idiom), tooltips/detail line on hover and focus, keyboard access.
- Motion: transform/opacity only, inside `@media (prefers-reduced-motion: no-preference)`. Both themes use the existing tokens (`page fg fg-soft fg-mute line surface accent warn primary`).
- Upload accept: `.csv,.xlsx`. Limits stay (5 MB, 50 000 rows, 200 columns); the backend enforces them, the UI only states them.
- Do not change backend code. Existing sales E2E keeps its assertions (revenue cross-check, export, axe); only the navigation steps before them may change.
- No new npm dependency.

## Review Focus

1. **Cross-filter that empties the data** (`no_rows_after_filters`): explorer must show the limitation and a "Clear filters" action, not empty charts or `NaN`. → test in Task 5.
2. **Null floats everywhere** (`mean: null`, `spearman` cell `null`, `sums[x]: null`): render "—" / "n/a", never `NaN` or `0`. → tests in Tasks 2 and 4.
3. **Wide files** (up to 200 columns, many measures): heatmap capped at 12 × 12 with a note, Columns page has a name filter, no horizontal page scroll at 390 px. → tests in Tasks 4 and 5.
4. **Stale responses**: changing sheet, overrides or filters while a request runs must abort the old request; a late response must never overwrite a newer one. → abort pattern in Tasks 3 and 5 (same as `UploadWorkspace` today).
5. **XLSX that looks like sales**: backend returns `sales_template: null` for XLSX, so the sales button is absent; a CSV with `sales_template` shows it. → E2E in Task 3.

---

## File Structure

| File | Responsibility |
|---|---|
| `src/lib/api/exploreTypes.ts` (new) | TS mirror of `backend/app/schemas/explore.py` |
| `src/lib/api/client.ts` (modify) | `profileDataset`, `exploreDataset` |
| `src/lib/format.ts` (modify) | `formatNumber`, `formatPct` for floats |
| `src/lib/explore/text.ts` (new) | kind labels, column-warning labels, insight/limitation sentences |
| `src/lib/explore/filters.ts` (new) | cross-filter state helpers |
| `src/lib/explore/geometry.ts` (new) | pure chart math (bars, line segments with breaks, heat colour) |
| `src/lib/explore/samples.ts` (new) | sample list + `loadSample` |
| `src/components/upload/UploadWorkspace.tsx` (rewrite) | drop zone, samples, flow state |
| `src/components/upload/ProfileView.tsx` (new) | sheet picker, column table, overrides, warnings, actions |
| `src/components/upload/SalesWorkspace.tsx` (new) | existing mapping + validation + `Dashboard`, moved from `UploadWorkspace` |
| `src/components/explorer/Explorer.tsx` (new) | fetch `/explore`, shell, nav, filter chips, page switch |
| `src/components/explorer/pages/{Overview,Columns,Relationships,Trends}Page.tsx` (new) | one page each |
| `src/components/explorer/charts/{Histogram,CategoryBars,Heatmap,LineChart}.tsx` (new) | hand-made charts |
| `src/components/explorer/explorer.css` (new) | shell layout, page slide, hover focus |
| `src/app/upload/page.tsx` (modify) | copy for any table |
| `e2e/upload.spec.ts` (modify), `e2e/explorer.spec.ts` (new) | E2E |
| `docs/QA.md`, `README.md` (modify) | docs |

---

### Task 1: API types and client

**Files:**
- Create: `frontend/src/lib/api/exploreTypes.ts`
- Modify: `frontend/src/lib/api/client.ts`
- Test: `frontend/src/lib/api/client.test.ts`

**Interfaces:**
- Produces (types, field names identical to `backend/app/schemas/explore.py`): `ColumnKind`, `Role`, `ValueCount`, `HistogramBin`, `NumericSummary`, `TemporalSummary`, `ColumnProfile`, `DatasetWarning`, `SalesTemplate`, `ProfileResponse`, `Overview`, `Period`, `TimeSeries`, `Pair`, `Relationships`, `GroupStat`, `GroupComparison`, `FilterOp`, `FilterClause`, `GenericInsight`, `ExploreResponse`. Floats are `number | null` where the schema says `float | None`. `KindOverrides = Record<string, ColumnKind>`.
- Produces: `OVERRIDE_KINDS: readonly ColumnKind[] = ["number","integer","date","datetime","boolean","category","text","id"]` (no `empty`/`constant`: those are observations, not choices).
- Produces: `interface TableOptions { sheet?: string | null; overrides?: KindOverrides; filters?: FilterClause[] }`, `tableForm(file: File, options: TableOptions): FormData`, `profileDataset(file, options, signal?): Promise<ProfileResponse>`, `exploreDataset(file, options, signal?): Promise<ExploreResponse>` (both via the private `requestJson`, POST to `/datasets/profile` and `/datasets/explore`).

- [ ] **Step 1: Write failing tests for `tableForm`**

```ts
describe("tableForm", () => {
  const file = new File(["a,b\n1,2"], "t.csv", { type: "text/csv" });
  it("sends only the file when no option is set", () => {
    const form = tableForm(file, {});
    expect([...form.keys()]).toEqual(["file"]);
  });
  it("sends sheet, overrides and filters as form fields", () => {
    const form = tableForm(file, {
      sheet: "Data",
      overrides: { age: "category" },
      filters: [{ column: "country", op: "eq", value: "Germany" }],
    });
    expect(form.get("sheet")).toBe("Data");
    expect(JSON.parse(form.get("overrides") as string)).toEqual({ age: "category" });
    expect(JSON.parse(form.get("filters") as string)).toEqual([{ column: "country", op: "eq", value: "Germany" }]);
  });
  it("omits empty overrides and filters", () => {
    const form = tableForm(file, { sheet: null, overrides: {}, filters: [] });
    expect([...form.keys()]).toEqual(["file"]);
  });
});
```

- [ ] **Step 2: Run** `npm.cmd test -- client` → FAIL (`tableForm` not exported).
- [ ] **Step 3: Write `exploreTypes.ts` and the three functions in `client.ts`** (export `tableForm` for the test).
- [ ] **Step 4: Run** `npm.cmd test -- client` → PASS; `npx.cmd --no-install tsc --noEmit` → no errors.
- [ ] **Step 5: Commit** `feat(frontend): typed client for profile and explore`

---

### Task 2: Pure helpers (format, text, filters, samples)

**Files:**
- Modify: `frontend/src/lib/format.ts` (+ its test file if present, else create `format.test.ts`)
- Create: `frontend/src/lib/explore/text.ts`, `text.test.ts`, `filters.ts`, `filters.test.ts`, `samples.ts`

**Interfaces:**
- Consumes: Task 1 types.
- Produces in `format.ts`: `formatNumber(value: number | null, maxFractionDigits = 2): string` (en-US grouping, `null` and non-finite → `"—"`), `formatPct(value: number | null): string` (input already 0–100, one decimal, `"—"` for null).
- Produces in `text.ts`: `KIND_LABEL: Record<ColumnKind, string>`, `columnWarningLabel(code: string): string` (codes `high_missing`, `constant`, `empty`, `mixed_types`, `ambiguous_dates`; unknown code → the code itself), `describeExploreInsight(i: GenericInsight): string`, `describeLimitation(i: GenericInsight): string`. Codes: insights `strong_association` (a, b, method, value), `dominant_category` (column, value, share_pct), `outliers` (column, outliers, share_pct), `high_missing` (column, missing_pct), `period_change` (column, from, to, change_pct); limitations `small_sample` (rows), `ambiguous_dates` (column), `no_rows_after_filters`. Unknown code → generic sentence, never throws. `strong_association` must say "associated" (never "causes").
- Produces in `filters.ts`: `toggleEq(filters: FilterClause[], column: string, value: string): FilterClause[]` (one `eq` clause per column: same value removes it, another value replaces it), `removeFilter(filters, index): FilterClause[]`, `describeFilter(c: FilterClause): string`, `isActive(filters, column, value): boolean`. `MAX_FILTERS = 20` (backend limit): `toggleEq` returns the list unchanged when adding would exceed it.
- Produces in `samples.ts`: `SAMPLES = [{ id: "sales", label: "Retail sales", url: "/samples/nexus-retail-sample-synthetic.csv" }, { id: "survey", label: "Customer survey", url: "/samples/nexus-survey-sample-synthetic.csv" }] as const`, `loadSample(url: string): Promise<File>` (fetch → `File` named after the URL basename, type `text/csv`).

- [ ] **Step 1: Write failing tests**

```ts
// format
expect(formatNumber(1234.5)).toBe("1,234.5");
expect(formatNumber(null)).toBe("—");
expect(formatNumber(Number.NaN)).toBe("—");
expect(formatNumber(0.12345, 4)).toBe("0.1235");
expect(formatPct(12.34)).toBe("12.3%");
expect(formatPct(null)).toBe("—");
// text
expect(describeExploreInsight({ code: "strong_association", params: { a: "nps", b: "satisfaction", method: "spearman", value: 0.81 } }))
  .toMatch(/nps.*satisfaction.*0\.81/);
expect(describeExploreInsight({ code: "strong_association", params: { a: "x", b: "y", method: "spearman", value: 0.9 } })).not.toMatch(/cause/i);
expect(describeExploreInsight({ code: "mystery", params: {} })).toBeTypeOf("string");
expect(describeLimitation({ code: "no_rows_after_filters", params: {} })).toMatch(/no rows/i);
expect(columnWarningLabel("mixed_types")).not.toBe("mixed_types");
// filters
const a = toggleEq([], "country", "Germany");
expect(a).toEqual([{ column: "country", op: "eq", value: "Germany" }]);
expect(toggleEq(a, "country", "Germany")).toEqual([]);
expect(toggleEq(a, "country", "France")).toEqual([{ column: "country", op: "eq", value: "France" }]);
expect(toggleEq(a, "gender", "female")).toHaveLength(2);
expect(describeFilter(a[0])).toBe("country = Germany");
expect(removeFilter(a, 0)).toEqual([]);
```

- [ ] **Step 2: Run** `npm.cmd test` → new tests FAIL.
- [ ] **Step 3: Implement** the four modules (use `Intl.NumberFormat("en-US", { maximumFractionDigits })`).
- [ ] **Step 4: Run** `npm.cmd test` → all PASS (previous 59 + new).
- [ ] **Step 5: Commit** `feat(frontend): explorer formatting, text and filter helpers`

---

### Task 3: Upload flow, profile view, sales template switch

**Files:**
- Rewrite: `frontend/src/components/upload/UploadWorkspace.tsx`
- Create: `frontend/src/components/upload/ProfileView.tsx`, `frontend/src/components/upload/SalesWorkspace.tsx`
- Modify: `frontend/src/app/upload/page.tsx`, `frontend/e2e/upload.spec.ts`
- Test: `frontend/e2e/explorer.spec.ts` (create; profile part)

**Interfaces:**
- Consumes: `profileDataset`, `OVERRIDE_KINDS`, `KIND_LABEL`, `columnWarningLabel`, `SAMPLES`, `loadSample`, `formatPct`.
- Produces: `SalesWorkspace({ file, mapping }: { file: File; mapping: ColumnMapping })` — the current mapping form + "Build the dashboard" + `ValidationReport` code moved from `UploadWorkspace` unchanged in behaviour and copy; it calls `validateDataset(file, mapping)` on mount.
- Produces: `ProfileView({ profile, busy, onSheet, onOverrides, onExplore, onSales })` where `onSheet(sheet: string)`, `onOverrides(o: KindOverrides)`, `onExplore()`, `onSales()`; `onSales` is shown only when `profile.sales_template !== null`.
- Produces: `UploadWorkspace` state `{ file, sheet, overrides, profile, view: "profile" | "explore" | "sales" }`; the explorer is mounted as `<Explorer file sheet overrides totalRows={profile.rows} onBack />` (Task 5 — until then render a placeholder "Explore" heading).

Behaviour:
- Drop zone copy: "CSV or Excel (.xlsx), up to 5 MB, 50,000 rows and 200 columns. The file is read and not stored." `accept=".csv,.xlsx"`. Keep `id="sample"` on the samples block (landing links to it).
- Samples block: per sample, a "Try {label}" button (`loadSample` then same path as an upload) and a download link; text "(synthetic data)".
- After profile: header line "{filename} · {rows} rows · {columns_count} columns"; sheet `<select>` labelled "Sheet" only when `sheets.length > 1` (changing it re-profiles with that sheet and clears overrides); dataset `warnings[].message` and `notices[]` listed; column table (name, type badge from `KIND_LABEL` with "(changed)" when `overridden`, missing %, distinct, first 3 `top_values`, warning labels) with one `<select>` per column: "Auto" + `OVERRIDE_KINDS`. "Apply types" button enabled only when the draft differs; it re-profiles with overrides.
- Actions: primary "Explore" button; secondary "Open sales dashboard" when `sales_template` (copy under it: "This file looks like sales data."). "Back" from explorer/sales returns to the profile without re-uploading.
- Every request: abort the previous `AbortController` (pattern already in `UploadWorkspace`). Errors: `ApiError.message` in the existing alert block ("{name} was not accepted").
- Page copy (`page.tsx`): title stays "Upload data"; intro: "Upload any table: a CSV or an Excel sheet. NEXUS BI profiles every column, then builds an explorer you can filter. Sales files can also open the sales dashboard." Update `metadata.description` likewise.

- [ ] **Step 1: Update `e2e/upload.spec.ts`**: after `setInputFiles(SAMPLE)` add `await page.getByRole("button", { name: "Open sales dashboard" }).click();` in the two tests that build the dashboard. All other lines unchanged.
- [ ] **Step 2: Write failing E2E in `e2e/explorer.spec.ts`**

```ts
const SURVEY = path.resolve(__dirname, "../public/samples/nexus-survey-sample-synthetic.csv");
const SURVEY_XLSX = path.resolve(__dirname, "../public/samples/nexus-survey-sample-synthetic.xlsx");

test("profiles the survey sample and applies a type override", async ({ page }) => {
  await page.goto("/upload");
  await page.locator('input[type="file"]').setInputFiles(SURVEY);
  await expect(page.getByText("600 rows · 11 columns")).toBeVisible();
  await expect(page.getByRole("button", { name: "Open sales dashboard" })).toHaveCount(0);
  await page.getByLabel("Type of satisfaction").selectOption("category");
  await page.getByRole("button", { name: "Apply types" }).click();
  await expect(page.getByRole("row", { name: /satisfaction/ })).toContainText("(changed)");
});

test("xlsx survey profiles without the sales option", async ({ page }) => {
  await page.goto("/upload");
  await page.locator('input[type="file"]').setInputFiles(SURVEY_XLSX);
  await expect(page.getByText("600 rows · 11 columns")).toBeVisible();
  await expect(page.getByRole("button", { name: "Explore" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Open sales dashboard" })).toHaveCount(0);
});

test("sales sample offers both explorer and sales dashboard", async ({ page }) => {
  await page.goto("/upload");
  await page.getByRole("button", { name: "Try Retail sales" }).click();
  await expect(page.getByRole("button", { name: "Open sales dashboard" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Explore" })).toBeVisible();
});
```

(Each override `<select>` has `aria-label="Type of {column}"`.)

- [ ] **Step 3: Run** `npm.cmd run build` with `NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:8100`, then `npm.cmd run test:e2e -- --workers=2 upload explorer` → new tests FAIL, sales tests FAIL (no button yet).
- [ ] **Step 4: Implement** `SalesWorkspace` (move code), `ProfileView`, new `UploadWorkspace`, page copy.
- [ ] **Step 5: Run** lint, typecheck, vitest, build, `npm.cmd run test:e2e -- --workers=2 upload explorer` → PASS on desktop and mobile projects.
- [ ] **Step 6: Commit** `feat(frontend): generic upload with column profile and sales template switch`

---

### Task 4: Chart primitives

**Files:**
- Create: `frontend/src/lib/explore/geometry.ts`, `geometry.test.ts`
- Create: `frontend/src/components/explorer/charts/{Histogram,CategoryBars,Heatmap,LineChart}.tsx`

**Interfaces:**
- Produces in `geometry.ts`:
  - `barWidths(counts: number[]): number[]` — percent of the max (0–100), all zeros → all 0.
  - `lineSegments(values: (number | null)[], width: number, height: number): string[]` — one SVG path `d` per run of non-null values (a `null` or a period with `count === 0` passed as `null` breaks the line, like M5); y scaled to [min(0, min), max]; a single-point run yields an `M x y h0` dot path.
  - `heatStyle(value: number | null, diverging: boolean): { tone: "accent" | "warn" | "none"; opacity: number }` — diverging (Spearman −1..1): positive accent, negative warn, opacity `0.15 + 0.85·|v|`; sequential (Cramér's V 0..1): accent; `null` → `"none"`.
  - `HEATMAP_MAX = 12`.
- Produces components (all `"use client"`, props only, no fetching):
  - `Histogram({ bins, label }: { bins: HistogramBin[]; label: string })` — SVG bars; focus/hover shows "start–end: count" detail line; table view (Range, Rows).
  - `CategoryBars({ column, values, total, filterable, isActive, onPick })` with `values: ValueCount[]`, `total: number` (present count, for the "n of total" label only), `filterable: boolean`, `isActive(value): boolean`, `onPick(value: string)`. When `filterable`, each row is a `<button aria-pressed>` with accessible name "Filter {column} = {value}"; otherwise a focusable `<li>` like `BarList`. Table view (Value, Rows).
  - `Heatmap({ labels, matrix, diverging, caption })` — HTML grid, first `HEATMAP_MAX` labels; cell text is the value with 2 decimals or "n/a" (colour is never the only cue); note "Showing the first 12 of N." when capped; table view lists every cell shown.
  - `LineChart({ periods, series, label })` with `series: (number | null)[]` aligned to `periods: string[]`; uses `lineSegments`; hover/focus on a period shows "period: value" (formatted with `formatNumber`, "no rows" for null); table view.

- [ ] **Step 1: Write failing tests**

```ts
expect(barWidths([5, 10, 0])).toEqual([50, 100, 0]);
expect(barWidths([0, 0])).toEqual([0, 0]);
expect(lineSegments([1, 2, null, 4, 5], 100, 50)).toHaveLength(2);
expect(lineSegments([null, null], 100, 50)).toEqual([]);
expect(lineSegments([3], 100, 50)[0]).toMatch(/h0/);
expect(heatStyle(-0.5, true)).toEqual({ tone: "warn", opacity: 0.575 });
expect(heatStyle(0.2, false).tone).toBe("accent");
expect(heatStyle(null, true)).toEqual({ tone: "none", opacity: 0 });
```

- [ ] **Step 2: Run** `npm.cmd test -- geometry` → FAIL.
- [ ] **Step 3: Implement** `geometry.ts`, then the four components (reuse `BarList` styling classes and the `<details>` table idiom from `GroupTable.tsx`).
- [ ] **Step 4: Run** `npm.cmd test`, lint, typecheck → PASS.
- [ ] **Step 5: Commit** `feat(frontend): hand-made explorer charts`

---

### Task 5: Explorer shell, pages, cross-filter, motion

**Files:**
- Create: `frontend/src/components/explorer/Explorer.tsx`, `explorer.css`, `pages/{Overview,Columns,Relationships,Trends}Page.tsx`
- Modify: `frontend/src/components/upload/UploadWorkspace.tsx` (mount `Explorer`)
- Test: `frontend/e2e/explorer.spec.ts`

**Interfaces:**
- Consumes: `exploreDataset`, Task 2 helpers, Task 4 charts.
- Produces: `Explorer({ file, sheet, overrides, totalRows, onBack }: { file: File; sheet: string | null; overrides: KindOverrides; totalRows: number; onBack(): void })`.
- Page props: each page receives `{ data: ExploreResponse; filters: FilterClause[]; onPick(column: string, value: string): void }`.

Behaviour:
- `Explorer` owns `filters` and `page: "overview" | "columns" | "relationships" | "trends"`. Fetches on mount and whenever `filters` change (abort previous; keep showing the last data dimmed with `aria-busy` while loading; error block with "Try again").
- Shell: `<nav aria-label="Explorer pages">` with buttons (`aria-current="page"` on the active one). ≥ 1024 px: left sidebar; below: fixed bottom tab bar (`min-h-11` targets, page content gets bottom padding so the bar never covers it). "Trends" only when `data.time !== null`; if the current page disappears after a filter, fall back to Overview.
- Filter chips row above the page: one chip per clause, text `describeFilter`, button "Remove filter {text}"; "Clear filters" when ≥ 1. Rows line: "{overview.rows} of {totalRows} rows" when filtered.
- **Overview:** KPIs as `<dl>` (Rows, Columns, Completeness `formatPct`, Duplicate rows), kinds breakdown, insights (`describeExploreInsight`) and limitations (`describeLimitation`); `no_rows_after_filters` shows a "Clear filters" button.
- **Columns:** text input "Filter columns by name" (client-side, by name only); one card per `data.profile.columns`: name, kind badge, missing %, distinct; `numeric` → `Histogram` + min/median/mean/max/std via `formatNumber`; `temporal` → min, max, span days; `top_values` → `CategoryBars` with `filterable = role === "dimension"`.
- **Relationships:** `Heatmap` for Spearman (diverging) when ≥ 2 measures and Cramér's V (sequential) when ≥ 2 dimensions; `top_pairs` list with method name and the sentence "Association, not causation."; group comparison: `<select>` over `data.groups` ("{measure} by {dimension}"), table of groups (value, n, mean, median), rows with `small` flagged "n < 5"; a bar per group from `mean` via `barWidths` (null mean → no bar).
- **Trends:** `<select>` "Show" with "Row count" + each key of `periods[0].sums`; `LineChart` with `count` (count 0 → `null`) or the chosen sum; grain shown ("per month").
- Motion (`explorer.css`, imported by `Explorer.tsx`): page enter `translateX(12px)` + opacity over 200 ms ease-out, keyed by page; lists with class `ex-focus` dim siblings to 0.55 on hover/focus-within. Both only under `prefers-reduced-motion: no-preference`.

- [ ] **Step 1: Write failing E2E** (append to `e2e/explorer.spec.ts`)

```ts
/** Rows per country in the survey CSV, counted here, independently of the backend. */
function countryCount(country: string): number {
  const [header, ...rows] = readFileSync(SURVEY, "utf8").trim().split(/\r?\n/);
  const index = header.split(",").indexOf("country");
  return rows.filter((r) => r.split(",")[index] === country).length;
}

test("explores the survey: pages, cross-filter, accessibility", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("nexus-theme", "light"));
  const errors = collectErrors(page);
  await page.goto("/upload");
  await page.getByRole("button", { name: "Try Customer survey" }).click();
  await page.getByRole("button", { name: "Explore" }).click();
  const nav = page.getByRole("navigation", { name: "Explorer pages" });
  await expect(page.locator("dt", { hasText: /^Rows$/ }).locator("xpath=following-sibling::dd[1]")).toHaveText("600");

  await nav.getByRole("button", { name: "Columns" }).click();
  await page.getByRole("button", { name: "Filter country = Germany" }).click();
  await expect(page.getByText(`${countryCount("Germany")} of 600 rows`)).toBeVisible();
  await expect(page.getByRole("button", { name: "Remove filter country = Germany" })).toBeVisible();

  for (const name of ["Relationships", "Trends", "Overview"]) {
    await nav.getByRole("button", { name }).click();
    await expect(nav.getByRole("button", { name })).toHaveAttribute("aria-current", "page");
  }
  await expectNoHorizontalScroll(page);
  await expectNoSeriousA11yViolations(page);
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByText("of 600 rows")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("explorer has no serious accessibility violations in the dark theme", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("nexus-theme", "dark"));
  await page.goto("/upload");
  await page.getByRole("button", { name: "Try Customer survey" }).click();
  await page.getByRole("button", { name: "Explore" }).click();
  await page.getByRole("navigation", { name: "Explorer pages" }).getByRole("button", { name: "Relationships" }).click();
  await expectNoSeriousA11yViolations(page);
});
```

- [ ] **Step 2: Rebuild (E2E env) and run** `npm.cmd run test:e2e -- --workers=2 explorer` → new tests FAIL.
- [ ] **Step 3: Implement** `Explorer`, the four pages, `explorer.css`; mount in `UploadWorkspace`.
- [ ] **Step 4: Run** lint, typecheck, vitest, rebuild, full `npm.cmd run test:e2e -- --workers=2` → all PASS (existing 23 + 1 skip + new). Close the Playwright MCP browser first.
- [ ] **Step 5: Browser check** (prod build): survey CSV and XLSX at 1440 and 390, both themes, reduced motion on, a filter that empties the data (Review Focus 1) shows the limitation and "Clear filters"; sales sample still opens the sales dashboard with the same revenue.
- [ ] **Step 6: Commit** `feat(frontend): explorer shell with overview, columns, relationships and trends`

---

### Task 6: Docs and release checks

**Files:**
- Modify: `docs/QA.md` (new E2E list), `README.md` (feature row: generic explorer, CSV/XLSX), `docs/METRICS.md` only if a UI rule needs stating (e.g. heatmap cap 12).

- [ ] **Step 1: Update docs** as listed.
- [ ] **Step 2: Full verification**: `npm.cmd run lint`, `npm.cmd run typecheck`, `npm.cmd test`, `npm.cmd run build`, `npm.cmd run test:e2e -- --workers=2`, `npm.cmd audit`; backend `backend\.venv\Scripts\python.exe -m pytest` from `backend/` (unchanged, 288 expected).
- [ ] **Step 3: Rebuild `.next` for normal use** (local `.next` is the E2E build) only if the user wants to run it locally.
- [ ] **Step 4: Commit** `docs: explorer UI in QA and README`
- [ ] **Step 5: Update `CLAUDE.md` status** (M11b done, counts, branch) — it is gitignored, no commit.
