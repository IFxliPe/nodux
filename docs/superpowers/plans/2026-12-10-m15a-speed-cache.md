# M15a Speed + Table Cache Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A real Excel file like ADEME (4000 x 40, 6 sheets) profiles and builds its dashboard in ≤ 8 s each on Render free, and every later Explore / Ask / sheet switch / export answers in ≤ 3 s, with byte-identical numbers.

**Architecture:** (1) Faster parsing: `python-calamine` reads xlsx values in one pass; uncached formulas and error cells are counted from the sheet XML only when needed; Cramér's V is vectorised; candidate scoring loses repeated work. (2) An in-process, RAM-only LRU `TableCache` keyed by a random token holds the raw upload and the parsed `LoadedTable` per sheet; the five generic endpoints accept `file` **or** `table_token`. (3) The frontend keeps the token per `File` object, sends it instead of the file, and silently resends the file once on `410 table_expired`.

**Tech Stack:** FastAPI + pandas 3.1.2 + numpy, python-calamine 0.10.0 (new, owner OK 2026-12-10), defusedxml (already pinned), Next.js 16 + vitest + Playwright.

**Spec:** `docs/superpowers/specs/2026-12-10-m15-cv-ready-design.md` (Part 1 only).

**Branch:** `feat/m15a-speed`. **Ledger:** `.superpowers/sdd/2026-12-10-m15a-speed-cache/progress.md` (rulings, timings, deferred minors). **Sessions:** S1 = Tasks 1-3 (backend speed + cache service), S2 = Tasks 4-6 (API, frontend, E2E, docs, release).

## Global Constraints

- Python computes every base number; the cache stores parsed input (`LoadedTable`), never results. A cached and an uncached request return the same body except `table_token` / `table_expires_in`.
- Cache: RAM only, never disk. Defaults: `NEXUS_TABLE_CACHE_MAX_MB=150`, `NEXUS_TABLE_CACHE_IDLE_SECONDS=900`, `NEXUS_TABLE_CACHE_MAX_AGE_SECONDS=7200`, `NEXUS_TABLE_CACHE_MAX_ENTRIES=8`. `0` MB disables it.
- Token = `secrets.token_urlsafe(16)` (22 chars), never a content hash, never bound to IP, only in the multipart body (never URL path or query).
- Errors: unknown/expired/malformed token = **410 `table_expired`**; both file and token = **422 `file_and_token`**; neither = existing **422 `missing_file`**. `POST /api/v1/datasets/table/forget` always **204**.
- Generic endpoints only: `/profile`, `/explore`, `/dashboard`, `/query`, `/explore/export`. Sales endpoints (`/validate`, `/analyze`, `/export`) stay file-only.
- Rate limit 30/min unchanged; cached calls still count.
- `app_version` = `0.9.0`.
- Local targets on the bench synthetic file: xlsx load ≤ 1.5 s, pack ≤ 2 s. Live targets (Render free, ADEME): profile ≤ 8 s, dashboard ≤ 8 s, later calls ≤ 3 s.
- Render free: 512 MB RAM, 1 worker. RSS with a full cache must stay < 400 MB, else lower the default cap.
- New UI text in en/es/fr. Read `frontend/AGENTS.md` before Next.js code. Frontend commands `npm.cmd`; backend `backend\.venv\Scripts\python.exe`; vitest from PowerShell; E2E with `--workers=2`.
- The owner's ADEME file (`C:\Users\Felipe\Projets\Projet Industrial\Tache 1\sorties\Base_ADEME_nettoyee.xlsx`) is used for local timing only, never committed, never copied into the repo.

## Review Focus

1. **Retry keeps the whole request.** A 410 on a sheet switch, a filtered Explore or an Ask question must resend the file *with* the same sheet, overrides, filters, text/query and locale, not a bare file. Test in Task 5 (`retry keeps every form field`).
2. **Aborted request mid-retry.** A visitor who changes a filter while a retry runs must not get a stale token stored or a second retry. Test in Task 5 (`aborted request does not retry or store a token`).
3. **An error does not drop the entry.** A 422 (bad override, unknown sheet) sent with a token must leave the entry usable for the next call. Test in Task 3 (`load error keeps the entry`) and Task 4 (`error keeps entry`).
4. **Two first uploads of the same file** (two tabs, double click) create two independent tokens; both work; neither visitor can reach the other's entry by content. Test in Task 3 (`same bytes give different tokens`).
5. **Sales endpoints given only a token** answer `422 missing_file`, never 500 and never read the cache. Test in Task 4 (`sales endpoint ignores token`).

