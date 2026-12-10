# M14b Dashboard UI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. In this repo: executing-plans, native, no subagents (CLAUDE.md).

**Goal:** Turn the M14a dashboard pack into the first explorer page: a living headline, a summary that speaks, KPIs and six finding blocks that cross-filter, brush, drill down and explain themselves ("Why?") with no network wait, editable, undoable and remembered per file.

**Architecture:** The page fetches `POST /datasets/dashboard` once per file/sheet/overrides. Pure TypeScript in `lib/pack/` combines the cube with `BigInt` (add, divide, half-up) and is proven equal to Python by the parity fixture. `lib/dashboard/` holds the state reducer (history of 50) and `localStorage`. React components in `components/dashboard-v2/` only draw what `lib/pack` returns and turn finding parameters into en/es/fr sentences.

**Tech Stack:** Next.js 16.4.6 + React 19.3 (read `frontend/AGENTS.md` and the matching guide in `node_modules/next/dist/docs/` before writing Next.js code), TypeScript, Tailwind 4, vitest 5, Playwright 1.65 + axe; backend FastAPI + pandas (Task 1 only). No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-10-m14-creative-dashboard-design.md` (sections 2–5 and 10; M14b line of "Split into sessions"). Pack contract: `docs/METRICS.md` "Dashboard pack", `backend/app/schemas/dashboard.py`.

**Branch:** `feat/m14b-dashboard` from `main` (38584ac). Sessions: **S1** = Tasks 1–3, **S2** = Tasks 4–6, **S3** = Tasks 7–9 + final review. One session per run, commit + ledger line at each task end (ledger: `.superpowers/sdd/2026-12-10-m14b-dashboard/progress.md`).

## Global Constraints

- Number rule: Python computes every base number; the browser only adds counts/sums and divides. Every figure the browser derives (totals, means, shares, gaps, driver contributions) has a parity check against `frontend/src/lib/pack/__fixtures__/packs.json`.
- No floats in business figures: `bigint` for sums, exact rational compare for sorting, half-up rounding **away from zero** (Python `ROUND_HALF_UP`), negative zero printed without the sign (`"0.000000"`, never `"-0.000000"`). Floats only for plot geometry (`toPlotNumber`).
- Other is a flag (code `len(values)` when `has_other`), missing is code `-1`. Neither is ever looked up as a label.
- Rows are never stored. `localStorage` key `nodux-dashboard:<fingerprint>`, schema `version: 1`; every read/write in try/catch; a bad, old or foreign entry is ignored (automatic layout).
- Undo history 50 steps. Ctrl+Z undo, Ctrl+Y and Ctrl+Shift+Z redo, ignored while focus is in an input/textarea/select.
- Interactions answered from the cube render in under 100 ms for a 20,000-cell pack. Only the association block (filters) and drill into Other / a dropped dimension use the network, each with a loading state.
- Text: dictionaries `dashboard` and `findings` (this milestone) in `lib/i18n/app/{en,es,fr}.ts`; numbers via `format.ts` with locale. Association sentences say "goes together with", never "causes"; Other is named "Other". English output of existing features unchanged.
- Visual: Big Shoulders (already `next/font` in `app/layout.tsx`) for the headline and KPI figures, Inter Tight for text; marks `#8b7bff`/`#5b3fd6`, highlight `var(--accent)`, below average `var(--warn)`; one bold element (the headline). No identical card grid with gradient washes, no all-caps eyebrows.
- Motion (bar widths, KPI count-up, line draw, FLIP reorder) is off under `prefers-reduced-motion` (`usePrefersReducedMotion`).
- Accessibility: every action by keyboard (brush: arrows + Shift), visible focus, a table view for every chart, axe serious/critical clean in both themes, no horizontal scroll at 390 px.
- Backend stays stateless; Render is not deployed in M14b (M14c deploys).
- Not in M14b (M14c): Ctrl+K, notes, zoom, PNG/PDF export, simulator, presentation mode, Ask dock and pinned Ask blocks. Do not reserve state fields for them: M14c reads v1 entries and fills defaults.

## Review Focus

1. **Filter that empties a block** (e.g. Germany × a month with no rows, or a group with n = 0): blocks show an empty state ("No rows for these filters"), KPIs show "—", sentences fall back to the empty template; nothing reads `null` as 0 or NaN. Test: `findings.test.ts › empty slice gives empty findings` (Task 3) + E2E brush to an empty range (Task 9).
2. **Stale or foreign saved state** (file re-profiled with overrides so block ids or codes vanish, a v0/garbage JSON, storage throwing in private mode): unknown blocks/filters dropped, page still opens. Test: `storage.test.ts › drops unknown blocks and codes`, `› returns null on garbage`, `› survives a throwing localStorage` (Task 4).
3. **Ties and Other in rankings** (two groups with the same exact mean; Other being the top group): order is exact rational, ties by code ascending; Other may win and is then named "Other (N values)". Test: `findings.test.ts › ties break by code` and `› Other can be top and is flagged` (Task 3).
4. **Negative and huge values** (edge case: negative sums, 7-decimal amounts rounded to scale 6, sums ≥ 10^18): exact strings, sign kept, `-0` normalised. Test: parity over the edge-case fixture (Task 2) + `decimal.test.ts › half-up away from zero on negatives` (Task 2).
5. **Weak file** (no dimension or no measure: layout starts with `overview`): headline is descriptive, no "Why?" button, no brush, no crash on empty `cube.dimensions`. Test: `findings.test.ts › weak pack headline is overview` (Task 3) and E2E `weak file` with a one-column CSV (Task 9).

