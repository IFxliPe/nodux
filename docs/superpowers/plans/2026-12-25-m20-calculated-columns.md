# M20 Calculated Columns Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A visitor adds columns computed from the file (a formula, a part of a date, number ranges); every generic page uses them, the browser remembers them per file, and a shared link carries them.

**Architecture:** A `calculated` form field holds a JSON list of definitions. `services/calculated.py` appends the columns to the `TypedTable` after typing, and `typed_cached` keeps the result under a key that includes the list, so profile, explore, pack and Ask work unchanged on a wider typed table. The web app attaches the list to the `File` (WeakMap, like tokens and joins), so `tableForm` sends it on every call.

**Tech Stack:** FastAPI, Pydantic, pandas, `decimal`; Next.js 16, React 19, Vitest (node, no jsdom), Playwright + axe. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-25-m20-calculated-columns-design.md`

**Branch:** `feat/m20-calculated`. Sessions: S1 = Tasks 1-3 (backend), S2 = Tasks 4-6 (web), S3 = Task 7, STOP for the owner's Render deploy, Task 8. Native execution (owner rule). Ledger: `.superpowers/sdd/2026-12-25-m20-calculated-columns/progress.md`.

## Global Constraints

- At most 10 definitions; formula at most 300 characters, parentheses at most 20 deep; name 1-60 characters after trimming, no `[`, `]`, `:`, not `-`, unique ignoring case; 1-9 strictly increasing edges matching `^-?\d{1,12}(\.\d{1,6})?$`.
- No `eval`, `pandas.eval`, `numexpr`. The browser never parses a formula and never computes a value.
- Operands `pack_numbers.decimal_of(value)`; division with 28 digits; result half-up to 6 decimals; blank operand, division by zero or `abs(result) >= 1e15` gives a blank.
- Errors: `422 invalid_calculated`, details `column`, `reason`, optional `value`. Reasons: `shape`, `too_many`, `bad_name`, `name_taken`, `unknown_column`, `not_a_number`, `not_a_date`, `no_time`, `syntax`, `too_long`, `no_column`, `bad_edges`.
- Without `calculated`, every answer equals v0.14.0 except the new `fingerprint` of `/profile` and `/join`; `packs.json` stays byte-identical.
- Fingerprint = file + sheet, whatever the calculated columns are.
- `app_version` 0.15.0. Copy in en/es/fr. Docs in English.
- Checks: `bash .superpowers/tools/pytest-parallel.sh` (`COV=1` adds coverage, floor 90), `bash .superpowers/tools/web-check.sh`; E2E build with `NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:8100`, `e2e-api.sh` up, `e2e-some.sh <filters>`; full E2E alone on the PC with `--workers=4`.

## Review Focus

1. A column is removed and another one with the same name is added, with a filter and a note on the old one → the filter and note are gone, not moved to other values. Test: Task 4 `forgetColumn`, Task 7 (d).
2. The visitor changes the type of a source column so that a formula no longer works → the type change is refused with the name of the calculated column and the page keeps its last good state. Test: Task 5 step 1, Task 7 (e).
3. The web app is live before the API is deployed (it happens at every release) → no section, no button, nothing broken. Test: Task 5 `hidden without a fingerprint`.
4. A recipient with own calculated columns opens a link that has others, then leaves it → their own list and Dashboard are back. Test: Task 7 (f).
5. The visitor has edited this Dashboard before and then adds a column → its blocks appear (a stored layout would hide them) and the older notes and filters are still there. Test: Task 4 `asks for a new layout`, Task 7 (c).

---

### Task 1: Formula parser and values

**Files:**
- Create: `backend/app/services/formula.py`, `backend/tests/test_formula.py`

**Interfaces:**
- Produces:
  - `class FormulaError(Exception)` with `reason: str` (`syntax`, `too_long`, `no_column`) and `value: str | None` (1-based position for `syntax`).
  - `parse_formula(text: str) -> Formula`; `Formula.columns: tuple[str, ...]` (distinct, first use first).
  - `evaluate(formula: Formula, operands: dict[str, list[Decimal | None]], rows: int) -> list[float | None]` (rounded, blanks as in Global Constraints).
- Recursive descent over tokens. `Formula` holds a postfix list, so `evaluate` runs one operator at a time over whole columns.

- [ ] **Step 1: Write the failing tests:**
  - `test_priority_and_order`: `2+3*a` with a=4 → 14; `10-a-3` → 3; `12/a/3` → 1; `-(a+1)` → -5; `2*-a` → -8.
  - `test_decimal_exactness`: `a*b` with 0.1 and 3 → `0.3`; `a+b` with 0.1 and 0.2 → `0.3`.
  - `test_rounding`: `1/a` with a=3 → `0.333333`; `a/b` with 1 and 2000000 → `0.000001` (half-up).
  - `test_comma_and_signs`: `a×1,5`, `a÷2`, `a−1` equal `a*1.5`, `a/2`, `a-1`.
  - `test_bracketed_names`: `[unit price]*2`, `[a]]b]+1`, `[cost-net]`, bare `Año` → `columns` are `unit price`, `a]b`, `cost-net`, `Año`.
  - `test_blanks`: a missing operand, `a/0`, `a/(b-b)`, and a result of `1e15` → `None`; `999999999999999` stays.
  - `test_errors` parametrised with reason and position: `""` → `syntax` 1; `a +` → `syntax` 4; `a b` → `syntax` 3; `(a` → `syntax` 3; `[a` → `syntax` 1; `a ** 2` → `syntax` 4; `a.b` → `syntax` 2; `1+2` → `no_column`; 301 characters → `too_long`; 21 nested parentheses → `syntax` 21.
  - `test_never_runs_code`: `__import__('os')`, `a if a else 1`, `a.__class__`, `a;b` → `FormulaError`.
- [ ] **Step 2: Run** `backend\.venv\Scripts\python.exe -m pytest tests/test_formula.py -q` from `backend/` → FAIL (no module).
- [ ] **Step 3: Implement** `formula.py`.
- [ ] **Step 4: Run** the file → PASS. Time 50,000 rows of `(a-b)/a*100` with a one-off script → under 0.5 s.
- [ ] **Step 5: Commit** `feat(backend): formula parser for calculated columns`.

### Task 2: Definitions, date parts, ranges, place on the Dashboard

**Files:**
- Create: `backend/app/schemas/calculated.py`, `backend/app/services/calculated.py`, `backend/tests/test_calculated.py`
- Modify: `backend/app/services/typing_rules.py` (`TypedTable.calculated: tuple[str, ...] = ()`), `backend/app/services/filters.py` (`apply_filters` keeps it), `backend/app/services/dashboard_candidates.py`
- Test: `backend/tests/test_dashboard_candidates.py`, `backend/tests/test_filters.py`

**Interfaces:**
- Consumes: Task 1.
- Produces:
  - `schemas.calculated`: `FormulaColumn(type="formula", name, formula)`, `DatePartColumn(type="date_part", name, column, part, locale)`, `RangesColumn(type="ranges", name, column, edges: list[str])`, `CalculatedColumn` = union discriminated by `type`; extra fields refused.
  - `services.calculated.parse_calculated(value: str | None) -> list[CalculatedColumn]` (`None`, `""`, `"[]"` → `[]`; checks shape, count, names among themselves and edges).
  - `services.calculated.extend_table(typed: TypedTable, columns: list[CalculatedColumn]) -> TypedTable`: a new table with the columns appended in order, `typing` for each, `derived` found again over all columns, `calculated` = their names. The input is not changed.
  - `dashboard_candidates.key_measures(typed) -> list[str]`: calculated measures first, then `measures_of` order, cut at `MAX_MEASURES`. Used by `select_keys` and `key_options` in place of `measures_of(typed)[:MAX_MEASURES]`. `_ranked_options` sorts calculated dimensions before all others.

- [ ] **Step 1: Write the failing tests** (small typed tables from `tests/pack_helpers.typed`, samples from `typed_sample`):
  - `test_revenue_equals_plain_python`: retail, `[quantity]*[unit_price]`; every value equals `Decimal(quantity) * Decimal(unit_price)` read with `csv`; the sum is `56580.38`.
  - `test_kind`: whole results → `integer`, decimals → `number`, all blank → `empty`, `a-a` → `constant`.
  - `test_chain`: `margin` uses `revenue`, defined before it → works; in the other order → `unknown_column`, value `revenue`.
  - `test_date_parts` for 2025-02-03 (a Monday) 09:30: year `2025`, quarter `Q1` / `T1` / `T1`, month `February` / `febrero` / `février`, weekday `Monday` / `lunes` / `lundi`, hour `09`; a blank date → blank.
  - `test_ranges`: edges `18,30` on 17.99, 18, 29.99, 30, blank → `< 18`, `18 – < 30`, `18 – < 30`, `≥ 30`, blank.
  - `test_ranges_of_a_measure_are_brackets`: survey `age` cut at `30, 45, 60` → `("age", name)` in `derived.brackets`.
  - `test_refusals` parametrised over every reason of the Global Constraints except the formula ones, each with the column name in the details: 11 definitions; name `" "`, `a:b`, `a[b`, `-`, 61 characters; name `Quantity` on retail (`name_taken`); two definitions `x` and `X`; formula on `category` (`not_a_number`); date part on `quantity` (`not_a_date`); `hour` on a `date` column (`no_time`); edges `[]`, `["3","1"]`, `["1","1"]`, 10 edges, `["x"]` (`bad_edges`); `"{}"`, `"[1]"`, an unknown `type` (`shape`).
  - `test_input_not_changed`: the typed table passed in has the same columns afterwards.
  - In `test_dashboard_candidates.py`: `test_calculated_measure_always_in` (8 measures without blanks + 1 calculated with blanks → it is in `measures`, 6 in all), `test_calculated_dimension_is_a_key` (survey + weekday of `submitted_at` → first of `key_options`), `test_no_calculated_same_options`.
  - In `test_filters.py`: a filter `eq` on a calculated category and `gte` on a calculated number; `calculated` survives `apply_filters`.
- [ ] **Step 2: Run** those files → FAIL.
- [ ] **Step 3: Implement.** Month and weekday names are fixed tables in `services/calculated.py`, not the system locale. A `FormulaError` becomes the `AppError` with the column name.
- [ ] **Step 4: Run** `bash .superpowers/tools/pytest-parallel.sh` → PASS. Run `backend/scripts/make_pack_fixtures.py` → `git diff --stat` shows no change in `packs.json`.
- [ ] **Step 5: Commit** `feat(backend): calculated columns on the typed table`.

### Task 3: API field, cache, fingerprint, v0.15.0

**Files:**
- Modify: `backend/app/api/datasets.py`, `backend/app/services/table_cache.py`, `backend/app/services/samples.py`, `backend/app/services/dashboard_pack.py`, `backend/app/schemas/explore.py`, `backend/app/core/config.py`
- Test: create `backend/tests/test_calculated_api.py`; modify `backend/tests/test_table_cache.py`

**Interfaces:**
- Consumes: Task 2.
- Produces:
  - Form field `calculated` on `/datasets/{profile,explore,dashboard,query,explore/export}`; ignored by the sales and join endpoints.
  - `typed_cached(cache, load, overrides, calculated: list[CalculatedColumn] | None = None) -> TypedTable`. `TypedKey` gets a third part, the canonical JSON of the list (`""` without one). A miss with a list takes the plain typed table from the cache first, then `extend_table`.
  - `SampleStore.is_default(sample_id, sheet, overrides, calculated=None)`: false when the list is not empty.
  - `dashboard_pack.table_fingerprint(raw: bytes, sheet: str | None) -> str` (today `_fingerprint`), and `ProfileResponse.fingerprint: str | None = None`, set in `_profile` and `_join` with the same sheet rule as the pack.

- [ ] **Step 1: Write the failing tests:**
  - `test_every_endpoint_takes_calculated`: retail token + `revenue` + `weekday`: the profile lists both; `/explore` has them; `/dashboard` has measure `revenue` and dimension `weekday`; `/query` text `average revenue by weekday` is answered, Tuesday first with `104.694`; the export CSV names both.
  - `test_filter_on_calculated`: `/explore` with `weekday eq Monday` → 85 rows.
  - `test_sample_not_memoised`: `sample=sales` with a list, then without → the second answer equals the default one.
  - `test_works_after_410`: an expired token answers 410; the same form with the file answers 200 with the column.
  - `test_joined_table`: survey + countries, ranges on `age` → 200.
  - `test_fingerprint`: profile = dashboard for a CSV, for the default and the second sheet of `frontend/e2e/fixtures/two-sheets.xlsx`, for a joined table, and with or without a list.
  - `test_error_details`: `[quantity]*[nope]` → 422 `invalid_calculated`, details `column`, `reason=unknown_column`, `value=nope`.
  - `test_type_change_breaks_formula`: overrides `quantity=category` + revenue → 422, `reason=not_a_number`, `column=revenue`.
  - `test_export_escapes_name`: a column named `=cmd` → `'=cmd` in the CSV.
  - In `test_table_cache.py`: `test_typed_key_has_calculated` (two lists → two entries, the plain table is typed once).
  - Health version `0.15.0`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `COV=1 bash .superpowers/tools/pytest-parallel.sh` and `uvx pip-audit@2.10.1 -r requirements.txt` → PASS, coverage ≥ 90, clean. Bench `scripts/bench_tables.py` on the messy sample → load, type, explore and pack within noise of v0.14.0.
- [ ] **Step 5: Commit** `feat(api): calculated columns field, v0.15.0`; push the branch; update CLAUDE.md (S1 done).

### Task 4: Web client, memory, link payload

**Files:**
- Create: `frontend/src/lib/calculated/{types,storage,text}.ts` with tests
- Modify: `frontend/src/lib/api/tableTokens.ts`, `client.ts`, `exploreTypes.ts` (`ProfileResponse.fingerprint?: string | null`), `frontend/src/lib/dashboard/storage.ts`, `frontend/src/lib/share/link.ts`
- Test: also `client.test.ts`, `storage.test.ts`, `link.test.ts`

**Interfaces:**
- Produces:
  - `types.ts`: `Calculated` (union, same field names as the API), `isCalculatedList(raw: unknown): raw is Calculated[]` (shape and count, not meaning), `CALCULATED_MAX = 10`.
  - `storage.ts`: `loadCalculated(fingerprint: string): Calculated[]`, `saveCalculated(fingerprint: string, list: Calculated[]): void` (an empty list removes the entry); key `nodux-columns:<fingerprint>`.
  - `text.ts`: `quoteColumn(name: string): string` (`]` → `]]`, in brackets), `insertAt(text: string, start: number, end: number, piece: string): { text: string; caret: number }`, `parseEdges(text: string): string[] | null` (separator `;`, spaces or `, `; a comma between digits is a decimal comma, returned as a point), `describeCalculated(t, item): string`, `calculatedError(t, details): string | null`, `proposeEdges(numeric: NumericSummary): string[]` (distinct p25, median, p75 rounded to 2 decimals).
  - `tableTokens.ts`: `rememberCalculated(file: File, list: Calculated[])`, `calculatedFor(file: File): Calculated[]`.
  - `client.ts`: `TableOptions.calculated?: Calculated[]`; `tableForm` sends `options.calculated ?? calculatedFor(file)` when not empty. The join forms do not send it.
  - `dashboard/storage.ts`: `forgetColumn(fingerprint: string, column: string): void`: takes `column` out of the stored `where`, `notes` and `keys`, and clears `drill` when it uses it. `askNewLayout(fingerprint: string): void` marks the stored entry with `relayout: true`; `loadState` answers a marked entry through `rekey(history, pack, pack)`, and the next save drops the mark.
  - `link.ts`: `SharedView.calculated: Calculated[]` from the optional payload field `c`; `encodeView({ ..., calculated })` leaves `c` out when the list is empty.

- [ ] **Step 1: Write the failing tests:** `tableForm sends the list of the File`, `explicit list wins, [] sends nothing`, `join form has no calculated`, `loadCalculated refuses a bad or foreign entry`, `forgetColumn` (an entry with a filter, note, key and drill on `x` and on `country` keeps only those on `country`), `asks for a new layout` (a marked entry whose blocks lack a candidate of the pack layout → the blocks of the automatic layout, its note and filter kept; after `saveState` the mark is gone), `quoteColumn` (`unit price`, `a]b`), `insertAt` (replaces a selection, caret after the piece), `parseEdges` (`18, 30, 45`; `18;30`; `1,5; 2,5` → `1.5`, `2.5`; `a` → null; `30, 18` → returned as given, the server decides), `link without calculated equals the M19 token payload`, `link round-trips c`, `decodeView refuses a bad c`. `readmeLink.test.ts` must pass unchanged.
- [ ] **Step 2: Run** `npm.cmd test -- --run src/lib` from PowerShell → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bash .superpowers/tools/web-check.sh` → clean.
- [ ] **Step 5: Commit** `feat(web): calculated columns in the client, memory and links`.

### Task 5: Workspace flow

**Files:**
- Create: `frontend/src/lib/calculated/flow.ts` + `flow.test.ts`
- Modify: `frontend/src/components/upload/UploadWorkspace.tsx`, `frontend/src/components/explorer/Explorer.tsx`, `frontend/src/components/dashboard/{DashboardPage,ShareDialog}.tsx`

**Interfaces:**
- Consumes: Task 4.
- Produces (`flow.ts`, no React):
  - `type FetchProfile = (calculated: Calculated[]) => Promise<ProfileResponse>`.
  - `profileWithSaved(fetch: FetchProfile, load: (fp: string) => Calculated[]): Promise<{ profile: ProfileResponse; calculated: Calculated[]; refused: boolean }>`: plain profile, then again with the saved list when there is one; `invalid_calculated` → the plain profile, `refused: true`; other errors are thrown.
  - `canCalculate(profile: ProfileResponse): boolean`: `typeof profile.fingerprint === "string"`.
- `runProfile` takes the list as `Calculated[] | "saved"`: `"saved"` for a new file, sample or sheet; the present list for a type change; the link's list for a shared view. On success it calls `rememberCalculated`. On failure the last good list stays (`lastGoodRef` gets it).
- Add and remove save with `saveCalculated` and call `askNewLayout`; remove also calls `forgetColumn`. Both leave a shared view first, starting from the recipient's own saved list.
- After a join: profile of the joined table with the present list, on refusal without it. `ActiveJoin` keeps `mainCalculated` for Undo.
- `onLeaveShared(kept: boolean)`: kept → `saveCalculated(fingerprint, link list)`; not kept, and the own list differs → `runProfile` with the own list, then the explorer again.
- Explorer and Dashboard get `onAddColumn?: () => void`, undefined when `canCalculate` is false.

- [ ] **Step 1: Write the failing tests:** `asks once when nothing is saved`, `asks again with the saved list`, `refused saved list gives the plain profile`, `other errors are thrown`, `hidden without a fingerprint`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** The Share dialog passes `calculatedFor(source.file)`.
- [ ] **Step 4: Run** web-check → clean; build + `e2e-some.sh share join upload explorer` → PASS (nothing visible has changed).
- [ ] **Step 5: Commit** `feat(web): calculated columns in the workspace flow`.

### Task 6: Section, entry points, copy

**Files:**
- Create: `frontend/src/components/upload/CalculatedSection.tsx`
- Modify: `UploadWorkspace.tsx`, `ProfileView.tsx` (definition in place of the type menu; `JoinSection` gets the profile without calculated columns), `DashboardPage.tsx` (toolbar **Add column**, palette `a:column`), `frontend/src/lib/i18n/app/{en,es,fr}.ts` (section `calculated`, `errors.invalid_calculated`)

**Interfaces:**
- Consumes: Tasks 4-5.
- Produces: `<CalculatedSection profile list busy open onOpenChange onAdd(item): Promise<string | null> onRemove(name): Promise<string | null> />`; the string is the error to show, null = done.
- English strings (es and fr carry the same meaning):

| Key | Text |
|---|---|
| `toggle` / `button` / `command` | Add a calculated column / Add column / Add a calculated column… |
| `intro` | Make a new column from the ones in your file. It works on every page and stays in this browser. |
| `types` | Formula / Part of a date / Ranges of a number |
| `name` / `formula` / `insert` | Name / Formula / Insert a column |
| `formulaHint` | Use + − × ÷ and parentheses, for example: {example} |
| `blankHint` | The result is blank where a value is missing or the formula divides by zero. |
| `ratioHint` | Averages of this column are averages of its rows, not a ratio of totals. |
| `parts` | Year / Quarter / Month / Weekday / Hour |
| `edges` / `edgesHint` | Limits / Separate them with a semicolon: 18; 30; 45 |
| `add` / `cancel` / `remove` / `removeNamed` | Add column / Cancel / Remove / Remove {name} |
| `added` / `removed` | Column {name} added. / Column {name} removed. |
| `savedRefused` | Your saved calculated columns could not be added: the columns they use have changed. |
| `reasons.*` | one sentence per reason; `unknown_column`: "{column}: there is no column {value}."; `syntax`: "The formula can't be read at character {value}." |

- [ ] **Step 1: Add the section to `en.ts` only; run** `npm.cmd test -- --run src/lib/i18n` → FAIL (es and fr miss the keys).
- [ ] **Step 2: Implement.** The example uses the file's first two number columns. Number columns are those of kind `number` or `integer`; the date choice is disabled without a date column, `hour` without a `datetime` one. Focus goes to the section title when it opens and to the toggle when it closes.
- [ ] **Step 3: Run** web-check → clean. Browser check on a prod build (1440 dark en, 390 light es): retail → Add column → revenue → back on the Dashboard with revenue; weekday; ranges; a syntax error keeps the text; axe 0 serious; no sideways scroll; 0 console errors.
- [ ] **Step 4: Commit** `feat(web): add calculated columns`; push; update CLAUDE.md (S2 done).

### Task 7: E2E, docs, merge

**Files:**
- Create: `frontend/e2e/calculated.spec.ts`
- Modify: `docs/METRICS.md` ("Calculated columns"), `docs/SECURITY.md` (threat row, "Shared links": formulas), `docs/DEPLOYMENT.md` ("M20 release checks", unchecked), `docs/QA.md`, `docs/ASK.md` (one line), `docs/CASE_STUDY.md`, `README.md`, `ROADMAP.md`, `ARCHITECTURE.md`; share dialog text `contents` gains "formulas" in 3 languages
- [ ] **Step 1: Write the E2E tests** (expected figures computed by the test from the CSV):
  - (a) retail sample → **Add column** on the Dashboard → `revenue` by insert buttons and `*` → the Dashboard opens with a revenue block; Ctrl+K also reaches the section.
  - (b) weekday of `order_date` → key column; a click on Monday's bar gives the row count of the CSV; Ask "average revenue by weekday" gives the CSV's mean for the first weekday.
  - (c) survey: filter on `gender` = female and a note on that bar (`gender` stays a key; `country` is the one pushed out), then add ranges of `age` → a block of the new column is on the Dashboard, filter and note are still there; reload, sample again → the same.
  - (d) filter on a range, note on it, remove the column, add another with the same name → no filter, no note.
  - (e) set `quantity` to category while `revenue` exists → error names `revenue`, the type goes back.
  - (f) share → a second browser with its own calculated column sees the shared ones; "Open my own dashboard" brings back its own; Keep stores the shared ones.
  - (g) join with an own lookup file: the calculated column is on the joined table, Undo join keeps it.
  - (h) Spanish: weekday labels in Spanish, error text in Spanish, no English leftovers; axe on the open section in both themes.
- [ ] **Step 2: Run** the full E2E suite → all pass (176 + 2 skip before M20, plus the new ones).
- [ ] **Step 3: Write the docs.**
- [ ] **Step 4: Full verification:** web-check, build, `npm.cmd audit`, pytest with coverage, pip-audit, Lighthouse mobile local `/upload` (perf ≥ 95). Self-review of the branch against the spec; rulings in the ledger.
- [ ] **Step 5: Commit** `docs: M20 docs and release checks`; ff-merge to main, push, delete the branch, CI green. On the live site with the old API: no section, no button, 0 console errors. **STOP: the owner deploys Render (nexus-bi-api); health must say 0.15.0.**

### Task 8: Live checks

**Files:** Modify `docs/DEPLOYMENT.md`, `ROADMAP.md`, `docs/CASE_STUDY.md`
- [ ] **Step 1: Live checks** (node + `@playwright/test`, at most 30 requests per minute per IP): health `0.15.0`; retail revenue by weekday = plain Python on the CSV; en at 1440 px, es at 390 px; add a column, reload, shared link in a second browser; the README link still opens; 0 console errors. Record Add column → Dashboard times in "M20 timings" (target ≤ 2 s).
- [ ] **Step 2: Lighthouse** mobile live `/upload`, 3 runs on a quiet PC → median ≥ 95; also settles the open M19 box.
- [ ] **Step 3: Tick** the boxes, commit `docs: M20 live checks`, push, CI green, delete the ledger, update CLAUDE.md (M20 DONE).
