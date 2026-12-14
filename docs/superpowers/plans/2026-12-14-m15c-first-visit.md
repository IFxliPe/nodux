# M15c First Visit Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Owner rule (2026-12-14): native execution (executing-plans), no approval stops; only stop where the owner must act (Render deploy).

**Goal:** Faster first load for any file (vectorised loading/typing), instant samples (pinned on the server), sample-first /upload that opens the Dashboard directly, README with a demo GIF, live checks.

**Architecture:** Backend: per-cell Python loops in `tabular.py` / `typing_rules.py` / `profiling.py` become column operations, proven identical by golden fixtures recorded before the change. A `SampleStore` (`app/services/samples.py`) holds the three public samples parsed + typed for the life of the process; generic endpoints accept a form field `sample` and hand out a normal `table_token` whose cache entry shares the pinned objects. Frontend sends `sample=<id>` instead of bytes and resends it on 410.

**Tech Stack:** FastAPI, pandas 3, numpy, python-calamine; Next.js 16, React, Vitest, Playwright; ffmpeg (GIF).

**Spec:** `docs/superpowers/specs/2026-12-14-m15c-first-visit-design.md`

## Global Constraints

- Every typed value, profile, pack and answer identical to today's for any file (golden fixtures + `packs.json` unchanged).
- Live targets (warm Render): sample click → dashboard ≤ 2 s; own-file `/profile` messy ≤ 6 s, ADEME ≤ 6 s.
- Local target, messy sample: load + type + profile ≤ 0.5 s (`scripts/bench_tables.py`).
- Sample ids: `sales` → `nodux-retail-sample-synthetic.csv`, `survey` → `nodux-survey-sample-synthetic.csv`, `messy` → `nodux-messy-sample-synthetic.xlsx`.
- Sample handling keyed by the public id only, never by file name or content.
- Pinned samples: never evicted, never expire, not counted in `table_cache_max_mb`; a sample that fails to load at startup is logged and loaded on first request instead (startup never crashes).
- RSS with pinned samples + full cache < 350 MB (`scripts/measure_cache_rss.py`).
- No new dependencies. Version v0.11.0 (`app_version`).
- All new UI text in en/es/fr. Read `frontend/AGENTS.md` before frontend code. E2E + axe at 1440 and 390, both themes.
- Commands: backend `backend\.venv\Scripts\python.exe -m pytest` from `backend/`; frontend `npm.cmd`; vitest from PowerShell; `npx.cmd --no-install tsc --noEmit` from `frontend/`.

## Review Focus

1. Sample token expires (15 min idle, or Render restart) while the visitor is on the Dashboard → next call answers 410, the client resends `sample=<id>`, the visitor sees nothing. Tests: Task 4 (backend 410 then sample works), Task 5 (client resend).
2. Sheet switch or type override on a sample (messy "Read me" sheet) → works from the pinned raw bytes, no upload. Test: Task 4.
3. A filtered explore / query on one sample token must not change what another token of the same sample sees (shared pinned frames must never be mutated). Test: Task 4.
4. Visitor uploads their own edited copy named `nodux-messy-sample-synthetic.xlsx` → parsed from its bytes, never served the pinned sample. Tests: Task 4 (backend), Task 5 (client sends `sample` only after `trySample`).
5. Number spellings at the edge of the rules (`-$1,234.50`, `1.234,5`, `12 %`, NBSP thousands, `1e5`, `.5`, `-0`, `00123`, 20-digit strings) type exactly as before. Test: Task 1 edge corpus, enforced in Tasks 2-3.

---

## Session S1 — vectorise (branch `feat/m15c-first-visit`)

### Task 1: Golden fixtures and reference copy (before any rewrite)

