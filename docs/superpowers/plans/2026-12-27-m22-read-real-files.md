# M22 Read Real Files Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A visitor's own file opens with its dates as time, its codes never averaged and its names comparable, without touching a type.

**Architecture:** The current typing rules stay first. New readers (`services/date_reader.py`, code names, no-answer words, repeated names) only decide columns the current rules leave as id, category or text, plus whole-number columns with a telling name. A year or month column is kind `date` with a coarser `finest` grain that every service respects. Each new rule leaves a code in `ColumnProfile.reading`, shown on the profile page.

**Tech Stack:** FastAPI, Pydantic, pandas; Next.js 16, React 19, Vitest (node, no jsdom), Playwright + axe. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-27-m22-read-real-files-design.md` (every word list and limit is in its "Rules").

**Branch:** `feat/m22-real-files`. Sessions: S1 = Tasks 1-3 (readers), S2 = Tasks 4-5 (time, notes, API), S3 = Tasks 6-7 (web, E2E, merge), STOP for the owner's Render deploy, Task 8. Native execution (owner rule). Ledger: `.superpowers/sdd/2026-12-27-m22-read-real-files/progress.md`.

## Global Constraints

- The three samples keep every figure: `tests/fixtures/typing_golden.json` may change only in `typing_edge_cases.csv` / `datetimes` (Task 2) and by the added `reading` field (Task 5); the three sample cases of `packs.json` stay byte-identical.
- `tests/reference_typing.py` is not edited; `_parse_number`, `_numbers` and `_vote_separator` keep their results.
- A type set by the visitor always wins and leaves `reading` empty.
- `PARSE_RATE` 0.95 everywhere. Tie between day first and month first: day first, `ambiguous_dates` true.
- No public dataset enters the repository. Test files are hand-made with the same column names.
- No new `ColumnTyping` field before Task 5 (the golden records hash `asdict`); what a date column can show comes from `date_format`.
- Python computes every figure. `app_version` 0.17.0. Copy in en/es/fr, docs in English.
- Read `frontend/AGENTS.md` before writing Next.js code.
- Checks: `bash .superpowers/tools/pytest-parallel.sh` (`COV=1` adds coverage, floor 90), `bash .superpowers/tools/web-check.sh`; E2E build with `NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:8100`, `e2e-api.sh` up, `e2e-some.sh <filters>`; full E2E alone on the PC with `--workers=3`.

## Review Focus

1. A column of version numbers (`1.2.24`), phone numbers or fractions (`1/2`) must not become dates. Test: Task 2 `test_not_dates`.
2. A real count with a code-like word (`num_enfants`, `phone_calls`, `number of rooms`) must still be averaged. Test: Task 3 `test_counts_stay_measures`.
3. A survey column whose answers are `Oui`, `Non`, `NSP` keeps `NSP` as an answer. Test: Task 1 `test_no_answer_words_stay_in_categories`.
4. The visitor sets `year` to whole number: it is averaged again, formulas accept it, the note is gone. Test: Task 4 `test_year_override`, Task 7 (c).
5. The web app is live before the API: a profile without `reading` renders, `.tsv` gets the server's refusal in the visitor's language. Test: Task 6 step 1, Task 7 step 6.

---

### Task 1: Files and no-answer words

**Files:**
- Modify: `backend/app/services/csv_validation.py` (`DELIMITERS`, `decode_csv_bytes`), `backend/app/services/tabular.py`, `backend/app/services/typing_rules.py`, `backend/app/services/profiling.py` (sales template), `backend/app/api/datasets.py` (extensions, part types)
- Test: `backend/tests/test_tabular.py`, `test_typing_rules.py`, `test_profile_api.py`, `test_csv_validation.py`

**Interfaces:**
- Produces:
  - `tabular.TEXT_EXTENSIONS = (".csv", ".tsv", ".txt")`, `tabular.XLSX_EXTENSIONS = (".xlsx", ".xlsm")`; `load_table` and the generic endpoints accept both sets. `LoadedTable.file_type` stays `"csv" | "xlsx"`.
  - `csv_validation.DELIMITERS = (",", ";", "\t", "|")`.
  - `typing_rules.NO_ANSWER_WORDS: frozenset[str]` (spec list plus `#ref!`, `#value!`, `#div/0!`, `#name?`, `#num!`), compared with `_fold`.