---

## S1 — math and parity

### Task 1: Backend — layout variety + richer parity fixture

**Files:**
- Modify: `backend/app/services/dashboard_pack.py` (`pick_layout`)
- Modify: `backend/scripts/make_pack_fixtures.py` (`mean_text`, `_answer`)
- Modify: `backend/tests/test_dashboard_pack.py`, `backend/tests/test_pack_fixtures.py`
- Regenerate: `frontend/src/lib/pack/__fixtures__/packs.json`
- Modify: `docs/METRICS.md` ("Layout, headline, KPIs", "Parity fixtures")

**Interfaces:**
- Produces (fixture, per check): `group_by.rows[code].share` (rows_i / rows, half-up 6 dp); `gap` and `drivers` when the check is not "all" (see Step 3). Consumed by Tasks 2–3.

- [ ] **Step 1: Write the failing tests**

```python
def test_layout_caps_repeated_types():
    # survey: distributions (0.3/0.15) used to fill 4 of 6 slots
    pack = build_survey_pack()
    types = [c.split(":")[0] for c in pack.layout]
    assert all(types.count(t) <= 2 for t in set(types) - {"rank_bars"})
    assert "rank_bars" in types

def test_layout_keeps_retail_order():
    assert build_retail_pack().layout[0] == "rank_bars:unit_cost:product:-"

def test_fixture_checks_carry_shares_gaps_drivers():
    case = load_fixture()["cases"][1]
    check = next(c for c in case["checks"] if c["where"])
    assert all("share" in g for g in check["group_by"]["rows"].values())
    assert re.fullmatch(r"-?\d+\.\d{6}", check["gap"])
    assert check["drivers"]  # {dimension: {code: "x.xxxxxx"}}

def test_mean_text_has_no_negative_zero():
    assert mean_text(-1, 6, 10) == "0.000000"
```

- [ ] **Step 2: Run** `backend\.venv\Scripts\python.exe -m pytest tests/test_dashboard_pack.py tests/test_pack_fixtures.py -q` from `backend/` — expected: the 4 new tests FAIL.