---

### Task 1: Calamine xlsx reader + XML scan + bench script

**Files:**
- Create: `backend/app/services/xlsx_parts.py`
- Modify: `backend/app/services/tabular.py:15,188-348` (openpyxl reading replaced)
- Modify: `backend/requirements.txt` (add `python-calamine==0.10.0`; keep `openpyxl`, still used by tests and sample scripts)
- Create: `backend/scripts/bench_tables.py`
- Test: `backend/tests/test_tabular_xlsx.py`, `backend/tests/test_xlsx_parts.py`

**Interfaces:**
- Produces: `sheet_paths(archive: zipfile.ZipFile) -> dict[str, str]` (sheet name → zip member, from `xl/workbook.xml` + `xl/_rels/workbook.xml.rels`, parsed with `defusedxml`); `@dataclass(frozen=True) SheetScan(uncached_formulas: int, error_cells: int)`; `scan_sheet(archive: zipfile.ZipFile, path: str) -> SheetScan`.
- Produces: `load_table(raw, filename, limits, sheet=None) -> LoadedTable` — signature and `LoadedTable` unchanged.
- Produces: `bench_tables.py [--file PATH] [--sheet NAME] [--dump-pack OUT.json] [--repeat N]` prints one line per stage: `load`, `type`, `profile`, `explore`, `pack` with median seconds.

- [ ] **Step 1: Characterisation test on today's reader (must PASS before any change)**

In `test_tabular_xlsx.py`, `test_xlsx_type_zoo_matches_previous_reader`: openpyxl workbook, sheet `Data`, header `[None, "int", "float", "bool", "date", "datetime", "time", "text", "neg", "pct"]`, row `[None, 42, 3.5, True, date(2024,3,1), datetime(2024,3,1,13,5), time(8,30), " hi ", -7, 0.25]` (`pct` cell `number_format = "0%"`), second row `[None, 1.0, None, ...]` with `datetime(2024,3,2)` under `date`.

```python
assert list(table.frame.columns)[0] == "column_1"
assert table.frame.iloc[0].tolist() == [None, "42", "3.5", "true", "2024-03-01",
                                        "2024-03-01T13:05:00", "08:30:00", "hi", "-7", "0.25"]
assert table.frame.iloc[1].tolist()[:2] == [None, "1"]
assert table.frame.iloc[1]["date"] == "2024-03-02"
```

Run: `backend\.venv\Scripts\python.exe -m pytest tests/test_tabular_xlsx.py -q` (from `backend/`). Expected: PASS on the current openpyxl code. Commit it alone (`test: pin xlsx cell conversion before the calamine switch`).

- [ ] **Step 2: Write the failing tests for the new behaviour**

`test_tabular_xlsx.py`:
- `test_xlsx_error_cells_read_as_blank_with_notice`: cell `"#DIV/0!"` with `data_type = "e"` plus a normal value in the same column → that cell is `None`; one notice contains `"1 cell(s) hold an Excel error"`.
- `test_xlsx_mixed_cached_formulas_counted`: 3 formula cells, then the test helper `_with_cached_values(raw, "xl/worksheets/sheet1.xml", {"D2": "2"})` rewrites the zip so D2 gets `<v>2</v>` → `D2 == "2"`, notice contains `"2 formula cell(s) have no saved result"`.
- Existing `test_xlsx_formula_without_cached_value_is_reported` and `test_xlsx_chart_sheet_is_skipped_or_rejected` must keep passing unchanged.

`test_xlsx_parts.py`:
- `test_sheet_paths_follow_relationships`: workbook with sheets `ReadMe`, `Base lisible` → `{"ReadMe": "xl/worksheets/sheet1.xml", "Base lisible": "xl/worksheets/sheet2.xml"}`.
- `test_scan_sheet_without_formulas_or_errors_is_zero`: → `SheetScan(0, 0)`.
- `test_scan_sheet_counts_namespaced_prefix`: XML using `<x:c><x:f>` prefixes (hand-written part) is counted the same.