- Part types: `.tsv` also `text/tab-separated-values`; `.xlsm` also `application/vnd.ms-excel.sheet.macroenabled.12` (compared in lower case).

- [ ] **Step 1: Failing loader tests.** Same 60-row table (`Ville`, `Montant`) in each form → 60 rows, 2 columns, same frame as the `.csv`: `f.tsv` with tabs, `f.txt` with `;`, `f.csv` with `|`, `f.csv` as UTF-16 LE and BE with a mark, `f.xlsm` (the bytes of an `.xlsx`). `test_utf16_without_mark_refused` → `binary_file`. `f.xls`, `f.ods` → 415 `unsupported_file_type`, message contains "save it as .xlsx".
- [ ] **Step 2: Failing retry tests.** `Report 2025\nVille;Montant\nLyon;12,5\n...` → header `Ville`, `Montant`, notice `title_rows_skipped`. A file that fails with every separator → the first error, unchanged (`ragged_row`, same line number).
- [ ] **Step 3: Failing no-answer tests,** 60 values:
  - `test_no_answer_words_in_numbers`: 10 % `n.c.`, rest `12,5` style → `number`, `unparsed == 6`, those cells NaN. Same with `NSP`, `..`, `?`.
  - `test_no_answer_words_need_half`: 60 % `n.c.` → not a number.
  - `test_no_answer_words_stay_in_categories`: `Oui`/`Non`/`NSP` → `category`, `NSP` among the values.
- [ ] **Step 4: Failing API tests.** `/profile` with a `.tsv` → 200, `sales_template` null even with the retail columns; the sales endpoints refuse `.tsv` as today.
- [ ] **Step 5: Run them** (`pytest tests/test_tabular.py tests/test_typing_rules.py tests/test_profile_api.py tests/test_csv_validation.py`). Expected: the new ones FAIL.
- [ ] **Step 6: Implement.** The retry lives in `_load_csv` only: catch `AppError` with code `ragged_row` or `single_column`, try the other separators that occur in the text, most frequent first, raise the first error if none loads.
- [ ] **Step 7: Run** the four files and `test_typing_golden.py`. Expected: PASS, golden untouched. **Commit** `feat(api): read tsv, txt, xlsm, UTF-16 and no-answer words in number columns`.

### Task 2: The second date reader

**Files:**
- Create: `backend/app/services/date_reader.py`, `backend/tests/test_date_reader.py`
- Modify: `backend/app/services/typing_rules.py` (`infer_column`, `_forced`, `_convert`), `backend/tests/fixtures/typing_golden.json`

**Interfaces:**
- Produces:
  - `DateReading(order: Literal["ymd", "dmy", "mdy"], rate: float, ambiguous: bool, has_time: bool, zone_dropped: bool)`, frozen.
  - `read_dates(counts: pd.Series) -> DateReading | None`: `counts` = `present.value_counts()`; `None` when fewer than half of the values have a date shape.
  - `convert_dates(values: pd.Series, order: str) -> pd.Series`: datetime64, NaT where not read, each distinct value parsed once.
- `ColumnTyping.date_format` holds `"flex:dmy"`, `"flex:mdy"` or `"flex:ymd"` for these columns, with the suffix `:zone` when a zone was dropped (Task 5 reads it for the note); `_convert` sends the prefix `flex:` to `convert_dates`.
- Order inside `infer_column`: boolean, current formats, `read_dates`, then the number rules. A visitor's override to `date`/`datetime` uses whichever reader has the better rate, the current one on a tie.
- One compiled pattern for numeric dates, one for month names (English, Spanish and French full names and usual short forms, folded, optional dot, optional `de`/`del`), one shared tail for time and zone. A value is read only if the whole text matches and `datetime(...)` accepts it.