- [ ] **Step 3: Implement**
  - `pick_layout`: keep the existing rules and add: at most **2** blocks of any type except `rank_bars`; a skipped candidate stays skipped. Weak files (overview first) unchanged.
  - `mean_text` (and every new 6-dp text): after quantize, `if q == 0: q = abs(q)`.
  - `_answer` adds, from the pandas rows (not the cube):
    - `group_by.rows[code].share = rows_i / rows` (6 dp).
    - For checks other than "all", with `m = group_by.measure`, slice S (the check's rows) and reference R (all rows): `gap = (S_S·N_R − S_R·N_S) / (N_S·N_R·10^scale)` (exact, never the difference of two rounded means) and, for every cube dimension `d` not fixed by the check (not in `where`; the time dimension only when `time_range` is null), for each code `i` present in S: `drivers[d][str(i)] = (S_i·N_R − n_i·S_R) / (N_S·N_R·10^scale)` where `S_i, n_i` = sum and non-null count of m in group i inside S, `N_S, N_R` = non-null counts, `S_R` = reference sum. Exact `Fraction`, then half-up to 6 dp, no negative zero. Skip `drivers`/`gap` when `N_S == 0`.
  - Regenerate: `backend\.venv\Scripts\python.exe scripts/make_pack_fixtures.py`.
  - METRICS.md: add the variety rule and the three new fixture fields in one line each.

- [ ] **Step 4: Run** the full suite: `backend\.venv\Scripts\python.exe -m pytest -q --cov=app --cov-fail-under=90` — expected: all pass (421 + 4).

- [ ] **Step 5: Commit** `feat(api): layout variety cap and driver parity fixture`

### Task 2: `lib/pack` — types, decimal, cube + parity

**Files:**
- Create: `frontend/src/lib/api/dashboardTypes.ts` (pack types mirroring `schemas/dashboard.py` + `isDashboardPack(value: unknown): value is DashboardPack`)
- Create: `frontend/src/lib/pack/decimal.ts`, `frontend/src/lib/pack/cube.ts`
- Test: `frontend/src/lib/pack/decimal.test.ts`, `frontend/src/lib/pack/parity.test.ts`, `frontend/src/lib/pack/cube.test.ts`
- Modify: `frontend/tsconfig.json` (`"target": "ES2020"`, needed for `bigint` literals; Next transpiles via its own browserslist)

**Interfaces:**
- Produces (`decimal.ts`):
  - `divideHalfUp(num: bigint, den: bigint, places: number): string` — exact `num/den`, half-up away from zero, `places` digits, no negative zero; `den > 0n` required.
  - `scaledText(sum: bigint, scale: number): string` — exact decimal text (`-1367846.5378` style, trailing zeros kept to `scale`).
  - `meanText(sum: bigint, scale: number, n: number, places = 6): string | null` — `null` when `n === 0`.
  - `ratioText(part: number | bigint, whole: number | bigint, places = 4): string | null` — `null` when whole is 0.
  - `compareRatio(a: [bigint, bigint], b: [bigint, bigint]): -1 | 0 | 1` — exact `a0/a1` vs `b0/b1`, positive denominators.
- Produces (`cube.ts`):
  - `type Where = Record<string, number[]>` (OR inside a column, AND across), `type TimeRange = [number, number] | null` (inclusive codes of the time dimension, which is `dimensions[0]` when `kind === "time"`), `interface Slice { where: Where; time: TimeRange }`, `const ALL: Slice`.
  - `interface Totals { rows: number; n: number[]; s: bigint[] }`
  - `interface PackCube { dims: CubeDimension[]; measures: CubeMeasure[]; cells: { k: number[]; rows: number; n: number[]; s: bigint[] }[]; dimIndex: Map<string, number>; measureIndex: Map<string, number> }`
  - `prepareCube(cube: Cube): PackCube` (parses every `s` to `bigint` once)
  - `total(cube: PackCube, slice: Slice): Totals`
  - `groupBy(cube: PackCube, slice: Slice, dimension: string): Map<number, Totals>` (non-empty codes only, `-1` and Other included)
  - `series(cube: PackCube, slice: Slice): Totals[]` (one entry per time code `0..values.length-1`, empty periods with zeros; `[]` with no time dimension)
  - `codeKind(dim: CubeDimension, code: number): "value" | "other" | "missing"`
  - `sliceKey(slice: Slice): string` (stable string for memo keys)

- [ ] **Step 1: Write the failing tests**
  - `decimal.test.ts`: `divideHalfUp(5n, 2n, 0) === "3"`, `divideHalfUp(-5n, 2n, 0) === "-3"` ("half-up away from zero on negatives"), `divideHalfUp(-1n, 10_000_000n, 6) === "0.000000"`, `scaledText(-13678465378n, 6) === "-13678.465378"`, `scaledText(5n, 2) === "0.05"`, `meanText(10n, 0, 0) === null`, `ratioText(1, 3) === "0.3333"`, `compareRatio([1n, 3n], [2n, 6n]) === 0`.
  - `parity.test.ts`: for every case and every check in `packs.json` (import the JSON): build `slice = { where: check.where, time: check.time_range }`, then assert `total().rows === check.rows`; per measure `String(s[j]) === check.sums[m]` and `meanText(...) === check.means[m]`; for `groupBy(check.group_by.dimension)` every code key: `rows`, `meanText(...)` and `ratioText(rows_i, rows, 6) === share`. Also assert the set of codes equals the fixture's keys. Test name per check: `` `${case.sample} #${i} ${check.covers.join("+")}` `` (`it.each`).
  - `cube.test.ts`: `series` of the survey pack has 6 entries summing to 600 rows; `codeKind` returns `"other"` for `values.length` only when `has_other`, `"missing"` for `-1`; **perf**: a synthetic 20,000-cell cube (4 dims × 6 measures, built in the test) — median of 5 runs of `total` + 4 × `groupBy` + `series` under 100 ms.

- [ ] **Step 2: Run** `npm.cmd test -- src/lib/pack` from `frontend/` (PowerShell, not Git Bash) — expected: FAIL (modules missing).

- [ ] **Step 3: Implement** the signatures above. `groupBy`/`total` loop `cells` once with precomputed `[index, Set<number>]` tests; Other in `where` is just its code. `isDashboardPack` checks the top-level keys and `cube.cells` is an array (same depth as `isExploreResponse`).

- [ ] **Step 4: Run** `npm.cmd test -- src/lib/pack` — expected: PASS, every fixture check green. Then `npx.cmd --no-install tsc --noEmit` — clean.

- [ ] **Step 5: Commit** `feat(web): exact pack cube with BigInt parity tests`

### Task 3: `lib/pack` — findings and drivers

**Files:**
- Create: `frontend/src/lib/pack/findings.ts`, `frontend/src/lib/pack/drivers.ts`
- Test: `frontend/src/lib/pack/findings.test.ts`, `frontend/src/lib/pack/drivers.test.ts` (drivers parity reads `packs.json`)

**Interfaces:**
- Consumes: Task 2 (`PackCube`, `Slice`, `Totals`, decimal helpers).
- Produces (`drivers.ts`):
  - `interface Driver { dimension: string; code: number; contribution: string; rows: number; mean: string | null }`
  - `gapText(cube: PackCube, slice: Slice, reference: Slice, measure: string, places = 6): string | null`
  - `drivers(cube: PackCube, slice: Slice, reference: Slice, measure: string, places = 6): Driver[]` — formula of Task 1, over dimensions not fixed by the slice (a column in `slice.where` is fixed; the time dimension is fixed when `slice.time` is set); sorted by |exact contribution| desc, then dimension index, then code. `[]` when either non-null count is 0.
  - `topDrivers(list: Driver[], gapSign: -1 | 0 | 1, count = 2): Driver[]` — same sign as the gap only; `[]` for a zero gap.
- Produces (`findings.ts`), all values as display-ready decimal strings (2 dp for means/sums of scale > 0, sums of scale 0 as integers, ratios 4 dp):
  - `type Agg = "mean" | "sum"`; `const MIN_GROUP_ROWS = 5`; `const FLAT_CHANGE = "0.01"`.
  - `interface GroupStat { code: number; rows: number; n: number; value: string | null; share: string | null; rank: number; gap: string | null; small: boolean }` (`gap` = value − slice average; `small` = n < 5)
  - `rankFinding(cube, slice, measure: string, dimension: string, agg: Agg): { groups: GroupStat[]; top: GroupStat | null; bottom: GroupStat | null; average: string | null }` — missing code excluded; groups sorted by exact value desc, ties by code asc; `top`/`bottom` among non-small groups.
  - `trendFinding(cube, slice, measure: string | null, agg: Agg): { points: { code: number; value: string | null; rows: number }[]; first: number | null; last: number | null; change: string | null; changeRatio: string | null; direction: "up" | "down" | "flat" | null; best: number | null; worst: number | null }` — `measure === null` means row counts; flat when |changeRatio| < `FLAT_CHANGE`.
  - `shareFinding(cube, slice, dimension: string): { groups: GroupStat[]; top: GroupStat | null }` (value = row count, share = rows/slice rows).
  - `distributionFinding(pack: DashboardPack, cube, slice, measure: string): { source: "cube"; bars: GroupStat[]; mode: GroupStat | null } | { source: "all_rows"; histogram: HistogramBin[]; median: number | null } ` plus `{ sliceMean: string | null; allMean: string | null }` on both — `"cube"` when the measure is also a `scale` dimension of the cube (filters apply), else `extras[measure]` (labelled "all rows" by the UI).
  - `associationFinding(data: AssociationData, filtered: { value: number | null; n: number } | null): { strength: "strong" | "moderate" | "weak"; direction: "positive" | "negative"; value: number; n: number; filtered: boolean }` — strong ≥ 0.7, moderate ≥ 0.4 (|ρ|).
  - `kpiValues(pack, cube, slice): { spec: KpiSpec; value: string | null; all: string | null; gap: string | null }[]` — rows: count; mean: slice mean; share: `ratioText` of the code whose label is `spec.value`.
  - `parseCandidate(id: string): { type: BlockType; measure: string | null; dimension: string | null; second: string | null }`
  - `headlineFinding(pack, cube, slice, blockIds: string[]): { blockId: string; type: BlockType } | null` — the first visible block whose finding is non-empty (overview for weak files).

- [ ] **Step 1: Write the failing tests**
  - `drivers.test.ts` (parity): for every fixture check with `drivers`: `gapText(...) === check.gap` and, for each dimension/code, the `contribution` equals `check.drivers[d][code]`; the set of dimensions equals the fixture's. Plus `topDrivers` on the survey "Germany" check returns 2 drivers of the gap's sign.
  - `findings.test.ts`:
    - `rank finding matches the fixture`: retail all-rows `rankFinding(product, quantity, "mean")` top is code `10` (mean `3.078947` → value `"3.08"`), Other (code 12) present and flagged by `codeKind`.
    - `ties break by code`: hand-built 2-cell cube with equal means → order `[0, 1]`.
    - `Other can be top and is flagged`: hand-built cube where code `len(values)` has the highest mean → `top.code === values.length`.
    - `empty slice gives empty findings`: slice with an impossible time range → `top === null`, `average === null`, `trendFinding.direction === null`, KPI values `null`.
    - `trend direction`: survey `trendFinding(age)` returns 6 points and a direction; row-count trend (`measure: null`) sums to the slice rows.
    - `distribution falls back to all rows`: survey `nps` (not a cube dimension) → `source === "all_rows"`; edge `qty` (scale dimension) → `source === "cube"`.
    - `weak pack headline is overview`: pack with `layout[0] === "overview:-:-:-"` and no dimensions → `headlineFinding(...).type === "overview"`.

- [ ] **Step 2: Run** `npm.cmd test -- src/lib/pack` — expected: new tests FAIL.
- [ ] **Step 3: Implement** the signatures above; values via `meanText`/`divideHalfUp` at display places straight from the parts (never round an already-rounded text).
- [ ] **Step 4: Run** `npm.cmd test -- src/lib/pack` and `npx.cmd --no-install tsc --noEmit` — PASS / clean.
- [ ] **Step 5: Commit** `feat(web): dashboard findings and exact drivers`. Update CLAUDE.md status (S1 done), ledger, tell the user to `/clear`.

---

## S2 — page, state, blocks

### Task 4: API client + dashboard state, history, storage

**Files:**
- Modify: `frontend/src/lib/api/client.ts` (add `dashboardPack`)
- Create: `frontend/src/lib/dashboard/state.ts`, `frontend/src/lib/dashboard/storage.ts`, `frontend/src/lib/dashboard/useDashboardState.ts`
- Test: `frontend/src/lib/dashboard/state.test.ts`, `frontend/src/lib/dashboard/storage.test.ts`, `frontend/src/lib/api/client.test.ts` (one case)

**Interfaces:**
- Produces:
  - `dashboardPack(file: File, options: { sheet: string | null; overrides: KindOverrides }, signal?: AbortSignal): Promise<DashboardPack>` (form = `tableForm` without filters; invalid body → `ApiError` like `exploreDataset`).
  - `state.ts`:
    ```ts
    type Width = "half" | "full";
    interface BlockState { id: string; width: Width; view: "chart" | "table"; hidden: boolean; agg: Agg }
    interface DrillStep { dimension: string; code: number }
    interface DashboardState { version: 1; blocks: BlockState[]; where: Where; time: TimeRange; drill: { blockId: string; steps: DrillStep[] } | null }
    type Action =
      | { type: "move"; id: string; to: number } | { type: "setWidth"; id: string; width: Width }
      | { type: "setView"; id: string; view: "chart" | "table" } | { type: "setAgg"; id: string; agg: Agg }
      | { type: "hide"; id: string } | { type: "show"; id: string }
      | { type: "toggleFilter"; column: string; code: number } | { type: "removeFilter"; column: string }
      | { type: "setTime"; range: TimeRange } | { type: "clearFilters" }
      | { type: "drill"; blockId: string; step: DrillStep } | { type: "drillTo"; depth: number }
      | { type: "restore" };
    interface History { past: DashboardState[]; present: DashboardState; future: DashboardState[] }
    ```
    `autoState(pack: DashboardPack): DashboardState` (blocks from `pack.layout`; `trend` and `overview` full width, others half; view chart; agg mean; no filters), `reduce(history: History, action: Action | { type: "undo" } | { type: "redo" }, auto: DashboardState): History` (no-op actions do not push history; `past` capped at 50; `restore` = auto blocks and no filters/drill, undoable), `sliceOf(state: DashboardState): Slice` (where + drill steps merged; drill step codes replace the column's where codes).
  - `storage.ts`: `STORAGE_PREFIX = "nodux-dashboard:"`, `loadState(fingerprint: string, pack: DashboardPack): DashboardState | null`, `saveState(fingerprint: string, state: DashboardState): void`. Load drops blocks whose id is not a pack candidate, filter columns not in the cube, codes outside `-1..values.length` (Other code only when `has_other`), a time range outside the time codes, a drill whose block is gone; returns `null` when no valid block is left or `version !== 1`. Hidden-but-valid blocks stay hidden.
  - `useDashboardState(pack: DashboardPack): { state: DashboardState; dispatch(action): void; canUndo: boolean; canRedo: boolean }` — loads once per fingerprint, saves 300 ms after the last change, binds Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z on `window` (ignored in inputs).

- [ ] **Step 1: Write the failing tests**
  - `state.test.ts`: `move` reorders; `toggleFilter` twice removes the column; `undo` after `setWidth` restores; redo replays; a new action clears `future`; 60 actions keep `past.length === 50`; `restore` then `undo` returns the edited layout; `drill` then `drillTo(0)` clears; `sliceOf` merges a drill step over a where filter on the same column.
  - `storage.test.ts`: round trip; `drops unknown blocks and codes`; `returns null on garbage` (`"{"`, `{"version":0}`, `[]`); `survives a throwing localStorage` (stub `getItem`/`setItem` that throw → `loadState` returns `null`, `saveState` does not throw); the stored JSON has no key other than `version, blocks, where, time, drill` (no rows).
  - `client.test.ts`: `dashboardPack` posts to `/datasets/dashboard` with `file`, `sheet`, `overrides` and rejects a non-pack body with `ApiError`.
- [ ] **Step 2: Run** `npm.cmd test -- src/lib/dashboard src/lib/api` — FAIL.
- [ ] **Step 3: Implement** as specified.
- [ ] **Step 4: Run** the same + `tsc` — PASS / clean.
- [ ] **Step 5: Commit** `feat(web): dashboard state with undo history and per-file storage`

### Task 5: Dashboard page shell — headline, summary, KPIs, block frames

**Files:**
- Create: `frontend/src/components/dashboard-v2/{DashboardPage,Headline,KpiStrip,BlockFrame,FilterBar,blockText}.tsx`, `frontend/src/components/dashboard-v2/dashboard.css`
- Modify: `frontend/src/components/explorer/Explorer.tsx` (page `"dashboard"` first, replaces `"overview"`), `frontend/src/lib/i18n/app/{en,es,fr}.ts` (`explorer.pages.dashboard`; new `dashboard` and `findings` sections; remove `pages.overview`)
- Test: `frontend/src/components/dashboard-v2/blockText.test.ts`, `frontend/src/lib/i18n/app/app.test.ts` (key parity already enforced: extend if it lists sections)

**Interfaces:**
- Consumes: Tasks 2–4.
- Produces:
  - `blockText(t: AppMessages, locale: Locale, pack: DashboardPack, cube: PackCube, block: BlockState, slice: Slice): { title: string; why: string; source: string; words: { column: string; code: number; text: string }[] }` — pure; `words` are the dimension labels inside the sentences (for hover/click in Task 7).
  - `labelText(t, locale, dim: CubeDimension, code: number, grain: Grain | null): string` — value label; Other → `fill(t.dashboard.other, { count })` ("Other ({count} values)"); missing → `t.dashboard.missing`; time codes via `formatMonth`/`formatDate`/year text.
  - `<DashboardPage file sheet overrides explore={ExploreResponse | null} />` — fetches the pack (abort on change, loading / error + retry like `Explorer`), then renders: file line, `<Headline>`, summary (first sentence of the first three visible blocks after the headline block), `<FilterBar>` (chips per where column + time chip + drill breadcrumbs "All › …", each removable; "Clear"), `<KpiStrip>`, the block grid (`BlockFrame` per visible block, CSS grid 2 columns ≥ 1024 px, `full` spans 2), "Hidden blocks" list with Show buttons, "Restore automatic layout", and the existing `<OverviewPage>` as "About this data" when `explore?.filters.length === 0` (else one line + button to clear the explorer filters).
  - Explorer: nav `["dashboard", "columns", "relationships", "trends"?, "ask"]`; on the dashboard page the explorer filter chips, row line and export button are hidden (the dashboard has its own filters; ruling: the two filter sets stay separate because Other/missing codes have no `/explore` clause).
- English copy (es/fr written by the builder, same slots):
  - `findings.rank.title.mean`: "{top} has the highest {measure}"; `.sum`: "{top} leads in total {measure}"; `.why`: "{top} is {gap} above the average of {average}; {bottom} is lowest at {bottomValue}."
  - `findings.trend.title.up` "{measure} rose {change} from {first} to {last}", `.down` "{measure} fell {change} from {first} to {last}", `.flat` "{measure} stayed close to {value}"; rows variant uses "Rows" as measure; `.why` "Best period: {best}. Weakest: {worst}."
  - `findings.share.title` "{top} makes up {share} of rows"; `.why` "{count} groups; the smallest is {bottom} at {bottomShare}."
  - `findings.distribution.title.scale` "Most {measure} answers are {mode}"; `.histogram` "{measure} centres on {median}"; `.why` "Average {sliceMean} here, {allMean} on all rows."
  - `findings.association.title` "{a} goes together with {b}"; `.why` "{strength} {direction} link (ρ = {value}, {n} rows). It shows they move together, not that one causes the other."
  - `findings.overview.title` "{rows} rows across {columns} columns"; `.why` "No measure and group pair to compare, so here is how the data looks."
  - `findings.empty` "No rows match these filters."; `dashboard.source` "{rows} rows · {filters}" / "{rows} rows · all rows"; `dashboard.allRowsNote` "All rows: this chart does not follow filters."

- [ ] **Step 1: Write the failing tests** `blockText.test.ts`: survey all-rows en — the `share:-:gender:-` title is the `share.title` template filled with the top gender label and a `%` share; retail `rank_bars:unit_cost:product:-` with `agg: "sum"` uses `rank.title.sum`; an empty slice gives `title === t.findings.empty`; Other label in es is the es template with the count; association title contains no "cause" except in the "not that one causes" clause (assert en title exactly "satisfaction goes together with nps"); es/fr outputs contain no English template text (compare against en strings).
- [ ] **Step 2: Run** `npm.cmd test -- src/components/dashboard-v2 src/lib/i18n` — FAIL.
- [ ] **Step 3: Implement** the components. `BlockFrame` = `<section aria-labelledby>` with conclusion title (h3), why line, a chart slot (placeholder `TableView` until Task 6), source line, and a menu button (items wired in Task 8). Headline in Big Shoulders, `clamp(1.75rem, 4vw, 3rem)`; KPI figures Big Shoulders tabular; everything else quiet. Each KPI shows its value, the gap to all rows when filters are active ("+0.42 vs all rows"), and a sparkline when the pack has a time dimension (`series` of the KPI measure mean per period; row counts for the rows KPI; boolean share per period for a share KPI; `linePath` from Task 6, so Task 5 draws it after Task 6 lands or uses a plain polyline first). Count-up: animate the plot number over 400 ms with `requestAnimationFrame`, last frame = the exact formatted string; none under reduced motion.
- [ ] **Step 4: Run** `npm.cmd test`, `npm.cmd run lint`, `npm.cmd run typecheck` — all pass. Browser check (Playwright script, prod build with API): survey + retail samples open on the Dashboard page, both themes, 390 and 1440 — screenshot cropped, one look.
- [ ] **Step 5: Commit** `feat(web): dashboard page with living headline, KPIs and finding blocks`

### Task 6: Block charts with table views

**Files:**
- Create: `frontend/src/components/dashboard-v2/charts/{RankBars,TrendLine,Distribution,ShareBars,Association,OverviewBlock,BlockTable}.tsx`
- Modify: `DashboardPage.tsx`/`BlockFrame.tsx` (chart by block type, view toggle), `dashboard.css`, i18n `dashboard`
- Test: `frontend/src/components/dashboard-v2/charts/geometry.test.ts` (+ `charts/geometry.ts`)

**Interfaces:**
- Consumes: Task 3 findings; `lib/explore/geometry.ts` helpers where they fit.
- Produces:
  - `divergingBars(groups: GroupStat[], average: string | null, width: number): { code: number; x: number; w: number; side: "below" | "above" | "equal" }[]` — bars start at the average line; plot numbers via `toPlotNumber`.
  - `linePath(points: { value: string | null }[], width: number, height: number): string` — breaks at `null` (gap, like M5).
  - Every chart takes `{ finding, labels: (code: number) => string, highlight: HoverTarget | null, selected: number[], onHover, onPick }` (handlers wired in Task 7; Task 6 passes no-ops).
  - `BlockTable`: one `<table>` per block type (columns: label, value, rows, share, gap) — the "table view".
  - `Association`: SVG scatter of `pack.associations` points (thin dots, `opacity .35`), ρ and n; under filters (where/time non-empty and expressible) it calls `exploreDataset(file, { sheet, overrides, filters: toClauses(...) })` and shows the filtered ρ from `relationships.spearman`, with a loading line; points stay "all rows" (labelled). `toClauses(cube, slice, grain): FilterClause[] | null` (in `lib/pack/clauses.ts`, tested): `in` per where column with real labels, `between` on the time column with the first day of the start period and the last day of the end period; `null` when any code is Other or missing (block says "can't follow this filter").
  - `OverviewBlock`: rows, columns, completeness from `explore.overview` when unfiltered, column kinds count.
- Axis copy (`dashboard.axis`): "below average", "average", "above average".

- [ ] **Step 1: Write the failing tests** `geometry.test.ts`: a group equal to the average has `w === 0` and `side "equal"`; below groups end at the average x; `linePath` with a `null` in the middle has two `M` commands. `clauses.test.ts`: survey where `{country:[3]}` + time `[1,2]` → `[{column:"country",op:"in",value:["Germany"]},{column:"submitted_at",op:"between",value:["2026-06-01","2026-07-31"]}]`; any Other/missing code → `null`.
- [ ] **Step 2: Run** `npm.cmd test -- src/components/dashboard-v2 src/lib/pack` — FAIL.
- [ ] **Step 3: Implement** the charts (dataviz skill: thin marks, recessive grid, text in text colours, legend only for 2+ series). Mean/sum toggle on `rank_bars` and `trend` dispatches `setAgg`. Motion: bar widths and line draw via CSS transitions, off under reduced motion.
- [ ] **Step 4: Run** `npm.cmd test`, lint, typecheck — pass. Browser check both samples + edge cases sample (`edge-cases` is fixture-only; use survey/retail), both themes, 390/1440; axe via a quick Playwright script — 0 serious/critical.
- [ ] **Step 5: Commit** `feat(web): dashboard charts with table views`. Update CLAUDE.md (S2 done), ledger, `/clear`.

---

## S3 — interactions, editing, release checks

### Task 7: Hover link, cross-filter, brush, tooltips, drill-down, Why?

**Files:**
- Create: `frontend/src/components/dashboard-v2/{HoverContext,Tooltip,WhyPopover,DrillMenu}.tsx`, `frontend/src/components/dashboard-v2/charts/Brush.tsx`, `frontend/src/lib/dashboard/brush.ts`
- Modify: charts (wire `onHover`/`onPick`), `Headline.tsx` (summary words as buttons), `KpiStrip.tsx` (Why?), `BlockFrame.tsx`, i18n `dashboard`/`findings` (`drivers` sentences live in `findings.drivers`)
- Test: `frontend/src/lib/dashboard/brush.test.ts`, `frontend/src/components/dashboard-v2/whyText.test.ts`

**Interfaces:**
- Consumes: Tasks 3–6.
- Produces:
  - `HoverTarget = { column: string; code: number }`; `HoverProvider` + `useHover()`: blocks with the same dimension draw that code with `--accent` and dim others to `.35`; summary words with the same column/code underline-highlight. Hover never touches the reducer (no history).
  - Click / Enter / Space on a bar or summary word → `toggleFilter`. The block whose dimension is filtered keeps all its values, selected one highlighted (its own slice ignores its own column: `sliceWithout(slice, column)` in `cube.ts`); every other block, KPI and sentence uses the full slice.
  - `brushRange(startX: number, endX: number, xs: number[]): TimeRange` and `brushKey(range: TimeRange, key: "ArrowLeft" | "ArrowRight", shift: boolean, count: number): TimeRange` — arrows move the whole range by one period, Shift+arrows move the end; Escape → `setTime(null)`. Dispatch `setTime` on pointerup / keyup only. Brush on the trend block only, focusable track with `aria-label` and `aria-valuetext` "{from} – {to}".
  - Tooltip (pointer and focus): label, value, rank "{rank} of {count}", share of rows, gap to the average, rows — all from `GroupStat`.
  - Drill: bar menu "Drill down by …" lists cube dimensions not in the block and not in the drill path (`dispatch({type:"drill"})`; the drilled block regroups by that dimension; breadcrumbs in `FilterBar`); double-click = first listed dimension. Drill into the Other code or by a `dropped_dimensions` column → `askDataset(file, { query })` with `group_by: [column]`, the slice as clauses (`toClauses`; for "inside Other": one `ne` clause per kept value of that column) — loading state, result as a fixed table labelled with its filters; if `toClauses` returns `null`, the item is disabled with a reason. Verify once against `/query` on the retail sample that "inside Other" rows equal the cube's Other rows (if `ne` drops or keeps blanks differently, record a ruling and exclude missing explicitly).
  - `whyText(t, locale, cube, labels, gap: string, list: Driver[]): string[]` — one sentence per top driver: `findings.drivers.line` "{group} ({dimension}) pulls the average {direction} by {contribution}" + mini bar; zero gap → `findings.drivers.none`. "Why?" on: each mean KPI when filters are active (slice vs all rows), each `rank_bars` top group (group slice vs all rows), each `trend` (last vs first period).
- [ ] **Step 1: Write the failing tests** `brush.test.ts` (drag right-to-left gives ordered codes; Shift+ArrowRight at the last period stays; plain ArrowLeft at 0 stays); `whyText.test.ts` (survey Germany: 2 lines, en sentence filled with fixture contribution formatted 2 dp; zero gap → `none` text); `cube.test.ts › sliceWithout keeps the other columns`.
- [ ] **Step 2: Run** `npm.cmd test` — new tests FAIL.
- [ ] **Step 3: Implement** as specified. Keyboard: bars are buttons in a roving-tabindex group (arrows move, Enter picks, `m` or menu button opens the bar menu).
- [ ] **Step 4: Run** `npm.cmd test`, lint, typecheck — pass. Measure in the browser (`performance.now()` around a cross-filter on a synthetic 20k-cell pack is covered by Task 2; here check one survey click in DevTools Performance: render < 100 ms).
- [ ] **Step 5: Commit** `feat(web): linked hover, cross-filter, brush, drill-down and Why?`

### Task 8: Editing — menu, drag reorder, widths, hide/restore, undo/redo

**Files:**
- Create: `frontend/src/components/dashboard-v2/{BlockMenu,useFlip,useDragReorder}.ts(x)`
- Modify: `BlockFrame.tsx`, `DashboardPage.tsx` (undo/redo buttons + live region), i18n `dashboard`
- Test: `frontend/src/components/dashboard-v2/dropIndex.test.ts` (+ `dropIndex.ts`)

**Interfaces:**
- Consumes: Task 4 actions.
- Produces:
  - Block menu (button with `aria-haspopup="menu"`, arrow keys, Esc returns focus): Move up, Move down, Full width / Half width, Show table / Show chart, Mean / Sum (rank_bars, trend), Hide. Every item dispatches one action.
  - `dropIndex(pointerY: number, pointerX: number, rects: DOMRect[], from: number): number` — target index for a drag; drag handle only when `(hover: hover) and (pointer: fine)`; touch uses the menu.
  - `useFlip(keys: string[])` — animates position changes (transform only) after reorder, skipped under reduced motion.
  - Undo / Redo buttons (disabled per `canUndo`/`canRedo`) and an `aria-live="polite"` line naming the undone action (`dashboard.undone` "Undone: {action}").
- [ ] **Step 1: Write the failing test** `dropIndex.test.ts`: pointer above the first rect → 0; between rects 2 and 3 → 2; same slot → `from`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** `npm.cmd test`, lint, typecheck — pass; browser: reorder by drag (desktop) and by menu (390 px), hide + restore + Ctrl+Z, reload → layout and filters come back.
- [ ] **Step 5: Commit** `feat(web): editable dashboard with drag, menu and undo`

### Task 9: E2E, docs, release checks

**Files:**
- Create: `frontend/e2e/dashboard.spec.ts`, `frontend/e2e/fixtures/one-column.csv`
- Modify: `frontend/e2e/{explorer,ask,i18n}.spec.ts` (Overview → Dashboard; "About this data" holds the old overview checks), `docs/QA.md`, `docs/METRICS.md` (new "Dashboard UI" section: which figures follow filters, which are "all rows", the network-bound cases, storage key), `NEXUS_BI_ROADMAP.md` (M14b row), `README.md` (feature line), `CLAUDE.md` status

- [ ] **Step 1: Write the E2E tests** (`dashboard.spec.ts`, desktop + mobile projects):
  - `survey opens on the dashboard`: headline visible, 5 KPIs, 6 blocks; KPI rows "600".
  - `cross-filter recomputes`: click "Germany" in the country share block → chip "country: Germany", KPI rows equals `countryCount("Germany")` (same helper as explorer.spec, computed from the CSV in the test), the share block still lists 6 countries.
  - `brush and keyboard`: focus the trend brush, Shift+ArrowLeft twice, chip shows a month range; brushing to a range with no rows shows "No rows match these filters." (Review Focus 1).
  - `undo, redo and memory`: hide a block, Ctrl+Z → back, Ctrl+Y → hidden, reload with the same file → still hidden; "Restore automatic layout" → shown.
  - `drill and Why?`: retail rank block → drill by region → breadcrumb "All › …"; "Why?" popover lists 2 lines.
  - `weak file`: upload `one-column.csv` → descriptive headline, no "Why?" (Review Focus 5).
  - `es and fr`: dashboard texts in locale, no English template left (reuse i18n.spec leftover scan, add "Dashboard", "Other", "rows" to its list).
  - axe serious/critical in dark and light; no horizontal scroll at 390; console errors empty.
- [ ] **Step 2: Run** `npm.cmd run build` with `NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:8100`, then `npm.cmd run test:e2e -- --workers=2` — fix until all pass (expect ~85 + 1 skip). Close the Playwright MCP browser first.
- [ ] **Step 3: Full checks:** `backend\.venv\Scripts\python.exe -m pytest -q --cov=app --cov-fail-under=90`, `npm.cmd test`, `npm.cmd run lint`, `npm.cmd run typecheck`, `npm.cmd audit`, Lighthouse mobile on the landing (prod, port 3100) ≥ 95 perf, and check the landing JS does not include `dashboard-v2` (build output / `Network` on `/`).
- [ ] **Step 4: Docs** as listed above (each one short; METRICS "Dashboard UI" ≤ 15 lines).
- [ ] **Step 5: Final review** (self-review against spec sections 2–5, 10 and this plan's Review Focus; rulings in the ledger), then commit `test(e2e): dashboard flows` + `docs: M14b dashboard UI`, ff-merge to `main`, push, check CI green. Render is not deployed (M14c).