Run: same command. Expected: new tests FAIL (`ModuleNotFoundError: app.services.xlsx_parts`, error cell still `"#DIV/0!"`).

- [ ] **Step 3: Implement `xlsx_parts.py`**

`scan_sheet` reads the member once; fast path returns `SheetScan(0, 0)` when the bytes match neither `rb"<(?:\w+:)?f[\s>/]"` nor `rb't="e"'`. Otherwise `defusedxml.ElementTree.iterparse` on `end` events of `c` elements (namespace-agnostic: compare `tag.rsplit("}", 1)[-1]`): a cell with an `f` child and no non-empty `v` child = uncached formula; a cell with `t="e"` = error cell. `elem.clear()` after each cell.

- [ ] **Step 4: Switch `_load_xlsx` to calamine**

- Keep `check_xlsx_archive` first (zip-bomb guard), then `python_calamine.CalamineWorkbook.from_filelike(io.BytesIO(raw))`. Any `python_calamine.CalamineError` subclass or `zipfile.BadZipFile` → `AppError(422, "invalid_xlsx", ...)` with today's messages.
- `sheets` = `workbook.sheet_names`; data sheets = `sheets_metadata` entries with `typ == SheetTypeEnum.WorkSheet`.
- Rows: `get_sheet_by_name(sheet).to_python(skip_empty_area=False)` (keeps a leading empty column/row, as openpyxl did). Then the same `_trim`, blank-row skip, header, `max_xlsx_cells` and `max_rows` checks with today's codes and messages.
- `_xlsx_cell`: `""` from calamine is blank; calamine gives `date` for date-only cells and `float` for integers — existing conversions already produce the strings pinned in Step 1.
- `_default_sheet`: sizes from `sheet.height` / `sheet.width` of the loaded calamine sheet (replaces `_declared_size`; same rule: first sheet unless it has one column, then biggest 2+ column table within the cap, earlier sheet on tie).
- When the frame has a blank: `scan_sheet(archive, sheet_paths(archive)[sheet])`; notices, in this order: today's formula sentence (unchanged text), then `f"{n:,} cell(s) hold an Excel error (#DIV/0!, #N/A, ...) and were read as blank."`.
- Delete `_open_workbook`, `_sheet_rows`, `_count_uncached_formulas`, `_declared_size`, the `openpyxl` import.

- [ ] **Step 5: Run the backend suite**

Run: `backend\.venv\Scripts\python.exe -m pytest -q`. Expected: all pass (431 before this plan + new tests). Any other xlsx difference found by existing tests is a ruling in the ledger, not a silent fixture edit.

- [ ] **Step 6: Bench script and first timings**

`bench_tables.py` without `--file` writes a seeded synthetic workbook to a temp dir: sheet 1 `ReadMe` (one column, 5 lines), sheet 2 `Data` 4000 x 40 (id, age 18-90, age bracket of age, 12 categorical columns 3-15 values, 15 numeric, 5 Likert 1-5, 2 date columns, 2 free-text, 3 columns of 50 uncached formulas each). Stages call the real services (`load_table`, `type_table`, `build_profile`, `explore_dataset`, `build_pack`), median of `--repeat` (default 3).

Run: `backend\.venv\Scripts\python.exe scripts/bench_tables.py` and `... --file "C:\Users\Felipe\Projets\Projet Industrial\Tache 1\sorties\Base_ADEME_nettoyee.xlsx"`. Expected: `load` ≤ 1.5 s on the synthetic file. Record both outputs in the ledger (before: ADEME load 4.2 s).

- [ ] **Step 7: pip-audit and commit**

Run: `uvx pip-audit@2.10.1 -r backend/requirements.txt`. Expected: no known vulnerabilities.

```bash
git add backend/app/services/xlsx_parts.py backend/app/services/tabular.py backend/requirements.txt backend/scripts/bench_tables.py backend/tests/test_tabular_xlsx.py backend/tests/test_xlsx_parts.py
git commit -m "perf(api): read xlsx with calamine; count uncached formulas and error cells from the sheet XML"
```

---

### Task 2: Vectorised Cramér's V + leaner candidate scoring