- [ ] **Step 1: Failing tests,** parametrised `test_reads` (text → ISO moment, over a 60-value column in that form): `14/03/2025 09:41:22`, `3/14/2025 9:41:22`, `12/1/2010 8:26` in a column that also has `12/28/2010 8:26`, `3/14/2025 9:41 PM` → 21:41, `12:05 AM` → 00:05, `2025-03-14 09:41:22 +0100` and `2025-03-14T10:00:00Z` (clock time kept, `zone_dropped`), `2025/03/14 9:41:22 AM GMT+1`, `31/12/25` → 2025, `31/12/70` → 1970, `Jan 5, 2024`, `September 25, 2021`, `12 janv. 2024`, `5 de enero de 2024`, `12-Jan-24`, fractions of a second.
- [ ] **Step 2: Failing tests** `test_not_dates`: columns of `1.2.24`, `10.4.22`, `06 12 34 56 78`, `1/2`, `2024-T1`, `May` / `June`, `A-12-2024`, `99/99/2024` → `read_dates` gives `None` or a rate under 0.95, and the column kind equals today's.
- [ ] **Step 3: Failing tests** in `test_typing_rules.py`: `test_ambiguous_two_digit_years` (every day ≤ 12 → day first, `ambiguous_dates`), `test_one_order_per_column` (mixed orders → under 95 %, not a date), `test_flex_unparsed` (3 % bad values → `datetime`, `unparsed` counts them), `test_override_to_date_uses_new_reader`.
- [ ] **Step 4: Run.** Expected: FAIL.
- [ ] **Step 5: Implement,** then run the two files. Expected: PASS.
- [ ] **Step 6: Golden.** Run `test_typing_golden.py`: the only failing part is `typing_edge_cases.csv`, column `datetimes` (now `datetime`). Anything else is a bug. Regenerate with `scripts/make_typing_golden.py`, check with `git diff` that no sample key moved. Run `test_pack_fixtures.py`. Expected: PASS.
- [ ] **Step 7: Commit** `feat(api): read dates as Google Forms, Excel and shops write them`.

### Task 3: Codes and repeated names

**Files:**
- Modify: `backend/app/services/typing_rules.py`
- Test: `backend/tests/test_typing_rules.py`

**Interfaces:**
- Produces: `name_words(name: str) -> list[str]` (split at capitals, folded, `°` as `o`); `is_code_name(name: str) -> bool` (spec word lists: anywhere, or last word only); `has_leading_zero(present: pd.Series) -> bool`; `REPEATED_MAX_RATIO = 0.20`, `REPEATED_MAX_LENGTH = 40`.
- The unique-column rule of today (`_ID_NAME`) uses the split name too, so a unique `PassengerId` is an `id`.
- A code keeps kind `category` or `id` and its text; `_convert` already leaves such text alone.

- [ ] **Step 1: Failing tests:**
  - `test_codes`: `PassengerId` unique → `id`; `CustomerID` with values `17850.0` repeated, `Postal Code`, `code_postal`, `InvoiceNo`, `StockCode`, `SIRET` → `category` or `id`, never a measure; `region` with `07030`, `42420` → `category`, value `07030` kept.
  - `test_counts_stay_measures`: `num_enfants`, `number of rooms`, `phone_calls`, `Nombre d'enfants`, `Humid` (no word `id`), `decode_time`, `Quantity`, a column of `0` and `10` → `integer`.
  - `test_repeated_names`: 142 countries, 12 rows each → `category`; the same with 60-character texts → `text`; 147 values over 204 rows → `text`.
