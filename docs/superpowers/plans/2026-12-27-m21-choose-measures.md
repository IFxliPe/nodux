# M21 Choose Measures Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A visitor chooses which 1 to 6 number columns the Dashboard measures; the page says when some are left out, and the choice is remembered and shared.

**Architecture:** `/datasets/dashboard` takes a `measures` form field next to `keys`, and Python rebuilds the pack. In the web app the pair `{keys, measures}` becomes one value, `Choice`, that loading, storage and links pass around. The Dimensions dialog turns into a shared component with two uses.

**Tech Stack:** FastAPI, Pydantic, pandas; Next.js 16, React 19, Vitest (node, no jsdom), Playwright + axe. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-27-m21-choose-measures-design.md`

**Branch:** `feat/m21-measures`. Sessions: S1 = Tasks 1-2 (backend), S2 = Tasks 3-5 (web), S3 = Task 6, STOP for the owner's Render deploy, Task 7. Native execution (owner rule). Ledger: `.superpowers/sdd/2026-12-27-m21-choose-measures/progress.md`.

## Global Constraints

- 1 to 6 measures (`MAX_MEASURES`); missing or `[]` = automatic.
- Error `422 invalid_measures`; details `field: "column"` with the name, or `field: "measures"` for shape and count.
- Choosing measures never changes `key_options`, the automatic dimensions, the time column or the fingerprint.
- Without `measures`, every pack equals v0.15.0 except the new `measure_options` and `measures_source`.
- State stays `version: 3`; `measures` is an added field; older entries and links read as automatic.
- Python computes every figure. `app_version` 0.16.0. Copy in en/es/fr, docs in English.
- Read `frontend/AGENTS.md` before writing Next.js code.
- Checks: `bash .superpowers/tools/pytest-parallel.sh` (`COV=1` adds coverage, floor 90), `bash .superpowers/tools/web-check.sh`; E2E build with `NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:8100`, `e2e-api.sh` up, `e2e-some.sh <filters>`; full E2E alone on the PC with `--workers=4`.

## Review Focus

1. A remembered measure is no longer a number (its type was changed) while the remembered dimensions are fine → the Dashboard opens, keeps the dimensions, and one note names the lost measure. Test: Task 3 `one stale part keeps the other`, Task 6 (d).
2. Six measures are chosen and the visitor adds a calculated column → the new column is measured and has a block. Test: Task 3 `admitMeasure`, Task 6 (e).
3. The visitor filters by a country, then changes the measures → the filter is still on and the row count is the same. Test: Task 1 `test_choice_keeps_dimensions`, Task 6 (a).
4. The Dashboard request fails → `/explore` still starts, so the other pages work. Test: Task 5, Task 6 (g).
5. The web app is live before the API is deployed → no Measures button, no line, nothing broken. Test: Task 4 step 1.

---

### Task 1: Chosen measures in the engine

**Files:**
- Modify: `backend/app/services/dashboard_candidates.py`, `backend/app/services/dashboard_pack.py`, `backend/app/schemas/dashboard.py`
- Test: `backend/tests/test_dashboard_candidates.py`, `backend/tests/test_dashboard_pack.py`

**Interfaces:**
- Produces:
  - `schemas.dashboard.MeasureOption(column: str, kind: Literal["number", "integer"], in_use: bool, weak: bool)`; `DashboardPack.measure_options: list[MeasureOption] = []`, `DashboardPack.measures_source: Literal["auto", "user"] = "auto"`.
  - `dashboard_candidates.ordered_measures(typed) -> list[str]`: calculated first, then `measures_of` order, not cut. `key_measures(typed)` = its first `MAX_MEASURES`, unchanged in meaning.
  - `dashboard_candidates.chosen_measures(typed, chosen: list[str]) -> list[str]`: validated, order kept; raises `AppError(422, "invalid_measures", ...)`.
  - `select_keys(typed, scorer=None, chosen=None, options=None, measures: list[str] | None = None)`: `measures` (already validated) goes into `KeyColumns.measures`; the ranking of dimensions keeps using `key_measures(typed)`.
  - `build_pack(..., typed=None, keys=None, measures: list[str] | None = None)`.
  - `pick_kpis(candidates, keys, added: tuple[str, ...] = ())`: rows, the mean of each added measure, then as today, no repeats, `MAX_KPIS` in all.
- In `build_pack`, `added` = chosen measures not in `key_measures(typed)`. The layout gets `typed.calculated + added` without repeats.

- [ ] **Step 1: Write the failing tests.** Candidates file, on a table `wide` with 8 number columns `m1..m8` and no blanks, plus categories `g` and `h`:
  - `test_chosen_measures_order`: `chosen_measures(wide, ["m8", "m2"]) == ["m8", "m2"]`.
  - `test_invalid_measures` parametrised: `["m1", "m1"]` → field `column`, message `m1`; `["ghost"]` → `column`, `ghost`; `["g"]` → `column`, `g`; seven names → field `measures`; each `code == "invalid_measures"`.
  - `test_choice_keeps_dimensions`: `select_keys(wide, measures=["m8"])` has the same `dimensions` and `time` as `select_keys(wide)`, and `measures == ["m8"]`.
- [ ] **Step 2: Write the failing tests,** pack file:
  - `test_measure_options`: 8 options in `ordered_measures` order, `in_use` true for the first 6, `measures_source == "auto"`; a column with 25 % blanks has `weak` true.
  - `test_added_measure_has_block_and_kpi`: choice `["m1", "m2", "m3", "m4", "m5", "m8"]` → some layout id has measure `m8`; `kpis[0].type == "rows"`, `kpis[1]` is the mean of `m8`; `measures_source == "user"`; the cube's measure columns equal the choice in order.
  - `test_choice_equal_to_automatic`: the automatic six, chosen → cube, layout, headline, KPIs and candidates equal the automatic pack.
  - `test_chosen_measures_and_keys_together`: `keys=["h"]`, `measures=["m8"]` → both in the cube, both sources `user`.
  - `test_unticked_calculated_measure`: a table with a calculated measure and a choice without it → it is in no candidate, and the pack builds.
  - `test_one_measure_no_dimension`: a table of number columns only and one chosen measure → the pack builds and the layout is not empty.
- [ ] **Step 3: Run** both files from `backend/` with `.venv\Scripts\python.exe -m pytest tests/test_dashboard_candidates.py tests/test_dashboard_pack.py -q` → the new tests FAIL, the old ones pass.
- [ ] **Step 4: Implement** the interfaces above.
- [ ] **Step 5: Run** both files → PASS. Then the full backend suite → only the pack fixture drift test may fail (fixed in Task 2).
- [ ] **Step 6: Commit** `feat(backend): choose the measures of the Dashboard pack`.

### Task 2: API field, fixtures, version

**Files:**
- Modify: `backend/app/api/datasets.py`, `backend/app/core/config.py` (`app_version` 0.16.0), `frontend/src/lib/pack/__fixtures__/packs.json` (generated)
- Test: `backend/tests/test_dashboard_api.py`

**Interfaces:**
- Consumes: Task 1.
- Produces: form field `measures` on `POST /datasets/dashboard`. `_parse_keys` becomes `_parse_names(value, field: Literal["keys", "measures"]) -> list[str] | None`, error code `invalid_<field>`.

- [ ] **Step 1: Write the failing tests:**
  - `test_measures_field`: survey sample, `measures=["age"]` → 200, cube measures `["age"]`, `measures_source == "user"`, and the same `facts.fingerprint` as the automatic answer.
  - `test_measures_with_token_and_keys`: the token of a first answer, `keys=["country"]`, `measures=["age"]` → both applied.
  - `test_bad_measures` parametrised: `"age"`, `[1]`, `{"a": 1}`, `["ghost"]` → 422 `invalid_measures`.
  - `test_sample_memo_is_not_served_for_a_choice`: automatic, chosen, automatic again on `sample=survey` → first and third equal, second different.
- [ ] **Step 2: Run** the file → FAIL.
- [ ] **Step 3: Implement**; pass `measures` through `_dashboard`, with the memo only when both `keys` and `measures` are `None`.
- [ ] **Step 4: Regenerate** `packs.json` with `.venv\Scripts\python.exe scripts/make_pack_fixtures.py`. Compare with the committed file in a short script: after removing `measure_options` and `measures_source`, every case is equal.
- [ ] **Step 5: Run** the full backend suite, and `npx.cmd --no-install vitest run src/lib/pack` from `frontend/` → PASS. Time `build_pack` on the Messy sample with 6 chosen measures against automatic → at most 1.5 times.
- [ ] **Step 6: Commit** `feat(api): measures field on /datasets/dashboard, v0.16.0`, push the branch.

### Task 3: The choice in the web app: state, storage, link, loading

**Files:**
- Modify: `frontend/src/lib/api/dashboardTypes.ts`, `frontend/src/lib/api/client.ts` (`dashboardPack`), `frontend/src/lib/dashboard/{keys,state,storage,loadPack}.ts`, `frontend/src/lib/share/link.ts`, `frontend/src/components/dashboard/DashboardPage.tsx`, `frontend/src/components/explorer/Explorer.tsx`, `frontend/src/components/upload/UploadWorkspace.tsx`
- Test: the `.test.ts` file next to each changed `lib` file

**Interfaces:**
- Consumes: `measure_options`, `measures_source`, form field `measures`.
- Produces:
  - `dashboardTypes`: `MeasureOption`; `DashboardPack.measure_options?`, `DashboardPack.measures_source?`.
  - `keys.ts`: `interface Choice { keys: string[] | null; measures: string[] | null }`, `AUTOMATIC: Choice`, `packMeasures(pack): string[]`, `chosenMeasures(pack): string[] | null`, `staleMeasures(stored: string[] | null, pack): string[]`, `MAX_MEASURES = 6`. `replaceLast` serves measures too.
  - `client.dashboardPack(file, {sheet, overrides, keys?, measures?}, signal)`.
  - `DashboardState.measures: string[] | null`, set from the pack by `autoState`, `rekey` and `readState`, as `keys` is.
  - `storage.ts`: `loadChoice(fingerprint): Choice` replaces `loadKeys`; `resetChoice` replaces `resetKeys`; `forgetColumn` also removes the name from `measures` (empty → `null`).
  - `loadPack.ts`: `type FetchPack = (choice: Choice) => Promise<DashboardPack>`; `rememberChoice(file, sheet, choice: Choice | null)` replaces `rememberKeys`; `loadPack(file, sheet, fingerprint: string | null, fetchPack)`; `loadSharedPack(choice, fetchPack)`; `sharedRefused(view, pack): string[]` (names of the refused parts, `[]` when none) replaces `sharedKeysRefused`; `admitMeasure(file, fingerprint, column): void`.
  - `SharedView.measures: string[] | null`.
  - `Explorer` and `DashboardPage` take `fingerprint: string | null` from the profile.
- `loadPack` order: (1) the choice of this session, else the stored one when `fingerprint` is known; (2) if there is one, a single request with it; (3) on `invalid_keys` or `invalid_measures`, the automatic pack, then one more request with the part that is not stale, if any; (4) `reset` lists the lost names and storage is reset with the pack that is shown. With `fingerprint` null: the automatic pack first, then the stored choice, as today.

- [ ] **Step 1: Write the failing tests** (`fetchPack` is a recording fake):
  - `one request when the choice is stored and the fingerprint is known`: calls equal `[{keys: ["country"], measures: ["age"]}]`.
  - `no fingerprint: automatic first, then the stored choice`: 2 calls.
  - `one stale part keeps the other`: stored measures `["ghost"]`, keys `["country"]`, first call refused → calls are the choice, `AUTOMATIC`, `{keys: ["country"], measures: null}`; `reset` equals `["ghost"]`.
  - `any other error is thrown`: a 500 on the first call → rejected after 1 call.
  - `admitMeasure`: stored `[a,b,c,d,e,f]` + `x` → `[x,a,b,c,d,e]`; stored `[a]` → `[x,a]`; stored `null` → stays `null`; the choice of this session changes the same way.
  - `forgetColumn removes a chosen measure`: `["rev","age"]` → `["age"]`; `["rev"]` → `null`.
  - `a v3 entry without measures reads as automatic`; `the choice survives encodeView and decodeView`; `measures that are not a list of names read as null`.
  - `rekey keeps filters and time when only the measures changed`.
- [ ] **Step 2: Run** `npx.cmd --no-install vitest run src/lib/dashboard src/lib/share` → FAIL.
- [ ] **Step 3: Implement.** `applyKeys` in `DashboardPage` becomes `applyChoice(choice: Choice)`; the Dimensions dialog calls it with the current measures, so one choice never clears the other. `addColumn` in `UploadWorkspace` calls `admitMeasure` when the new column's kind in the profile is `number` or `integer`.
- [ ] **Step 4: Run** `bash .superpowers/tools/web-check.sh` → tsc, lint and vitest pass, `readmeLink.test.ts` with the README link unchanged.
- [ ] **Step 5: Commit** `feat(web): remember and share the chosen measures, one request on opening`.

### Task 4: Measures dialog, the "6 of 23" line, Ctrl+K

**Files:**
- Create: `frontend/src/components/dashboard/ChoiceDialog.tsx`, `frontend/src/components/dashboard/MeasuresDialog.tsx`
- Modify: `frontend/src/components/dashboard/DimensionsDialog.tsx` (thin use of it), `frontend/src/components/dashboard/DashboardPage.tsx`, `frontend/src/lib/dashboard/keys.ts`, `frontend/src/lib/i18n/app/{en,es,fr}.ts`
- Test: `frontend/src/lib/dashboard/keys.test.ts`

**Interfaces:**
- Consumes: Task 3 (`Choice`, `packMeasures`, `applyChoice`).
- Produces:
  - `ChoiceDialog` props: `title`, `intro`, `options: {column: string; kind: string; note: string | null}[]`, `current: string[]`, `room: number`, `chosen: boolean` (shows **Back to automatic**), `busy`, `error`, `onApply(columns: string[] | null)`, `onClose`, `returnFocus`. All focus, Tab, Escape and busy behaviour moves here unchanged.
  - `keys.ts`: `canChooseMeasures(pack): boolean` (at least 2 options); `measuresLeftOut(pack): {used: number; total: number} | null` (null when the choice is the visitor's, nothing is left out, or the API sends no options).
- English copy: button `Measures`; title `Choose measures`; intro `Choose up to {n} number columns to measure.`; kinds `number`, `whole number`; note `(many missing values)`; done `Now measuring: {columns}.`; line `{used} of {total} number columns are measured here.` with the action `Choose measures`; commands `Choose measures…` and `Use {column} as a measure`; error `invalid_measures`: `One of the chosen columns cannot be measured.` `keysReset` now covers both: `Back to automatic. No longer available: {columns}.`

- [ ] **Step 1: Write the failing tests:** `measuresLeftOut` → `{used: 6, total: 23}` for an automatic pack with 23 options; `null` for `measures_source: "user"`, for 4 of 4, and without `measure_options`; `canChooseMeasures` false for 1 option and without options.
- [ ] **Step 2: Run** → FAIL. **Implement** the helpers → PASS.
- [ ] **Step 3: Build** the dialog and its two uses. The **Measures** button sits right after **Dimensions**. The line sits where the join hint is, with class `dv-keynote`, `data-no-print`, no close button. `openPalette`, `openShare` and the two dialogs exclude each other, as today.
- [ ] **Step 4: Add the commands.** `Use {column} as a measure` goes in the palette group `add`, one per spare option without a cap, so an empty query still starts with the actions. It applies `replaceLast(packMeasures(pack), column, 6)`.
- [ ] **Step 5: Run** `web-check.sh`, then the E2E build and `e2e-some.sh dimensions power share` → PASS.
- [ ] **Step 6: Look at it** in a browser (own Playwright script): Messy sample, 1440 px dark en and 390 px light es. The dialog with 23 options scrolls inside itself, the toolbar wraps, no sideways scroll, axe has 0 serious findings, 0 console errors.
- [ ] **Step 7: Commit** `feat(web): choose the measures of the Dashboard`.

### Task 5: The Dashboard request goes first

**Files:**
- Create: `frontend/src/lib/explore/startWhen.ts`, `frontend/src/lib/explore/startWhen.test.ts`
- Modify: `frontend/src/components/explorer/Explorer.tsx`, `frontend/src/components/dashboard/DashboardPage.tsx` (`onSettled(): void`, called after the first load of a file, sheet and types, for a pack or an error, never for an aborted request)

**Interfaces:**
- Produces: `exploreMayStart(started: boolean, onDashboard: boolean, packSettled: boolean): boolean` = `started || !onDashboard || packSettled`.

- [ ] **Step 1: Write the failing test:** all 8 combinations; only `(false, true, false)` is false. Run → FAIL. Implement → PASS.
- [ ] **Step 2: Use it** in the `/explore` effect of `Explorer`. Once started it stays started, so going back to the Dashboard does not cancel the request; a new file, sheet or types starts again from false.
- [ ] **Step 3: Check** in the browser with the network log, on the retail sample: `/explore` leaves after the answer of `/dashboard`; opening **Columns** while the pack loads sends `/explore` at once; with `/dashboard` aborted by a route, `/explore` still leaves and **Columns** shows data; **Trends** and "About this data" appear once it answers.
- [ ] **Step 4: Run** `web-check.sh`, then `e2e-some.sh explorer dashboard calculated ask` → PASS.
- [ ] **Step 5: Commit** `perf(web): the Dashboard request no longer waits for the explorer one`, push the branch.

### Task 6: E2E, docs, release

**Files:**
- Create: `frontend/e2e/measures.spec.ts`
- Modify: `docs/METRICS.md` ("Chosen measures" after "Chosen keys", and its line "the measures stay automatic"), `docs/DEPLOYMENT.md` ("M21 release checks", unchecked), `docs/SECURITY.md` (what a link holds), `docs/QA.md`, `docs/CASE_STUDY.md`, `README.md`, `ROADMAP.md`, `ARCHITECTURE.md`

- [ ] **Step 1: Write** `measures.spec.ts`, expected figures counted by the test from the sample or fixture:
  - (a) Messy sample: the line says 6 of 23. Filter one country, untick one measure and tick `Satisfaction (0-10)` → a block title and a KPI name it, the filter chip and row count are unchanged, the line is gone. Reload → same view, with exactly one `/dashboard` request. **Back to automatic** → the line is back.
  - (b) The mean of `Satisfaction (0-10)` in the KPI strip equals the mean the test computes from `/explore`'s column profile for the same table.
  - (c) Ctrl+K "Use … as a measure"; Escape in the dialog gives the focus back to the **Measures** button; axe in both themes.
  - (d) Remembered measure whose type changes to category, with remembered dimensions → the Dashboard opens with the dimensions and one note names the measure.
  - (e) Six chosen measures, then a calculated formula column → it has a block.
  - (f) Shared link with chosen measures in a second browser context → same measures, nothing stored there.
  - (g) `/dashboard` answers 500 once → its error with **Try again** shows, and **Columns** works.
  - (h) es: the dialog and the line are in Spanish.
- [ ] **Step 2: Run** the new spec, fix what it finds, then the full E2E → all pass (198 + 2 skipped before, plus the new ones).
- [ ] **Step 3: Write the docs** above.
- [ ] **Step 4: Full verification:** pytest with coverage, pip-audit, vitest, tsc, lint, build, `npm.cmd audit`, Lighthouse mobile local `/upload` 3 runs on a quiet PC (median perf ≥ 95).
- [ ] **Step 5: Self-review** the whole branch against the spec and the Review Focus; record rulings in the ledger; fix Critical and Important findings test first.
- [ ] **Step 6: Commit** `docs: M21 docs and release checks`, ff-merge into main, push, delete the branch, CI green, update CLAUDE.md. **STOP: the owner deploys Render (`nexus-bi-api`); health must say 0.16.0.**

### Task 7: Live checks (after the owner's deploy)

- [ ] **Step 1:** health `0.16.0`. The limit is 30 requests per minute and IP: wait 60 s between batches.
- [ ] **Step 2:** live `/dashboard` with `sample=messy` and `measures=["Satisfaction (0-10)"]` → the total sum and count in the cube equal a plain Python sum over the workbook; `["ghost"]` → 422 `invalid_measures`.
- [ ] **Step 3:** browser on `https://nodux-studio.vercel.app/upload`, en 1440 px and es 390 px: the line, the dialog, reload with one `/dashboard` request, shared link in a second browser, the README link still 73 rows, footer v0.16.0, 0 console errors.
- [ ] **Step 4:** timings, 4 runs each: **Add column** on the retail sample (median ≤ 1.94 s), a new choice on the survey sample (median < 2 s), a new choice on the Messy sample (recorded only).
- [ ] **Step 5:** Lighthouse mobile live `/upload`, 3 runs (median perf ≥ 95). Tick "M21 release checks", add "M21 timings", move the rulings to the end of the spec, delete the ledger, ROADMAP "Done", CLAUDE.md "M21 DONE". Commit and push.