**Files:**
- Modify: `backend/app/services/explore.py:139-180`
- Modify: `backend/app/services/dashboard_candidates.py` (hot spots found by profiling)
- Test: `backend/tests/test_explore.py`

**Interfaces:**
- Consumes: `bench_tables.py --dump-pack` (Task 1).
- Produces: `cramers_v_codes(a: np.ndarray, b: np.ndarray) -> tuple[float | None, int]` in `explore.py` (int codes, `-1` = missing). `relationships(typed)` output unchanged.

- [ ] **Step 1: Snapshot today's packs**

Run `bench_tables.py --dump-pack <scratchpad>/before-synthetic.json`, same for the survey sample xlsx and ADEME. These files stay in the scratchpad.

- [ ] **Step 2: Failing test against the old algorithm**

`test_cramers_v_matches_crosstab_reference`: the test file holds `_reference(a, b)` = today's `_cramers_v` body (crosstab version) verbatim. Cases: every dimension pair of the survey sample, plus a seeded synthetic pair with 30 % NaN and categories that appear only on rows where the other side is NaN. For each: `cramers_v_codes(pd.factorize(a)[0], pd.factorize(b)[0])` vs `_reference(a, b)` → same `n`, value `None` in both or `abs(diff) < 1e-12`.

Run: `pytest tests/test_explore.py -q`. Expected: FAIL (`cramers_v_codes` not defined).

- [ ] **Step 3: Implement `cramers_v_codes` and use it in `relationships`**

Keep rows where both codes ≥ 0; `n < MIN_PAIR_ROWS` → `(None, n)`. Table = `np.bincount(a * width_b + b, minlength=width_a * width_b).reshape(...)`, then **drop all-zero rows and columns** (crosstab only lists categories present in the pair rows), then the same chi² formula and `clean_float`. `relationships` factorises each dimension once (`pd.factorize(series, use_na_sentinel=True)`) before the pair loop. Remove `_cramers_v` if nothing else imports it (grep).

- [ ] **Step 4: Profile and trim candidate scoring**

Run `python -m cProfile -s cumtime scripts/bench_tables.py --repeat 1` on the synthetic file; record the top 10 cumulative entries under `score_candidates` in the ledger. Remove repeated work (typical: the same group-by or `notna()` mask recomputed per candidate → compute once per column and pass it down). Each change must keep the output identical.

- [ ] **Step 5: Verify identical output**

Run `bench_tables.py --dump-pack <scratchpad>/after-*.json` for the three files and compare with Step 1 (Python `json.load` equality). Expected: equal. Run `pytest -q`. Expected: all pass, including `test_pack_fixtures.py` (packs.json unchanged; do **not** regenerate it). Bench `pack` ≤ 2 s on the synthetic file; record before/after in the ledger.

- [ ] **Step 6: Commit**

```bash
git commit -am "perf(api): vectorised Cramér's V and leaner candidate scoring (identical packs)"
```

---

### Task 3: TableCache service + settings

**Files:**
- Create: `backend/app/services/table_cache.py`
- Modify: `backend/app/core/config.py` (four settings)
- Test: `backend/tests/test_table_cache.py`, `backend/tests/test_config.py`

**Interfaces:**
- Consumes: `load_table`, `LoadedTable`, `TableLimits` (tabular.py).
- Produces (all in `table_cache.py`):
  - `@dataclass(frozen=True) CacheLimits(max_bytes: int, idle_seconds: int, max_age_seconds: int, max_entries: int)`
  - `class TableCache(limits: CacheLimits, clock: Callable[[], float] = time.monotonic)` with
    `store(raw: bytes, filename: str, sheet: str | None, table: LoadedTable) -> str | None`,
    `lookup(token: str) -> tuple[bytes, str] | None` (touches last-used),
    `sheet(token: str, sheet: str | None) -> LoadedTable | None`,
    `add_sheet(token: str, sheet: str | None, table: LoadedTable) -> None`,
    `forget(token: str) -> None`, `expires_in(token: str) -> int | None`, `stats() -> tuple[int, int]` (entries, bytes).
  - `@dataclass(frozen=True) CachedLoad(table: LoadedTable, raw: bytes, filename: str, token: str | None, expires_in: int | None)`
  - `load_table_cached(cache: TableCache, limits: TableLimits, *, token: str | None, raw: bytes | None, filename: str | None, sheet: str | None, store: bool = True) -> CachedLoad`
  - `TABLE_EXPIRED = AppError(410, "table_expired", "This table is no longer in memory. Send the file again.")` raised (new instance each time) by `load_table_cached` on a miss.
  - Settings: `table_cache_max_mb: int = Field(150, ge=0, le=400)`, `table_cache_idle_seconds: int = Field(900, gt=0, le=3600)`, `table_cache_max_age_seconds: int = Field(7200, gt=0, le=86400)`, `table_cache_max_entries: int = Field(8, ge=1, le=64)`.