- [ ] **Step 2: Run.** Expected: FAIL. **Step 3: Implement.** **Step 4: Run** the file, golden and pack fixtures. Expected: PASS, no fixture change.
- [ ] **Step 5:** `bash .superpowers/tools/pytest-parallel.sh`; `scripts/bench_tables.py` on this branch and on `main`, `type` stage: no slower beyond noise. Write the figures in the ledger. **Commit** `feat(api): codes are never averaged, repeated names are dimensions`.

### Task 4: Years and months as time

**Files:**
- Modify: `backend/app/services/typing_rules.py`, `date_reader.py`, `profiling.py` (`value_label`, `_temporal`, `_top_values`), `explore.py` (`time_key`, `time_series`), `dashboard_cube.py` (`_time_dimension`), `ask_query.py`, `ask_parser.py`, `calculated.py`
- Test: `test_typing_rules.py`, `test_explore.py`, `test_dashboard_cube.py`, `test_dashboard_pack.py`, `test_ask_query.py`, `test_ask_parser.py`, `test_calculated.py`

**Interfaces:**
- Consumes: `name_words` (Task 3), `ColumnTyping.date_format`.
- Produces:
  - `ColumnTyping.finest -> Literal["day", "month", "year"]`, a property read from `date_format` (`"%Y"` → year; `"%Y-%m"`, `"%m/%Y"`, `"flex:my"` → month; else day). `"flex:my"` = month name and year.
  - `explore.period_axis(present: pd.PeriodIndex | pd.Series, grain: str) -> list[pd.Period]`: every period from first to last; for years, only every k-th when the greatest common divisor k of the gaps is 2 or more and there are at least 3 distinct years. Used by the cube, `time_series` and `execute_query`.
  - `value_label(value, kind, finest="day")` → `"1952"`, `"2024-03"` for coarse dates.
  - `AskColumn.finest`, default `"day"`; `ask_query.effective_grain(query, typed)` = the coarser of the asked grain and `finest`; the returned query carries it.
  - `calculated` reason `too_coarse`: year column → only part `year`; month column → `year`, `quarter`, `month`.

- [ ] **Step 1: Failing typing tests.** `year`, `release_year`, `Année`, `Año` with 1952-2007 → `date`, `finest == "year"`; `birth_year`, `Année de naissance`, `model_year` with 70-82, `years_experience`, `year` with a value 5000 → `integer`; `2024-03`, `03/2024`, `mars 2024` → `date`, `finest == "month"`. `test_year_override`: `{"year": "integer"}` → `integer`, mean as today, a formula accepts it.
- [ ] **Step 2: Failing service tests,** on a table `country` x `year` (1952, 1957, ..., 2007) x `lifeExp`:
  - `time_key` → `("year", "year")`; a two-year `year` column → grain `year`, not `month`; a two-month `2024-03` column → `month`, not `day`.
  - Cube time values = the 12 years, no others; with 1952, 1957, 1960 → every year 1952-1960. A daily or monthly axis is unchanged.
  - Pack: a `trend` block on `lifeExp`; no KPI, block or measure option named `year`.
  - Profile: temporal min `"1952"`, max `"2007"`.
  - Ask: "average lifeExp by year" → 12 rows, equal to a plain pandas groupby; the same with `time_grain: "month"` answers by year and says so in the returned query; "by month" on a day column is unchanged.
  - Calculated: `weekday` of `year` → 422 `invalid_calculated`, `too_coarse`; `year` of `year` → works.
- [ ] **Step 3: Run.** Expected: FAIL. **Step 4: Implement.** **Step 5: Run** the files, golden, pack fixtures. Expected: PASS, no sample change.
- [ ] **Step 6: Commit** `feat(api): year and month columns are time`.

### Task 5: Notes, API version, before and after

**Files:**
- Modify: `backend/app/schemas/explore.py`, `typing_rules.py`, `profiling.py`, `backend/app/core/config.py`, `tests/fixtures/typing_golden.json`
- Create: `backend/tests/test_real_files.py`, `.superpowers/tools/check-m22-public.py` (gitignored)