**Files:**
- Create: `backend/scripts/make_typing_golden.py`
- Create: `backend/tests/fixtures/typing_edge_cases.csv`
- Create: `backend/tests/fixtures/typing_golden.json` (generated)
- Create: `backend/tests/reference_typing.py` (verbatim copy of today's `_is_missing`, `_missing_mask`, `_vote_separator`, `_parse_number`, `_numbers`, `_xlsx_cell`, `_trim`, `_clean_cell` with their regex constants; test-only, header comment "frozen 2026-12-14 reference, do not edit")
- Create: `backend/tests/test_typing_golden.py`

**Interfaces:**
- Produces: `golden_record(raw: bytes, filename: str, sheet: str | None) -> dict` in `make_typing_golden.py` with keys `loaded` (`sheet`, `file_type`, `columns`, `cells` as list of rows of `str | None`, `notices` as dicts), `typed` (per column: `asdict(ColumnTyping)` + `values` = list of `repr()` of each converted value), `profile` (`build_profile(...).model_dump(mode="json")` minus `table_token`, `table_expires_in`). Used by later tasks only through the test.

- [ ] **Step 1:** Write `typing_edge_cases.csv` (UTF-8, `;` delimiter so commas stay in cells), ≥ 40 rows, columns: `amount_dot` (`1,234.50`, `-$1,234.50`, `€12`, `12%`, `.5`, `-0`, `1e5`, `00123`, `12345678901234567890`, `1 234,5` with NBSP, `n/a`, `-`, empty), `amount_comma` (`1.234,5`, `12,5`, `3,0 %`), `mixed` (numbers + words below the parse rate), `dates_dmy`, `dates_ambiguous` (`01/02/2024`), `datetimes`, `bools_es` (`Sí`/`No`/`NA`), `id_code` (`ID-001`…), `long_text` (one cell > MAX_CELL_CHARS), `nulls` (each NULL_MARKER spelling). Commit nothing yet.
- [ ] **Step 2:** Write `make_typing_golden.py`: corpus = the three samples in `frontend/public/samples/`, `nodux-survey-sample-synthetic.xlsx`, the edge CSV, and the messy workbook rebuilt with `generate_messy_sample.build_messy_workbook` into a temp file plus its sheet `"Read me"`; for each, `golden_record` with default sheet and once with overrides `{first numeric column: "text", first category column: "number"}` (forced path). Writes `tests/fixtures/typing_golden.json` sorted keys, indent 1.
- [ ] **Step 3:** Run `backend\.venv\Scripts\python.exe scripts\make_typing_golden.py`; expected: file written, one entry per corpus item (≥ 12 records).
- [ ] **Step 4:** Write `test_typing_golden.py`:
  - `test_golden_records_match` (parametrised over records): `golden_record(...) == stored`.
  - `test_numbers_match_reference_on_random_strings`: `random.Random(1514)`, 5 000 strings from alphabet `"0123456789.,-+ %$€£e\u00a0()"` length 0-14, both separators: `typing_rules._numbers(pd.Series(xs, dtype=object), sep)` equals `reference_typing._numbers(...)` (`assert_series_equal`, same marker flag); same for `_vote_separator` and `_missing_mask`.
  - `test_cells_match_reference`: values `[None, "", " x ", 1.0, 2.5, 1e16, -0.0, True, 3, date, datetime at midnight, datetime with time, time, "a"*(MAX+5)]` → `_trim` / `_clean_cell` equal reference.
- [ ] **Step 5:** Run `backend\.venv\Scripts\python.exe -m pytest tests/test_typing_golden.py -q`; expected PASS (nothing changed yet).
- [ ] **Step 6:** Commit `test: golden fixtures and frozen reference for typing/loading`.

### Task 2: Vectorise typing

**Files:**
- Modify: `backend/app/services/typing_rules.py`

**Interfaces:**
- Consumes: Task 1 tests.
- Produces: same public functions and signatures (`infer_column`, `type_table`, `_numbers(present, separator) -> tuple[pd.Series, bool]`, `_vote_separator(present) -> str`, `_missing_mask(values) -> pd.Series`).

- [ ] **Step 1:** Re-profile `type_table` on the messy sample (cProfile, top 15 by cumulative) and note the order to attack.
- [ ] **Step 2:** Rewrite `_numbers` over distinct values with pandas `str` methods: strip currency (`str.replace(_CURRENCY)`), `%` marker via `str.endswith`, thousands check via `str.fullmatch(_GROUPED[...])` on the part before the separator, `str.fullmatch(_PLAIN)` gate, then `pd.to_numeric(errors="coerce")` and non-finite → NaN; marker = any currency symbol or `%`. Keep mapping back by distinct value.
- [ ] **Step 3:** Rewrite `_vote_separator` with vectorised `str.contains` / `str.rfind` on `value_counts()` index, weights summed by mask; `_missing_mask` with folded lower/strip of distinct values via `str` methods.
- [ ] **Step 4:** Run `pytest tests/test_typing_golden.py tests/ -q`; expected all pass (≥ 605 + new). Any golden diff = fix the new code, never the fixture.
- [ ] **Step 5:** Run `scripts\bench_tables.py --repeat 3`; record `type` time in the ledger (target ≤ 0.25 s local).
- [ ] **Step 6:** Commit `perf(typing): vectorise number parsing, separator vote and missing mask`.

### Task 3: Vectorise loading and profiling

**Files:**
- Modify: `backend/app/services/tabular.py` (`_xlsx_cell` / `_trim` path, `_build_frame` / `_clean_cell`)
- Modify: `backend/app/services/profiling.py` (`_top_values`, only if still in the profiler's top 10)

**Interfaces:**
- Produces: same `load_table(raw, filename, limits, sheet=None) -> LoadedTable`, `build_profile(...)`.

- [ ] **Step 1:** In `_load_xlsx`, convert rows per column instead of per cell where possible: build the frame from calamine rows first, then convert floats/ints/bools/dates per column with `Series.map` on distinct values (same rules as `_xlsx_cell`: integral float < 1e15 → `str(int)`, else `repr`; midnight datetime → date ISO). Trailing-empty trimming and blank-row skipping must give the same rows as `_trim` (keep the generator order: header detection still sees the first `HEADER_SCAN_ROWS` non-blank rows).
- [ ] **Step 2:** In `_build_frame`, clean cells column-wise (`str.strip`, empty → None, truncate to `MAX_CELL_CHARS` counting truncated cells) instead of per cell.
- [ ] **Step 3:** Run `pytest -q` (all) + `make_pack_fixtures.py` check: `git diff --exit-code frontend/src/lib/pack/__fixtures__/packs.json` after regenerating; expected no diff.
- [ ] **Step 4:** Run bench; target load + type + profile ≤ 0.5 s on the messy sample. If missed, profile again and attack the next hot spot (Step 1-2 pattern); record numbers in the ledger.
- [ ] **Step 5:** Commit `perf(loading): column-wise xlsx cell conversion and cleaning`. Push branch.

## Session S2 — samples and first visit

### Task 4: Pinned samples on the server

**Files:**
- Create: `backend/app/samples/` (copies of the three sample files) + `backend/scripts/sync_samples.py` (copies from `frontend/public/samples/`, prints sizes)
- Create: `backend/app/services/samples.py`
- Modify: `backend/app/services/table_cache.py`, `backend/app/api/datasets.py`, `backend/app/main.py` (lifespan warm-up), `backend/app/core/config.py` (`app_version = "0.11.0"`)
- Modify: `docs/SECURITY.md` (one paragraph: public synthetic samples held in RAM for the process lifetime)
- Test: `backend/tests/test_samples.py`

**Interfaces:**
- Produces:
  - `SAMPLE_FILES: dict[str, str]` (ids → file names above).
  - `@dataclass(frozen=True) class PinnedSample: id: str; raw: bytes; filename: str; table: LoadedTable; typed: TypedTable`
  - `class SampleStore: __init__(self, limits: TableLimits, folder: Path = SAMPLES_DIR)`; `get(self, sample_id: str) -> PinnedSample` (lazy, lock-protected, raises `AppError(422, "unknown_sample", "Unknown sample. Use one of: sales, survey, messy.")`); `warm(self) -> None` (loads all, logs and skips failures); `pack(self, sample_id: str, build: Callable[[], DashboardPack]) -> DashboardPack` (memo of the default pack: no sheet, no overrides, no filters; stored without token fields).
  - `TableCache.store_shared(self, sample: PinnedSample) -> str | None`: new token; entry `raw`, `filename`, `tables` keyed like `store`, `typed` pre-filled with key `(sheet or "", ())`, `sample=sample.id`, `size = SHARED_ENTRY_BYTES` (4096). Tables/typed added later for other sheets/overrides count normally.
  - `CachedLoad.sample: str | None = None` (set when the entry came from a sample).
  - `_Upload.sample: str | None`; form field `"sample"` in `FORM_FIELDS`. More than one of `file` / `table_token` / `sample` → 422 `file_and_token` with message "Send only one of: the file, table_token or sample." Generic endpoints (`/profile`, `/explore`, `/dashboard`, `/query`, `/explore/export`) accept it; sales endpoints ignore it.
  - `app.state.samples: SampleStore` built in `create_app`; FastAPI lifespan calls `warm()` in a thread (`run_in_threadpool`) so uvicorn starts serving at once.
- Consumes: `load_table`, `type_table`, `build_pack` as today.

- [ ] **Step 1:** Run `scripts\sync_samples.py`; write `test_sample_files_match_frontend`: bytes of each `backend/app/samples/<f>` == `frontend/public/samples/<f>` (skip when the frontend folder is absent, e.g. Render).
- [ ] **Step 2:** Write failing tests in `test_samples.py` (client fixture as in existing API tests):
  - `test_profile_sample_equals_upload[sales|survey|messy]`: `/profile` with `sample=<id>` JSON == `/profile` with the file uploaded, ignoring `table_token` / `table_expires_in`; token present.
  - `test_unknown_sample_422`: `sample=nope` → 422 `unknown_sample`.
  - `test_sample_and_file_422`, `test_sample_and_token_422` → 422 `file_and_token`.
  - `test_sample_on_every_generic_endpoint`: `/explore`, `/dashboard`, `/query` (`text="count by country"` on survey), `/explore/export` with `sample` == with file (body or CSV bytes).
  - `test_sample_token_then_expired_then_sample_again`: fake clock past idle TTL → token call 410 `table_expired`; `sample=messy` again → 200, same profile.
  - `test_sample_sheet_switch_and_override`: messy token + `sheet="Read me"` → 200 same as upload with that sheet; survey token + override → same as upload with override.
  - `test_pinned_not_mutated`: token A explore with filters, then token B (same sample) explore without filters == fresh upload explore without filters.
  - `test_own_file_named_like_sample_is_parsed`: upload bytes of a modified CSV named `nodux-survey-sample-synthetic.csv` → profile reflects the modified bytes (row count differs from the sample).
  - `test_shared_entry_does_not_count_frame_bytes`: after `store_shared`, cache bytes == `SHARED_ENTRY_BYTES`; with `table_cache_max_mb=0` a sample call still answers 200 (token null).
  - `test_dashboard_sample_memo`: two `/dashboard sample=survey` calls → `SampleStore.pack` builds once (spy), bodies equal except token.
  - `test_warm_skips_broken_sample`: store with a folder holding a corrupt `messy` file → `warm()` logs, does not raise; `get("messy")` raises the normal parse `AppError`.
- [ ] **Step 3:** Run `pytest tests/test_samples.py -q`; expected FAIL (no `sample` field).
- [ ] **Step 4:** Implement `samples.py`, `store_shared`, `CachedLoad.sample`, `_read_upload` sample branch, `load_table_cached(..., sample: PinnedSample | None = None)` (sample → `store_shared` + `CachedLoad(..., sample=id)`; with `store=False` (export) → `CachedLoad` with token None using the pinned table), `typed_cached` unchanged (pre-filled key hits), `_dashboard` uses `SampleStore.pack` when `load.sample` and no sheet/overrides/filters. Lifespan warm-up in `main.py`. Version 0.11.0.
- [ ] **Step 5:** Run `pytest -q`; expected all pass, coverage ≥ 90 % (`--cov`). Run `scripts\measure_cache_rss.py` after `warm()`; expected < 350 MB; record in ledger.
- [ ] **Step 6:** Update `docs/SECURITY.md`; commit `feat(api): pinned public samples, sample form field, v0.11.0`.

### Task 5: Frontend — sample cards, sample id, straight to Dashboard

**Files:**
- Modify: `frontend/src/lib/explore/samples.ts` (`SampleId = "sales" | "survey" | "messy"`)
- Modify: `frontend/src/lib/api/tableTokens.ts` (`rememberSample(file: File, id: SampleId): void`, `sampleFor(file: File): SampleId | undefined`; WeakMap like tokens)
- Modify: `frontend/src/lib/api/client.ts` (`tableForm(file, options, token?, sample?)`: token > sample > file; `sendWithTable` sends `sample` when no token and `sampleFor(file)`; on 410 resend with `sample` when known, else file)
- Modify: `frontend/src/components/upload/UploadWorkspace.tsx`, `frontend/src/components/explorer/Explorer.tsx` (prop `notices?: Notice[]`, one-line summary with button to the columns view)
- Modify: `frontend/src/lib/i18n/app/{en,es,fr}.ts` (`upload.samplesTitle`, `upload.sampleLines.{sales,survey,messy}`, `upload.ownFile`, `explorer.cleaned` = "{count} fix(es) made while reading this file." + `explorer.seeColumns`)
- Test: `frontend/src/lib/api/client.test.ts`, `frontend/e2e/upload.spec.ts` (+ adjust specs that expect the columns view after a sample: grep `Try ` in `frontend/e2e`)

**Interfaces:**
- Consumes: backend `sample` field (Task 4).
- Produces: `trySample(id: SampleId)` in `UploadWorkspace`; samples set `view = "explore"` after a successful profile; own files keep `view = "profile"`.

- [ ] **Step 1:** Write failing vitest cases: `tableForm` with sample and no token appends `sample` and no `file`; with token appends only `table_token`; `sendWithTable` after 410 with a remembered sample resends a form with `sample` (not `file`); a file never passed to `rememberSample` never sends `sample`.
- [ ] **Step 2:** Run `npm.cmd test -- --run src/lib/api/client.test.ts` (PowerShell); expected FAIL.
- [ ] **Step 3:** Implement `tableTokens` + `client.ts` changes; re-run; expected PASS.
- [ ] **Step 4:** /upload layout: three cards (`<ul>` of `<li>` cards: title, line, "Try" button, "Download" link) under `id="sample"` placed before the drop zone; drop zone heading `upload.ownFile` ("Or use your own file"). Card lines from the spec, checked against each sample's real columns and counts (`profile.rows`, column names) and corrected if they do not match. 390 px: cards stack.
- [ ] **Step 5:** `trySample(id)`: `loadSample(url)` → `rememberSample(file, id)` → `runProfile(...)`; on success `setView("explore")`. Explorer shows `explorer.cleaned` + `seeColumns` button when `profile.notices.length > 0` (messy sample), calling the existing back-to-columns handler.
- [ ] **Step 6:** E2E: update `upload.spec.ts` + other specs that start from a sample (they now land on the Dashboard; add one click on "back to columns" where they need the columns view). New cases: cards visible above the drop zone at 1440 and 390; "Try Customer survey" → Dashboard heading within 5 s and request body has `sample=survey` and no `file` part (route intercept); messy sample shows the cleaned line and its button opens the columns view with notices; axe both themes.
- [ ] **Step 7:** Run `npm.cmd run lint`, `npm.cmd run typecheck`, `npm.cmd test -- --run`, `npm.cmd run build` (with `NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:8100`), `npm.cmd run test:e2e -- --workers=2` (close any MCP browser first); expected all green.
- [ ] **Step 8:** Commit `feat(upload): sample cards first, samples sent by id and opened on the Dashboard`.

### Task 6: Docs, merge, deploy

**Files:** `docs/METRICS.md` (sample note under "Generic explorer"), `docs/QA.md`, `docs/DEPLOYMENT.md` ("M15c release checks" list), `README.md` (feature table row M15c), `ROADMAP.md`, `ARCHITECTURE.md` (samples store), `.superpowers/sdd/2026-12-14-m15c-first-visit/progress.md` (ledger + rulings)

- [ ] **Step 1:** Update docs; full self-review of the branch diff (`git diff main...`), fix findings.
- [ ] **Step 2:** All checks: pytest + cov, `uvx pip-audit@2.10.1 -r requirements.txt`, vitest, lint, typecheck, build, E2E, `npm.cmd audit --omit=dev`.
- [ ] **Step 3:** ff-merge to `main`, push, delete branch, wait for CI green (`gh run watch`).
- [ ] **Step 4:** STOP for owner: "Deploy Render (nexus-bi-api) at the latest main commit; health must say v0.11.0." Continue at S3 once health shows v0.11.0.

## Session S3 — README demo and live checks

### Task 7: Demo GIF and README

**Files:**
- Create: `frontend/scripts/record-demo.mjs`
- Create: `docs/media/demo.gif`
- Modify: `README.md`

- [ ] **Step 1:** `record-demo.mjs` (Playwright, `recordVideo` 1280x720, dark theme, en): open `/upload` on local prod build (API :8100) → click "Try Customer survey" → pause on Dashboard → click the top bar of the first rank block (cross-filter) → open Ask, type "average satisfaction by country", wait for the answer → stop. Total ≤ 20 s. Writes `.webm` to the scratchpad folder passed as argv.
- [ ] **Step 2:** Convert: `ffmpeg -i in.webm -vf "fps=12,scale=960:-1:flags=lanczos,palettegen" pal.png` then `ffmpeg -i in.webm -i pal.png -lavfi "fps=12,scale=960:-1:flags=lanczos[x];[x][1:v]paletteuse" docs/media/demo.gif`; expected ≤ 4 MB (else fps 10 / width 800).
- [ ] **Step 3:** README top rewrite: title + one-line tagline; paragraph for the current product (any CSV/XLSX, automatic dashboard, Ask in en/es/fr, Python computes every number); "## Try it in 30 seconds" (live link `https://nodux-studio.vercel.app/upload`; 1 open /upload, 2 click "Try Customer survey", 3 click a bar, ask a question); GIF with alt text; note "The API runs on a free server: after a quiet hour the first request can take up to a minute." Feature table stays below.
- [ ] **Step 4:** Check the README renders (`gh` preview not needed: open the file in VS Code preview or render with Playwright) and the GIF path is relative. Commit `docs: README demo GIF and 30-second tour`; push.

### Task 8: Live checks

**Files:** `docs/DEPLOYMENT.md` ("M15c timings"), `CLAUDE.md` status (private)

- [ ] **Step 1:** Against `https://nexus-bi-api.onrender.com` (warm it first with `/health`), 5 runs each, median: `/profile` + `/dashboard` with `sample=survey`, `sample=messy`; own-file `/profile` for the messy sample bytes and for ADEME (`C:\Users\Felipe\Projets\Projet Industrial\Tache 1\sorties\Base_ADEME_nettoyee.xlsx`, never committed). Targets: sample ≤ 2 s per call, own-file ≤ 6 s.
- [ ] **Step 2:** Cross-check with plain Python (csv/openpyxl, no app code): rows and columns of each, and the mean of one numeric column for survey and messy, equal to the live profile/dashboard numbers.
- [ ] **Step 3:** Lifecycle: sample token → `/table/forget` → token call 410 → `sample` again 200.
- [ ] **Step 4:** Browser (Playwright script, live Vercel): en + es, sample cards, survey → Dashboard, messy → cleaned line, footer API v0.11.0, 0 console errors.
- [ ] **Step 5:** If a target is missed, record it honestly in DEPLOYMENT.md with the measured numbers and open an item in ROADMAP. Commit `docs: M15c live checks and timings (v0.11.0)`; push; update CLAUDE.md status (M15c DONE or what is left).