Rules the tests pin: sheet key = `sheet or ""`; a default-sheet load (`sheet=None`) is stored under `""` **and** under `table.sheet` when that is not `None`. Entry bytes = `len(raw)` + `frame.memory_usage(deep=True).sum()` of each distinct frame. Eviction on `store`/`add_sheet`: expired entries first, then least recently used, until bytes ≤ cap and entries ≤ max. A file whose own bytes exceed the cap is not stored (`None`). `add_sheet` never evicts the entry it adds to; if that entry alone would exceed the cap, the sheet is not added. Token not matching `^[A-Za-z0-9_-]{16,64}$` = miss. `expires_in` = `ceil(min(idle remaining, max-age remaining))`. One `threading.Lock` around every dict/bytes change; loading runs outside the lock.

- [ ] **Step 1: Write the failing tests** (`FakeClock` with `.now` float and `advance(s)`)

- `test_store_returns_random_token`: 22 chars, `[A-Za-z0-9_-]`; `test_same_bytes_give_different_tokens`: two stores of the same bytes → different tokens, both `lookup` ok.
- `test_idle_expiry`: lookup at +899 s ok (touch), then +899 s ok again, then +901 s → `None`.
- `test_absolute_expiry`: touched every 600 s, gone at 7200 s.
- `test_lru_eviction_under_byte_cap` (cap fits two entries: third store evicts the least recently *used*, not the oldest), `test_expired_evicted_first`, `test_max_entries`.
- `test_file_bigger_than_cap_not_stored` → `None`, `stats()` unchanged; `test_zero_cap_disables` → `store` `None`, `lookup` `None`.
- `test_add_sheet_never_evicts_its_own_entry`.
- `test_malformed_token_is_a_miss` (`""`, `"../x"`, 200 chars).
- `test_forget_then_lookup_misses`; `forget` on an unknown token does not raise.
- `test_thread_safety`: 8 threads × 200 random store/lookup/forget → no exception; `stats()[1]` equals the sum of the remaining entries' bytes.
- `test_load_table_cached_reuses_frame`: upload path returns a token; token path for the same sheet returns the same frame object (`is`); default sheet reachable by `None` and by its resolved name.
- `test_load_error_keeps_entry`: token + unknown sheet → `AppError` `unknown_sheet`; next token call with a valid sheet works.
- `test_load_table_cached_miss_raises_410`: status 410, code `table_expired`.
- `test_store_false_creates_no_entry`.
- `test_config.py`: defaults (150, 900, 7200, 8) and `NEXUS_TABLE_CACHE_MAX_MB=0` accepted; `-1` rejected.

Run: `pytest tests/test_table_cache.py tests/test_config.py -q`. Expected: FAIL (module missing).

- [ ] **Step 2: Implement** `table_cache.py` and the settings.

- [ ] **Step 3: Run** `pytest -q` and `pytest --cov=app --cov-report=term -q`. Expected: all pass, coverage ≥ 90 % (CI floor; was 97 %).

- [ ] **Step 4: Commit**

```bash
git add backend/app/services/table_cache.py backend/app/core/config.py backend/tests/test_table_cache.py backend/tests/test_config.py
git commit -m "feat(api): in-memory table cache with random tokens, idle/absolute expiry and LRU byte cap"
```

**End of S1:** update ledger + CLAUDE.md status, push branch, user runs `/clear`.

---

### Task 4: API — file or token, 410, forget, v0.9.0