**Interfaces:**
- Produces: `ColumnProfile.reading: list[Literal["code", "year", "month", "zone_dropped", "no_answer_words"]] = []`; `ColumnTyping.reading: tuple[str, ...] = ()`. Overridden columns: empty.

- [ ] **Step 1: Failing tests** in `test_real_files.py`, each file written in the test (60 rows or more, public column names), through `build_pack` and `/profile`:
  - Google Forms (fr, en) → time column is the timestamp, a `trend` block, no reading note.
  - Online Retail → time `InvoiceDate`; measures are `Quantity` and `UnitPrice` only; `CustomerID` has `["code"]`.
  - Gapminder → key options contain `country` and `continent`, time `year`, `["year"]`.
  - Titanic → no measure `PassengerId`. Superstore → no measure `Postal Code`, first KPI after rows is `Sales` or `Profit`.
  - Flights → no association block with `year`. Shopify → time `Created at`, `["zone_dropped"]`. Netflix → time `date_added`.
  - A column with 10 % `n.c.` → `["no_answer_words"]`, `missing` counts them.
- [ ] **Step 2: Run,** FAIL; implement; PASS. Version 0.17.0. A category is not enough for Gapminder's `country` (found in S1): `dashboard_candidates.DIM_MAX = 30` keeps it out of the key options. Offer dimension columns with 31 to 1,000 values too (`DIM_OFFER_MAX`), last in the list and never in the automatic pick (ruling in S2: with equal row counts the block would show ten countries in alphabetical order and a big Other). The cube already folds the rest into Other. No sample has such a column, so `packs.json` must not change; add a unit test in `test_dashboard_candidates.py` for the order and one for 1,001 values.
- [ ] **Step 3: Golden** regenerated; a script in the ledger shows that, without `reading`, every record equals the old one, and that `reading` is empty for the samples.
- [ ] **Step 4:** `check-m22-public.py` takes a folder of downloaded files and prints kinds, KPIs, layout and time column; run it on `main` and on the branch, write the before/after table in the ledger. Any absurd figure left is judged there: fix it if a rule of the spec covers it, else note it.
- [ ] **Step 5:** `COV=1` full pytest, pip-audit, coverage ≥ 90. **Commit** `feat(api): say how a column was read; v0.17.0`. Push the branch.

### Task 6: Web

**Files:**
- Modify: `frontend/src/lib/api/exploreTypes.ts`, `lib/explore/text.ts`, `lib/format.ts` (dates `1952`, `2024-03`), `components/upload/{UploadWorkspace,JoinSection,SharedCard,ProfileView,CalculatedSection}.tsx`, `lib/i18n/app/{en,es,fr}.ts`
- Test: the matching `*.test.ts`

**Interfaces:**
- Consumes: `reading` (Task 5), `too_coarse` (Task 4).
- Produces: `ACCEPTED_FILES = ".csv,.tsv,.txt,.xlsx,.xlsm"` in `lib/explore/files.ts`, used by the three inputs; `readingLabel(t, code: string): string | null` (unknown code → `null`); `partsFor(column: ColumnProfile): DatePart[]`.
- Copy (en): `code` "Read as a code: counted and compared, never averaged."; `year` "Read as years."; `month` "Read as months."; `zone_dropped` "Time zone left out: hours are as written in the file."; `no_answer_words` "Words such as n.c. or NSP count as missing."; `too_coarse` "{column}: {value} has no such part."; limits line "CSV, TSV, TXT or Excel (.xlsx, .xlsm), up to 5 MB, 50,000 rows and 200 columns." (rest of the line unchanged); `unsupported_file_type` names the new types and says to save `.xls` and `.ods` as `.xlsx`.