**Files:**
- Modify: `backend/app/main.py` (`app.state.table_cache = TableCache(CacheLimits(settings.table_cache_max_mb * 1024 * 1024, ...), clock=clock)`)
- Modify: `backend/app/api/datasets.py:64,109-159,269-434`
- Modify: `backend/app/schemas/explore.py` (`ProfileResponse`, `ExploreResponse`), `schemas/dashboard.py` (`DashboardPack`), `schemas/ask.py` (`QueryResponse`): add `table_token: str | None = None`, `table_expires_in: int | None = None`
- Modify: `backend/app/core/config.py` (`app_version = "0.9.0"`), `backend/tests/test_api.py`, `backend/tests/test_dashboard_api.py` (version strings)
- Test: `backend/tests/test_table_cache_api.py`

**Interfaces:**
- Consumes: Task 3 (`load_table_cached`, `TableCache`).
- Produces: `_read_upload(request, settings, extensions=(".csv",), allow_token: bool = False) -> _Upload` with `_Upload(raw: bytes | None, filename: str | None, fields: dict[str, str], token: str | None)`; `"table_token"` added to `FORM_FIELDS`. JSON responses carry `table_token` (string, or `null` when nothing is cached) and `table_expires_in`. Route `POST /api/v1/datasets/table/forget` → 204, empty body.

Rules: with `allow_token=False` the `table_token` field is ignored (sales endpoints behave exactly as today). With `allow_token=True`: file + token → 422 `file_and_token` ("Send either the file or table_token, not both."); token only → cache path; file only → load, then store. `/explore/export` calls `load_table_cached(..., store=False)`: it uses a token but never creates an entry. The forget route parses the form only when the content type is multipart or urlencoded, and answers 204 for any input.

- [ ] **Step 1: Write the failing tests** (`client` fixture per test from `create_app(settings, clock=fake)`; samples = survey CSV and XLSX from `frontend/public/samples/`; a 2-sheet workbook built in the test)

- `test_upload_returns_token_and_expiry`: `/profile` → `table_token` 22 chars, `table_expires_in == 900`.
- `test_token_response_equals_upload_response[profile|explore|dashboard|query]` × `[csv|xlsx]`: same body after popping the two token fields (explore with a filter, query with the first English example question of `docs/ASK.md` that answers on the survey sample).
- `test_cache_disabled_same_body`: `table_cache_max_mb=0` → `table_token is None`, body equal to the cached app's body minus token fields.
- `test_unknown_token_410` and malformed token → 410 `table_expired`; `test_expired_after_idle`: clock +901 s → 410.
- `test_file_and_token_422`; `test_neither_422_missing_file`; `test_token_in_query_string_ignored` (`?table_token=...`, no file) → 422 `missing_file`.
- `test_sheet_switch_with_token`: token from sheet A, `/profile` with `sheet=B` → 200, `sheet == "B"`, no file sent.
- `test_error_keeps_entry`: token + `overrides` with an unknown kind → 422; next token call 200.
- `test_forget_always_204`: known, unknown, garbage, missing field, JSON body → 204; known token afterwards → 410.
- `test_export_with_token_same_csv`: CSV bytes equal to the file upload's CSV after dropping the generated-at line; `test_export_with_file_creates_no_entry` (`stats()` unchanged).
- `test_sales_endpoint_ignores_token`: `/analyze` with only `table_token` → 422 `missing_file`.
- `test_cached_calls_count_for_rate_limit`: `rate_limit_per_minute=2` → third token call 429.

Run: `pytest tests/test_table_cache_api.py -q`. Expected: FAIL.

- [ ] **Step 2: Implement** the wiring (helpers `_cache(request) -> TableCache`, `_with_token(model, load: CachedLoad)` = `model.model_copy(update={"table_token": ..., "table_expires_in": ...})`; `build_pack` keeps getting `load.raw` so the fingerprint is unchanged). Update the module docstring (no longer "processed and discarded": point to docs/SECURITY.md).

- [ ] **Step 3: Run** `pytest -q` (all), `pytest --cov=app -q` (≥ 90 %), `uvx pip-audit@2.10.1 -r requirements.txt`. Expected: pass, clean.

- [ ] **Step 4: Commit**

```bash
git commit -am "feat(api): generic endpoints accept a table token; 410 table_expired; forget route; v0.9.0"
```

---

### Task 5: Frontend — token per file, silent retry, forget, slow hint

**Files:**
- Create: `frontend/src/lib/api/tableTokens.ts`, `frontend/src/lib/useDelayedFlag.ts` (+ `useDelayedFlag.test.ts`)
- Modify: `frontend/src/lib/api/client.ts:195-310`, `client.test.ts`
- Modify: `frontend/src/lib/api/exploreTypes.ts`, `dashboardTypes.ts`, `askTypes.ts` (optional `table_token?: string | null; table_expires_in?: number | null` on the 4 response types)
- Modify: `frontend/src/components/upload/UploadWorkspace.tsx`
- Modify: `frontend/src/lib/i18n/app/{en,es,fr}.ts` (`upload.slowHint`)

**Interfaces:**
- Consumes: Task 4 API contract.
- Produces: `tokenFor(file: File): string | undefined`, `rememberToken(file: File, token: string | null | undefined): void` (null/undefined deletes), `dropToken(file: File): void` — a module-level `WeakMap<File, string>` (replaces the spec's `{file, token, sheet}` handle: callers keep passing `File`, no component signature changes). In `client.ts`: `tableForm(file, options, token?: string): FormData` (token → `table_token` field, no `file` field); `forgetTable(file: File): void`; `useDelayedFlag(active: boolean, ms: number): boolean`. Public signatures of `profileDataset`, `exploreDataset`, `askDataset`, `exportExplore`, `dashboardPack` unchanged.

Rules: one private helper does send-with-token → on `ApiError` with `status === 410 && code === "table_expired"` and a token was sent → `dropToken`, rebuild the **same** form with the file, send once more. Any other error, or an abort, is rethrown with no retry. After a JSON success, `rememberToken(file, body.table_token)`. `forgetTable`: no token → nothing; else `dropToken` and `fetch(.../datasets/table/forget, { method: "POST", body: form with table_token, keepalive: true })`, errors swallowed. `UploadWorkspace`: when a different `File` replaces the current one (upload, drop, sample) → `forgetTable(previous)`; `pagehide` listener → `forgetTable(current)` (ref, removed on unmount). Slow hint: `useDelayedFlag(status.kind === "loading", 4000)` shows `t.upload.slowHint` under the "Reading …" line inside the existing status region; no progress bar.

Copy:
- en `"Large Excel files can take up to ~20 s on the free server."`
- es `"Los archivos de Excel grandes pueden tardar hasta ~20 s en el servidor gratuito."`
- fr `"Les gros fichiers Excel peuvent prendre jusqu’à ~20 s sur le serveur gratuit."`

- [ ] **Step 1: Read `frontend/AGENTS.md`.**

- [ ] **Step 2: Write the failing tests** (`client.test.ts`, existing `stubFetch` pattern; token `"tok_aaaaaaaaaaaaaaaaaa"`)

- `sends table_token instead of the file once a token is known`: profile answer carries the token → next `exploreDataset` form: `get("table_token") === token`, `get("file") === null`, `sheet`/`overrides`/`filters` present; URL has no `table_token`.
- `retry keeps every form field`: `askDataset` with sheet, overrides, filters, text; fetch #1 → 410 `table_expired`, #2 → 200 with token `"tok_bbbbbbbbbbbbbbbbbb"` → form #2 has `file`, no `table_token`, identical other fields; `tokenFor(file)` is the new token.
- `no retry on other errors`: 422 → 1 fetch, `ApiError` code from body.
- `aborted request does not retry or store a token`: abort during fetch #1 → 1 fetch, `tokenFor(file)` unchanged.
- `null table_token drops the stored token`.
- `export uses the token and retries with the file on 410` (also keeps `locale`).
- `forgetTable posts the token with keepalive and drops it`: `init.keepalive === true`, URL ends `/datasets/table/forget`; no fetch when no token.
- `useDelayedFlag.test.ts` (fake timers): false at 3999 ms, true at 4000 ms, false again right after `active` becomes false.

Run (PowerShell, from `frontend/`): `npm.cmd test`. Expected: new tests FAIL.

- [ ] **Step 3: Implement** the files above.

- [ ] **Step 4: Run** `npm.cmd test`, `npm.cmd run typecheck`, `npm.cmd run lint`. Expected: all pass, clean.

- [ ] **Step 5: Commit**

```bash
git commit -am "feat(web): reuse the server table token, resend the file once on 410, forget on leave, slow-upload hint"
```

---

### Task 6: E2E, docs, memory check, release

**Files:**
- Create: `frontend/e2e/table-cache.spec.ts`, `backend/scripts/measure_cache_rss.py`
- Modify: `docs/SECURITY.md`, `docs/DEPLOYMENT.md`, `docs/QA.md`, `README.md`, `NEXUS_BI_ROADMAP.md`, `.superpowers/sdd/2026-12-10-m15a-speed-cache/progress.md`

**Interfaces:**
- Consumes: everything above.

- [ ] **Step 1: E2E tests** (run on both projects, desktop 1440 + mobile 390)

- `later calls send the token, not the file`: upload the survey sample, open Explore, apply a filter; every request to `/datasets/(explore|dashboard|query)` after `/profile` has `name="table_token"` and no `name="file"` in `postData()`.
- `an expired token is recovered silently`: `page.route` fulfils the first token request to `/datasets/dashboard` with 410 `{"error":{"code":"table_expired","message":"x","details":null}}`, then lets requests through → dashboard headline visible, no error alert, the retried request contains `name="file"`.
- `slow first upload shows the honest hint`: route delays `/datasets/profile` by 5 s → `slowHint` text visible, gone after the profile shows.

Run: rebuild with `NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:8100`, then `npm.cmd run test:e2e -- --workers=2` (close the Playwright MCP browser first). Expected: all pass (96 + new, 2 skip).

- [ ] **Step 2: RSS check**

`measure_cache_rss.py`: in-process `TestClient` app with default settings; uploads seeded synthetic CSVs (Task 1 generator logic, CSV variant, ~4 MB each, different seeds) until `stats()` bytes stop growing (cap reached); prints cache bytes and process RSS (Windows: `ctypes` `GetProcessMemoryInfo`; Linux: `/proc/self/statm`). Expected: RSS < 400 MB. If not, lower the `table_cache_max_mb` default and record why in the ledger.

- [ ] **Step 3: Docs**

- `docs/SECURITY.md`: new section **"Short-lived processing cache"** — RAM only, never disk; 15 min idle / 2 h max / 150 MB / 8 entries (env names); dropped on new file, tab close (`pagehide` + keepalive forget), restart; random 128-bit token, body only, never logged; one worker, not shared. Restate the rule: anything kept beyond this working-memory cache still needs authentication, per-user authorisation, retention and delete. Update the "What happens to an uploaded file" section and the status line.
- `docs/DEPLOYMENT.md`: the four `NEXUS_TABLE_CACHE_*` variables (defaults fine on Render, nothing to set), release checks for M15a, a timings table (local bench before/after, live after deploy).
- `README.md` (version, forget route in the API list), `docs/QA.md` (counts), `NEXUS_BI_ROADMAP.md` (M15a row).

- [ ] **Step 4: Full verification**

Run: backend `pytest --cov=app -q` + `uvx pip-audit@2.10.1 -r requirements.txt`; frontend `npm.cmd test`, `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd run build`, `npm.cmd audit`. Expected: all green. Final self-review of the branch diff against this plan's Global Constraints and Review Focus; fixes committed.

- [ ] **Step 5: Merge and push**

```bash
git checkout main && git merge --ff-only feat/m15a-speed && git push origin main && git branch -d feat/m15a-speed
```

Expected: CI green (3 jobs). Vercel redeploys the frontend by itself.

- [x] **Step 6: Render deploy (owner) and live checks**

The owner deploys Render by hand (Claude has no Render access). Order matters: until Render runs v0.9.0, the live frontend never receives a token, so it keeps sending files (still works).

After deploy: `curl` health → `0.9.0`. With the survey sample and ADEME (local file, sent with `curl --form-string` for text fields): time `/profile` (file), `/dashboard` (token), 3 × `/explore` with filters (token), `/query` (token), sheet switch (token). Expected: profile ≤ 8 s, dashboard ≤ 8 s, each later call ≤ 3 s; survey numbers equal to the pre-deploy answers. Browser check on `https://nodux-studio.vercel.app`: upload → dashboard → filter → Ask, 0 console errors, footer `API online v0.9.0`. Record the timings in `docs/DEPLOYMENT.md`, commit, push.