- [ ] **Step 1: Failing unit tests:** `readingLabel` in the three languages and for an unknown code; a profile without `reading` passes its guard and gives no lines; `partsFor` = `["year"]` for reading `year`, year/quarter/month for `month`, today's list otherwise; date formatting leaves `1952` alone and writes `2024-03` as a month; `too_coarse` in the reason table test.
- [ ] **Step 2: Run,** FAIL; implement; the notes go under the column name on the profile page, with the warnings. PASS.
- [ ] **Step 3:** `web-check.sh`, build. Look at the profile page and Dashboard of a Gapminder style file, 1440 dark en and 390 light es: axes, filters by period, brush, note texts, no sideways scroll. **Commit** `feat(web): new file types and how each column was read`.

### Task 7: E2E, docs, merge

**Files:**
- Create: `frontend/e2e/real-files.spec.ts`, `frontend/e2e/fixtures/{forms-fr.csv,panel-years.tsv,orders.csv}` (hand-made, synthetic)
- Modify: `docs/{METRICS,ASK,QA,SECURITY,DEPLOYMENT,CASE_STUDY}.md`, `README.md`, `ROADMAP.md`, `ARCHITECTURE.md`

- [ ] **Step 1: E2E tests,** both projects:
  - (a) `forms-fr.csv` → Dashboard has a trend; a brush on it changes the row count.
  - (b) `orders.csv` (`CustomerID`, `Postal Code`, `InvoiceDate`, `Sales`) → KPIs name `Sales`, never the codes; the profile page says why.
  - (c) `panel-years.tsv` → trend over the listed years only; set `year` to whole number, apply → it is a measure and the note is gone.
  - (d) Ask "average lifeExp by year" → one point per year, the figure of one year equals the fixture's own mean, computed in the test.
  - (e) add column, part of a date on `year` → only "Year" is offered.
  - (f) es: notes and limits line in Spanish; axe on the profile page, both themes.
- [ ] **Step 2: Run** `e2e-some.sh real-files`, then the full E2E alone on the PC. Expected: PASS.
- [ ] **Step 3: Docs.** METRICS "Column kinds and roles", "Loading", time axis; ASK grain rule; SECURITY (`.xlsm` macros never run, why `.ods` is refused); DEPLOYMENT "M22 release checks" unticked; CASE_STUDY: the before/after of the public files, test counts, Lighthouse and speed figures of v0.16.0 that are still the v0.15.0 ones; QA counts; README, ROADMAP, ARCHITECTURE.
- [ ] **Step 4: Full checks:** pytest with coverage, web-check, build, pip-audit, npm audit, Lighthouse mobile local `/upload` x3 (median ≥ 95).
- [ ] **Step 5: Final self-review** of the branch against the spec and Review Focus. Fast-forward merge to `main`, push, CI green, delete the branch.
- [ ] **Step 6:** live web with API v0.16.0: samples open, README link 73 rows, a `.tsv` is refused with a clear message, 0 unexpected console errors. **STOP: the owner deploys Render v0.17.0.**

### Task 8: Live checks (after the owner's deploy)

- [ ] **Step 1:** health `0.17.0`. The limit is 30 requests per minute and IP: wait 60 s between batches.
- [ ] **Step 2:** `/dashboard` for the three samples equals the local answer apart from tokens; `orders.csv` → no code among the measures; `panel-years.tsv` with `/query` "average lifeExp by year" = plain Python.
- [ ] **Step 3:** browser, en 1440 and es 390: `forms-fr.csv` and `panel-years.tsv` from the drop zone to the Dashboard, notes, README link 73 rows, footer v0.17.0, 0 console errors.
- [ ] **Step 4:** time from choosing the file to its profile, and to the Dashboard, 4 runs (recorded); `/profile` of the Messy workbook as an own file no slower than 5.8 s at the median.
- [ ] **Step 5:** Lighthouse mobile live `/upload` x3 (median ≥ 95). Tick the checks, add "M22 timings", move the rulings to the end of the spec, delete the ledger, ROADMAP "Done", CLAUDE.md "M22 DONE". Commit and push.
