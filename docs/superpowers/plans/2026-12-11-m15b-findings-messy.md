# M15b Findings + Messy Files Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Real survey exports load cleanly (title rows, totals rows, empty columns, French id names) and the dashboard stops showing findings that only restate how a column was built; `/explore` with a token answers in well under 3 s on Render for a 4000 x 40 file.

**Architecture:** A new pure module `services/messy.py` cleans raw rows before the frame is built (shared by CSV and XLSX). A new pure module `services/derived.py` finds bracket and 1:1 code/label columns once per typing; the result rides on `TypedTable.derived`, so filters, the dashboard, the explorer and the profile all read the same whole-file answer. The table cache (M15a) also keeps typed tables, so a cached `/explore`, `/dashboard` or `/query` no longer re-types 40 columns.

**Tech Stack:** FastAPI, pandas 3.1.2, numpy, python-calamine, openpyxl (sample writer only); Next.js 16 + TypeScript; pytest, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-10-m15-cv-ready-design.md` (Parts 2 and 3; speed goal 1 "every later Explore ≤ 3 s").

**Branch:** `feat/m15b-findings`. Sessions: S1 = Tasks 1-3 (backend engine), S2 = Tasks 4-6 (findings wiring, UI, sample, release). Ledger: `.superpowers/sdd/2026-12-11-m15b-findings-messy/progress.md`.

## Global Constraints

- Python computes every base number; cached and uncached responses must be identical (anti-goal 1). Every task that touches the cache or typing adds a cached-vs-uncached equality test.
- Rules are strict: a real relationship must never be flagged as derived. Every detection test file includes near-misses that must stay (anti-goal 4).
- Notices are never silent: each dropped row or column produces a coded notice shown in the profile view in en/es/fr.
- Sales endpoints (`/validate`, `/analyze`, `/export`) and their `notices: list[str]` do not change.
- No new dependency. App version becomes `0.10.0` (Task 6).
- The owner's file `Base_ADEME_nettoyee.xlsx` (`C:\Users\Felipe\Projets\Projet Industrial\Tache 1\sorties\`) is used only for manual checks; never committed, never copied into the repo.
- Frontend: read `frontend/AGENTS.md` before Next.js code; every new UI string in en/es/fr; vitest from PowerShell (`npm.cmd test`), never Git Bash.
- Backend commands from `backend/`: `.venv\Scripts\python.exe -m pytest -q`; coverage floor 90 % (CI).

## Measured facts this plan relies on (2026-12-11, local)

- ADEME 'Base lisible' 4000 x 40: `/explore` with token through the API = 0.40-0.83 s, response 37 KB. Of the compute, `type_table` = 0.18-0.31 s (re-run on every call), `duplicate_rows` runs 3 times per call, `relationships` 0.13 s. Render free is ~5-8x slower (live profile 6 s vs 0.7 s local), which gives the live 2.6-4.1 s.
- ADEME today: measures = Identifiant (integer, 4000 distinct), Poids, Âge, Pièces achetées / an, Budget annuel (€), Pièces portées. Key dims = Tranche d'âge, Pièces achetées (tranche), Détail des vigilances (87 % missing, 26 distinct), Catégorie socioprofessionnelle. Layout starts `rank_bars:Âge:Tranche d'âge`, then `rank_bars:Pièces achetées / an:Pièces achetées (tranche)`.
- `_ID_NAME` only knows `id|code|key|no|num|number`, so `Identifiant` is typed integer (a measure).
- `LoadedTable.notices` and `ProfileResponse.notices` are English strings; `ProfileView` prints them untranslated in es/fr.
- Fully empty unnamed columns are kept today (kind `empty`, named `column_N` with a rename notice).

## Calls made in this plan (owner may override)

1. **Bracket rule, made strict:** spec rule plus (a) D has ≤ 30 distinct values (`DIM_MAX`), (b) M has ≥ 2 distinct values in the rows used, (c) groups sorted by (min, max) must satisfy `next.min >= prev.max` **and** `next.max > prev.max` (two single-value groups at the same value overlap). (b) and (c) stop a constant measure from "bracketing" every dimension.
2. **Code ↔ label:** 1:1 checked on rows where both are present, which must be ≥ 95 % of rows where either is present (same strictness as brackets). Chains (A↔B↔C) form one group; one column is kept. Readability order: lower share of digit characters over distinct values, then longer mean length, then earlier column.
3. **Derived = whole file.** Detection runs at typing time (before filters), like kinds; a filter never changes it.
4. **Header detection guard:** rows above the detected header are skipped only if each one is title-like (≤ max(2, 20 % of the table width) filled cells); otherwise row 0 stays the header (today's behaviour). Protects headers with many unnamed columns.
5. **Empty columns:** only columns with an empty header **and** no value are dropped. A named column with no values stays (existing `empty` warning tells the user).
6. **Weak dimensions:** no weights search; a dimension is weak when missing share > 20 % or distinct / present > 0.5. Weak dimensions rank after every non-weak dimension in key selection (like scales), and their rank_bars scores are multiplied by `WEAK_DIMENSION_WEIGHT = 0.5`.
7. **Id names (new, not in spec):** `_ID_NAME` learns French/Spanish id words so `Identifiant` stops eating a measure slot. Same uniqueness rule as today (≥ 98 % distinct, ≥ 20 present, integral).
8. **Notices become objects** `{code, params, message}` on the generic path; English `message` is today's sentence byte for byte. Frontend accepts plain strings too (old backend during the Vercel-before-Render deploy gap).
9. **Typed-table cache** lives in the M15a cache entry, counted in its byte size (shallow `memory_usage`), at most 4 typed tables per entry (LRU).

## Review Focus

1. **Clean files must not change.** A file with its header on row 1, no totals and no empty unnamed column loads to the same frame with no new notice. → Task 2 test `test_clean_samples_unchanged` (retail CSV, survey CSV + XLSX).
2. **Header with many unnamed columns + text data rows** must keep row 1 as the header, not promote the first data row. → Task 2 test `test_partial_header_stays`.
3. **Old backend + new frontend** (Vercel deploys on push, Render by hand): string notices must still render. → Task 2 vitest `noticeText accepts a plain string`.
4. **Constant or two-value measure** must not be flagged as bracketed by every dimension. → Task 3 tests `test_constant_measure_not_bracket`, `test_single_value_groups_overlap`.
5. **Filtered explore and dashboard reuse of the cached typed table** must not mutate it, and derived links must not change under a filter. → Task 1 test `test_cached_typed_not_mutated`, Task 4 test `test_derived_ignores_filters`.

---

### Task 1: Cache typed tables + one duplicate count per call

**Files:**
- Modify: `backend/app/services/table_cache.py` (entry gets `typed`, new `typed_cached`)
- Modify: `backend/app/services/profiling.py:158-207` (`dataset_warnings`, `profile_typed`, `build_profile`)
- Modify: `backend/app/services/explore.py:70-84, 236-261` (`overview`, `explore_dataset`)
- Modify: `backend/app/services/dashboard_pack.py:84-91` (`build_pack`)
- Modify: `backend/app/api/datasets.py:318-365, 446-450` (`_profile`, `_explore`, `_dashboard`, `_answer`, export)
- Modify: `backend/scripts/bench_tables.py` (new stage)
- Modify: `docs/SECURITY.md` ("Short-lived processing cache": typed tables live in the same entry, same limits)
- Test: `backend/tests/test_table_cache.py`, `backend/tests/test_table_cache_api.py`, `backend/tests/test_profiling.py`

**Interfaces:**
- Consumes: M15a `TableCache`, `CachedLoad(table, raw, filename, token, expires_in)`, `type_table(frame, overrides)`.
- Produces:
  - `typed_cached(cache: TableCache, load: CachedLoad, overrides: dict[str, ColumnKind] | None) -> TypedTable` — `load.token is None` → plain `type_table`; else memo keyed by `(load.table.sheet or "", tuple(sorted((overrides or {}).items())))`, max `MAX_TYPED_PER_ENTRY = 4` (LRU), size added = `typed.frame.memory_usage(index=True, deep=False).sum()`, eviction re-run after adding. A `type_table` error stores nothing.
  - `build_profile(loaded, filename, overrides, typed: TypedTable | None = None)`, `explore_dataset(loaded, filename, overrides, clauses, typed: TypedTable | None = None)`, `build_pack(loaded, filename, raw, sheet, overrides, typed: TypedTable | None = None)`: when `typed` is given it must be `type_table(loaded.frame, overrides)`'s equal; the function uses it instead of typing again.
  - `dataset_warnings(typed, profiles, duplicates: int)`, `overview(typed, duplicates: int)`.

- [ ] **Step 1: Write the failing tests**

```python
# test_table_cache.py
def test_typed_cached_reuses_and_counts_bytes(cache, loaded_load):
    _, bytes_before = cache.stats()          # (entries, bytes), M15a
    first = typed_cached(cache, loaded_load, None)
    assert typed_cached(cache, loaded_load, None) is first
    assert cache.stats()[1] > bytes_before
    other = typed_cached(cache, loaded_load, {"age": "category"})
    assert other is not first

def test_typed_cached_without_token_types_fresh(cache, loaded_no_token):
    a, b = typed_cached(cache, loaded_no_token, None), typed_cached(cache, loaded_no_token, None)
    assert a is not b
    pd.testing.assert_frame_equal(a.frame, b.frame)

def test_typed_cached_keeps_four_per_entry(...): # 5 override sets -> first one recomputed (not `is`)

def test_typed_cached_bad_override_stores_nothing(...):  # AppError 422 invalid_overrides, entry size unchanged

# test_table_cache_api.py
def test_cached_typed_not_mutated(api):
    # upload survey, then explore with filters [country eq Germany], dashboard, query, explore again unfiltered
    # unfiltered explore body after the sequence == unfiltered explore body before it (minus nothing)
@pytest.mark.parametrize("endpoint", ["explore", "dashboard", "query"])
def test_typed_cache_same_body_with_overrides(api, endpoint):
    # overrides {"satisfaction": "category"}; token call twice == cache-disabled app call (bodies equal, token fields excluded)

# test_profiling.py
def test_duplicate_rows_counted_once(monkeypatch):  # spy on duplicate_rows: explore_dataset calls it exactly once
```

- [ ] **Step 2: Run them, expect FAIL** — `.venv\Scripts\python.exe -m pytest tests/test_table_cache.py tests/test_table_cache_api.py tests/test_profiling.py -q` → `ImportError: typed_cached` / call count 3.

- [ ] **Step 3: Implement** `typed_cached` (under the cache lock for lookup/store, typing outside the lock like `load_table_cached` parsing), the `typed=` parameters, `duplicates` passed down (`profile_typed` computes it once; `explore_dataset` passes `profile.duplicate_rows` to `overview`). API routes call `typed_cached(_cache(request), load, overrides)` inside the `build` lambda; `/explore/export` uses it too when it has a token. Bench: add line `explore* {s} s  (types cached)` timing `explore_dataset(..., typed=type_table(...))` with typing outside the timer.

- [ ] **Step 4: Run the whole backend suite** — `.venv\Scripts\python.exe -m pytest -q` → all pass (496 + new).

- [ ] **Step 5: Bench** — `.venv\Scripts\python.exe scripts/bench_tables.py --file "<ADEME path>"` → `explore*` median ≤ 0.25 s. Record both lines in the ledger.

- [ ] **Step 6: Commit** — `perf(api): cache typed tables per token and count duplicates once per explore`.

---

### Task 2: Messy rows — header detection, totals rows, empty columns, coded notices

**Files:**
- Create: `backend/app/services/messy.py`
- Modify: `backend/app/schemas/explore.py` (`Notice`, `ProfileResponse.notices: list[Notice]`)
- Modify: `backend/app/services/tabular.py` (`LoadedTable.notices: list[Notice]`, `unique_headers`, `_build_frame`, `_load_csv`, `_load_xlsx`, `_blank_notices`)
- Modify: `frontend/src/lib/api/exploreTypes.ts` (`Notice`, `ProfileResponse.notices: (Notice | string)[]`)
- Create: `frontend/src/lib/i18n/app/notices.ts` (`noticeText`) + section `notices` in `en.ts`, `es.ts`, `fr.ts`
- Modify: `frontend/src/components/upload/ProfileView.tsx:99-103`
- Test: `backend/tests/test_messy.py` (new), `backend/tests/test_tabular.py`, `backend/tests/test_tabular_xlsx.py`, `frontend/src/lib/i18n/app/notices.test.ts`

**Interfaces:**
- Produces (backend):
  - `class Notice(BaseModel): code: str; params: dict[str, int | str]; message: str`
  - `find_header(rows: Sequence[Sequence[str | None]]) -> int`
  - `drop_total_rows(rows: list[list[str | None]]) -> tuple[list[list[str | None]], int]`
  - `drop_empty_columns(header: list[str | None], rows: list[list[str | None]]) -> tuple[list[str | None], list[list[str | None]], int]`
  - `looks_numeric(text: str) -> bool` — after removing spaces/NBSP/NNBSP: `^[-+]?(\d+([.,]\d{3})*([.,]\d+)?|[.,]\d+)%?$`
- Produces (frontend): `noticeText(t: AppMessages, locale: Locale, notice: Notice | string): string` — string → as is; `en` → `notice.message`; es/fr → `fill(t.notices[code], params)`; unknown code → `notice.message`.

Notice codes, params and English messages (existing ones keep today's text exactly):

| code | params | message |
|---|---|---|
| `column_unnamed` | position, name | today's "Column {position} had no name; it is called '{name}'." |
| `column_renamed` | position, raw, name | today's "Column {position} repeats the name '{raw}'; it is called '{name}'." |
| `cells_truncated` | count, max | today's truncation sentence |
| `uncached_formulas` | count | today's sentence |
| `excel_errors` | count | today's sentence |
| `title_rows_skipped` | count | "{count} row(s) above the header were skipped (titles or notes)." |
| `total_rows_dropped` | count | "{count} total row(s) at the bottom were dropped so they are not counted twice." |
| `empty_columns_dropped` | count | "{count} empty column(s) without a name were dropped." |

Counts inside `message` use `{n:,}` like today; `params` hold plain ints.

Rules (constants in `messy.py`):
- `find_header`: scan the first `HEADER_SCAN_ROWS = 20` rows (callers pass non-blank rows only). Filled = not None and `strip() != ""`. Width of the rows that follow = max(last filled index + 1) over the next 5 rows. Row i qualifies when filled ≥ 2, filled ≥ 0.6 × that width, more than half of its filled cells are not `looks_numeric`, and row i+1 exists with ≥ 2 filled cells. Return the first qualifying i, but only if every row before it has ≤ max(2, 0.2 × width) filled cells; otherwise, or if none qualifies, return 0.
- `drop_total_rows`: walk up from the last row, at most 3 rows; a row is a total row when its first non-numeric filled cell, folded (lowercase, accents stripped, same fold as `typing_rules._fold`), matches `^(grand total|totales|totaux|total|somme|suma|sum)\b` and the row has ≥ 1 `looks_numeric` cell. Stop at the first row that is not a total row.
- `drop_empty_columns`: drop column j when its header cell is empty and no row has a filled cell at j (rows may be shorter than the header).
- Order in both loaders: blank rows removed → `find_header` → `drop_total_rows` → `drop_empty_columns` → `unique_headers` / `_check_shape` / cell cleaning. XLSX: collect the first 20 non-blank rows, detect the header, then apply the cell cap with the detected header width. CSV: the ragged-row check runs against the detected header.

- [ ] **Step 1: Write the failing tests** (`test_messy.py` unless noted)

```python
def test_title_rows_skipped():
    rows = [["Survey 2024"], ["Source: synthetic", None, "2024-01-01"], ["a", "b", "c"], ["1", "x", "2"], ["2", "y", "3"]]
    assert find_header(rows) == 2
def test_header_on_first_row():               assert find_header([["a","b"],["1","2"]]) == 0
def test_all_numeric_rows_keep_row0():        assert find_header([["1","2"],["3","4"],["5","6"]]) == 0
def test_partial_header_stays():
    header = ["name", "city", "team", "role"] + [None] * 6   # 4 named of 10: not title-like (> max(2, 2))
    data = [[f"t{i}{j}" for j in range(10)] for i in range(5)]
    assert find_header([header, *data]) == 0
    # Known limit (ledger): a header with only 1-2 named cells over a wide text table
    # cannot be told apart from a title row and is skipped.
def test_totals_dropped():
    rows = [["a", "1"], ["b", "2"], ["Total général", "3"]]
    assert drop_total_rows(rows) == (rows[:2], 1)
def test_totals_near_misses():
    assert drop_total_rows([["Total", "1"], ["b", "2"]])[1] == 0          # middle row stays
    assert drop_total_rows([["a", "1"], ["Totally", "2"]])[1] == 0        # word boundary
    assert drop_total_rows([["a", "1"], ["Summary", "2"]])[1] == 0
    assert drop_total_rows([["a", "1"], ["Total", "n/a"]])[1] == 0        # no number
def test_many_totals_capped_at_three():  # 4 total rows at the bottom -> 3 dropped
def test_empty_unnamed_column_dropped():
    assert drop_empty_columns([None, "a", "b"], [[None, "1", "2"], ["", "3"]]) == (["a", "b"], [["1", "2"], ["3"]], 1)
def test_named_empty_column_kept():      # header "notes", no values -> count 0

# test_tabular.py / test_tabular_xlsx.py
def test_csv_title_rows_and_total(...):  # CSV "Report;;\n\nx;y;z\n1;a;2\nTotal;;3\n" -> 1 data row, codes ["title_rows_skipped","total_rows_dropped"]
def test_xlsx_messy_sheet(...):          # openpyxl: 2 title rows, empty col A, header, 30 rows, Total row -> 30 rows, 3 codes, params counts 2/1/1
def test_clean_samples_unchanged(...):   # retail CSV, survey CSV, survey XLSX: same columns/rows as before, notices without the three new codes
def test_existing_notice_messages_unchanged(...):  # duplicate header + truncated cell: message text equals today's sentence
```

```ts
// notices.test.ts
it("noticeText accepts a plain string", () => expect(noticeText(en, "es", "Old sentence")).toBe("Old sentence"));
it("en uses the backend message", ...);
it("es/fr fill every code", ...);   // every code in the table has a template in es and fr with the same {slots}
it("unknown code falls back to message", ...);
```

- [ ] **Step 2: Run, expect FAIL** — `pytest tests/test_messy.py tests/test_tabular.py tests/test_tabular_xlsx.py -q`; `npm.cmd test -- notices` (PowerShell, `frontend/`).

- [ ] **Step 3: Implement** `messy.py`, `Notice`, loader order above, existing notice strings turned into `Notice` objects with the codes in the table. Update the existing tests that compared `notices` strings to compare `[n.message for n in ...]` or codes. Frontend: types, `noticeText`, ProfileView renders `noticeText(t, locale, n)`; es/fr copy written by the implementer with the same slots.

- [ ] **Step 4: Run all** — backend `pytest -q`; frontend `npm.cmd test`, `npm.cmd run typecheck`, `npm.cmd run lint` → all pass.

- [ ] **Step 5: Commit** — `feat(tabular): skip title rows, drop totals rows and empty unnamed columns, coded notices`.

---

### Task 3: Derived-column detection + id names

**Files:**
- Create: `backend/app/services/derived.py`
- Modify: `backend/app/services/typing_rules.py` (`_ID_NAME`, `TypedTable.derived`, `type_table`)
- Modify: `backend/app/services/filters.py:123-129` (`apply_filters` keeps `derived`)
- Test: `backend/tests/test_derived.py` (new), `backend/tests/test_typing_rules.py`

**Interfaces:**
- Produces:
  - `@dataclass(frozen=True) class DerivedColumns: brackets: frozenset[tuple[str, str]] = frozenset()  # (measure, dimension)` and `codes: tuple[tuple[str, str], ...] = ()  # (code column dropped, label column kept)`; properties `code_columns: frozenset[str]`, `label_of(column) -> str | None`, `brackets_of(dimension) -> list[str]` (measures, column order).
  - `find_derived(frame: pd.DataFrame, dimensions: list[str], measures: list[str]) -> DerivedColumns` — `frame` is the typed frame; `type_table` passes dimension-role columns with ≥ 2 distinct values and measure-role columns, both in column order.
  - `TypedTable.derived: DerivedColumns = field(default_factory=DerivedColumns)`.
- Constants: `BRACKET_COVERAGE = 0.95`, `BRACKET_MAX_GROUPS = 30`, `CODE_COVERAGE = 0.95`.

Algorithm (bracket, per (M, D) with D ≤ 30 distinct): factorise D once (cache codes per column like `EtaScorer`), keep rows where both present; require kept ≥ 0.95 × rows where D present, ≥ 2 groups, M ≥ 2 distinct in kept rows; per-group min/max via `np.minimum.reduceat`/`np.maximum.reduceat` on rows sorted by code (or `pd.Series.groupby(codes).agg(["min","max"])` if fast enough); sort groups by (min, max); require Call 1 (c). Code ↔ label: for each pair of dimensions, combined codes `a * width + b` → `nunique(pairs) == nunique(a) == nunique(b)` on rows where both present, coverage per Call 2; group pairs with union-find; keep the most readable per Call 2.

- [ ] **Step 1: Write the failing tests** (`test_derived.py` builds small typed frames with `type_table`)

```python
def test_age_bracket_detected():           # age 18..90, bracket "18-29","30-44","45-64","65+" -> ("age","bracket") in brackets
def test_equal_endpoints_allowed():        # groups [0,10] and [10,20] where 10 sits in the first group only -> bracket
def test_one_overlapping_row_not_bracket():# a single row age 31 in "18-29" -> not flagged
def test_coverage_below_95_not_bracket():  # 6 % of bracket rows have no age -> not flagged
def test_constant_measure_not_bracket():   # M constant 5 -> no pair flagged with any D
def test_single_value_groups_overlap():    # two groups both only value 3 -> not flagged
def test_real_relationship_stays():        # region vs income, overlapping ranges -> not flagged
def test_code_label_one_to_one():          # country_code "DE","FR" <-> country "Germany","France" -> codes == (("country_code","country"),)
def test_hierarchy_not_merged():           # country -> region many-to-one -> codes == ()
def test_chain_keeps_one():                # code <-> short label <-> long label -> one kept (long label), two code entries
def test_numeric_code_column_is_bracket(): # integer 1/2/3 <-> "Low/Mid/High" -> ("level_code","level") in brackets (measure vs dimension)
def test_derived_speed(): ...              # NOT a unit test: timed in bench (Task 5), budget ≤ 0.05 s on the messy sample

# test_typing_rules.py
@pytest.mark.parametrize("name", ["Identifiant", "identificador", "Numéro", "N°", "ref", "Código cliente"])
def test_id_names(name):                   # 100 unique integers -> kind "id"
@pytest.mark.parametrize("name", ["Nombre de vigilances", "Numéro de semaine"])
def test_id_near_misses(name):             # repeated integers -> stays "integer"
def test_type_table_sets_derived(): ...
def test_apply_filters_keeps_derived(): ...# filter to one bracket group -> derived unchanged
```

- [ ] **Step 2: Run, expect FAIL** — `pytest tests/test_derived.py tests/test_typing_rules.py -q`.

- [ ] **Step 3: Implement** `derived.py`; `_ID_NAME` becomes `r"(^|_)(id|ids|identifier|identifiant|identificador|code|codigo|key|cle|clave|no|n|nro|num|numero|number|ref|reference)($|_)"` (names are folded and `°` becomes `_`); `type_table` calls `find_derived`; `apply_filters` passes `derived` through.

- [ ] **Step 4: Run all backend tests** — `pytest -q`. Expected: `test_pack_fixtures` may fail if the survey sample gains a derived link; do not regenerate here (Task 4 does), but list the failing ids in the ledger. All other tests pass.

- [ ] **Step 5: Commit** — `feat(typing): detect bracket and code/label columns, learn fr/es id names`.

---

### Task 4: Use derived links in findings, profile `derived_from`, weak dimensions, parity

**Files:**
- Modify: `backend/app/services/explore.py` (`dimensions_of` drops `typed.derived.code_columns`; `group_comparisons` skips bracket pairs)
- Modify: `backend/app/services/dashboard_candidates.py` (`is_weak`, `select_keys`, `_rank_bars`)
- Modify: `backend/app/schemas/explore.py` (`DerivedLink`, `ColumnProfile.derived_from`)
- Modify: `backend/app/services/profiling.py` (`profile_columns` fills `derived_from`)
- Modify: `backend/scripts/make_pack_fixtures.py` (new case `derived-synthetic.csv`), regenerate `frontend/src/lib/pack/__fixtures__/packs.json`
- Test: `backend/tests/test_dashboard_candidates.py`, `test_explore.py`, `test_profiling.py`, `test_pack_fixtures.py`

**Interfaces:**
- Consumes: `TypedTable.derived` (Task 3).
- Produces:
  - `class DerivedLink(BaseModel): column: str; relation: Literal["bracket", "code"]`; `ColumnProfile.derived_from: list[DerivedLink] = []` — bracket dimension D lists each bracketed measure; a dropped code column lists its kept label.
  - `is_weak(typed: TypedTable, column: str) -> bool` (Call 6), `WEAK_DIMENSION_WEIGHT = 0.5`, `WEAK_MISSING_SHARE = 0.2`, `WEAK_DISTINCT_RATIO = 0.5`.
- Behaviour: `select_keys` ranks by `(scale, weak, -best, order)` where `best` ignores bracket pairs; `_rank_bars` skips `(measure, dimension) in brackets` and weights weak dimensions; relationships lose 1:1 Cramér's V = 1 pairs because code columns leave `dimensions_of`. Ask and filters still accept code columns by name.

- [ ] **Step 1: Write the failing tests**

```python
def test_bracket_pair_not_a_candidate():   # typed age/age_bracket/city/spend: no candidate id "rank_bars:age:age_bracket:-"; age_bracket still pairs with spend
def test_bracket_pair_not_a_kpi_reason():  # pick_kpis never takes its mean from a bracket candidate (no such candidate exists)
def test_weak_dimension_ranks_last():      # 'notes_cat' 80 % missing with highest eta² -> after every complete dimension in keys.dimensions
def test_weak_rank_bars_weighted():        # score == 0.5 * eta²
def test_code_column_not_a_dimension():    # dimensions_of excludes country_code, keeps country; relationships.top_pairs has no (country_code, country)
def test_group_comparisons_skip_bracket(): ...
def test_profile_derived_from():           # age_bracket.derived_from == [{"column": "age", "relation": "bracket"}]; country_code -> [{"column": "country", "relation": "code"}]
def test_derived_ignores_filters():        # explore with filter age_bracket eq "18-29": profile derived_from unchanged
def test_pack_fixture_has_derived_case():  # packs.json has a case named derived-synthetic.csv; no layout id pairs age with age_bracket
```

- [ ] **Step 2: Run, expect FAIL** — `pytest tests/test_dashboard_candidates.py tests/test_explore.py tests/test_profiling.py -q`.

- [ ] **Step 3: Implement** the behaviour above. Fixture case: seeded CSV, 300 rows, columns `respondent`, `age`, `age_bracket`, `country_code`, `country`, `region` (many-to-one from country), `spend`, `satisfaction` (1-5), `notes_cat` (80 % blank).

- [ ] **Step 4: Regenerate parity** — `.venv\Scripts\python.exe scripts/make_pack_fixtures.py`; then backend `pytest -q` and frontend `npm.cmd test` (pack parity suites read every case) → all pass. Ledger: list what changed in the survey and retail cases and why.

- [ ] **Step 5: ADEME manual check** — `scripts/bench_tables.py --file "<ADEME>" --dump-pack <scratchpad>/ademe-pack.json --repeat 1`; expected: no layout id pairs Âge with Tranche d'âge, Pièces achetées / an with Pièces achetées (tranche), Budget annuel (€) with Budget (tranche) or Garde-robe totale with Garde-robe (tranche); `Détail des vigilances` absent from `cube.dimensions`; `Identifiant` absent from measures. Write the new layout in the ledger; if one expectation fails, stop and report before tuning.

- [ ] **Step 6: Commit** — `feat(dashboard): skip derived pairs, rank weak dimensions last, derived_from in profiles; regenerate parity`.

---

### Task 5: Messy sample, bench file, UI for derived links and the third sample

**Files:**
- Create: `backend/scripts/generate_messy_sample.py` → `frontend/public/samples/nodux-messy-sample-synthetic.xlsx`
- Modify: `backend/scripts/bench_tables.py` (default file = the messy generator; add `derived` stage timing `find_derived`)
- Modify: `frontend/src/lib/explore/samples.ts` (id `messy`), `frontend/src/lib/i18n/app/{en,es,fr}.ts` (sample label, derived texts)
- Modify: `frontend/src/lib/api/exploreTypes.ts` (`DerivedLink`, `ColumnProfile.derived_from?: DerivedLink[]`)
- Modify: `frontend/src/components/explorer/pages/ColumnsPage.tsx` (`ColumnCard` line under the warnings)
- Test: `backend/tests/test_messy_sample.py` (new), `frontend/src/lib/explore/*.test.ts` (derived text helper)

**Interfaces:**
- Produces: `build_messy_workbook(path: Path, seed: int = 21) -> None` (importable by the bench); `derivedText(t: AppMessages, link: DerivedLink): string`. English copy: bracket → "Looks like brackets of {column}; not compared with it." code → "Codes for {column}; the analysis uses {column}." Sample label en "Messy Excel" (button reads "Try Messy Excel"); es/fr by the implementer. Missing `derived_from` (old backend) renders nothing.

Sample content (fixed seed, all synthetic, marked "Synthetic" in the read-me): sheet `Read me` (one column, 5 lines) first; sheet `Survey`: row 1 title, row 2 source note (2 cells), row 3 blank, then header + 4000 rows + one `Total` row with sums of the numeric columns. 40 columns including: `Identifiant` (1..4000), an unnamed fully empty column, `Âge` + `Tranche d'âge`, `Achats / an` + `Achats (tranche)`, `Code pays` + `Pays` (1:1), `Région` (many-to-one), `Détail` (85 % blank, 25 values), 5 Likert 1-5, `Satisfaction (0-10)`, 2 dates, 2 free-text, 3 more categories, numbers to reach 40, and one column whose first 30 cells are formulas without a saved result. Fix `wb.properties.created/modified` to 2026-12-11; zip timestamps may still change bytes on regeneration (content is identical).

- [ ] **Step 1: Write the failing tests**

```python
# test_messy_sample.py — reads the committed file through the API (TestClient)
def test_messy_profile_notices(api):      # codes include title_rows_skipped(2), total_rows_dropped(1), empty_columns_dropped(1), uncached_formulas(30); rows == 4000; sheet == "Survey"
def test_messy_profile_derived(api):      # "Tranche d'âge".derived_from == [Âge bracket]; "Code pays" -> Pays code; Identifiant kind "id"
def test_messy_dashboard(api):            # headline not a bracket pair; "Détail" not in cube dimensions; "Code pays" not in cube dimensions
def test_messy_cached_equals_uncached(api): # /explore and /dashboard via token == cache-disabled app
```

```ts
it("derivedText bracket/code in en, es, fr keeps the column name", ...);
```

- [ ] **Step 2: Run, expect FAIL** — file missing.

- [ ] **Step 3: Implement** the generator, run it (`.venv\Scripts\python.exe scripts/generate_messy_sample.py`), the bench default, the UI line and the third sample button.

- [ ] **Step 4: Verify** — backend `pytest -q`; frontend `npm.cmd test`, `npm.cmd run typecheck`, `npm.cmd run lint`; bench `scripts/bench_tables.py` (no args) → `load ≤ 1.5 s`, `pack ≤ 2 s`, `explore* ≤ 0.25 s`, `derived ≤ 0.05 s`; numbers in the ledger.

- [ ] **Step 5: Commit** — `feat: messy synthetic sample (bench + third demo), derived-column notes in the column cards`.

---

### Task 6: E2E, docs, version, release

**Files:**
- Create: `frontend/e2e/messy.spec.ts`
- Modify: `frontend/e2e/i18n.spec.ts` (es: one translated notice visible after the messy sample)
- Modify: `backend/app/core/config.py` (`app_version = "0.10.0"`)
- Modify: `docs/METRICS.md` ("Loading": messy rows + notice codes; new "Derived columns" under "Generic explorer"; "Key columns"/"Candidates and scores": brackets, codes, weak dims; "Parity fixtures": new case; "Performance": bench numbers), `docs/QA.md`, `docs/DEPLOYMENT.md` (M15b release checks), `README.md` (samples row), `NEXUS_BI_ROADMAP.md` (M15b row)

- [ ] **Step 1: Write E2E** `messy.spec.ts` (desktop + mobile projects): click "Try Messy Excel" → profile lists three notices containing "above the header", "total row", "empty column"; Explore → Columns → card "Tranche d'âge" shows "Looks like brackets of Âge"; Dashboard headline text does not contain both "Âge" and "Tranche d'âge"; axe serious/critical = 0 (existing helper).

- [ ] **Step 2: Run** — rebuild prod for E2E (`NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:8100`), close any Playwright MCP browser, `npm.cmd run test:e2e -- --workers=2` → all pass (previous 102 + new, 2 skips).

- [ ] **Step 3: Docs + version**, then full gates: backend `pytest -q --cov` (≥ 90 %), `uvx pip-audit@2.10.1 -r requirements.txt`; frontend lint, typecheck, `npm.cmd test`, `npm.cmd run build`, `npm.cmd audit`; `scripts/measure_cache_rss.py` (full cache with typed tables) ≤ 300 MB RSS, else lower `table_cache_max_mb` default and say so in SECURITY/DEPLOYMENT.

- [ ] **Step 4: Final self-review** against the spec (Parts 2-3, goal 1 for explore) and the Review Focus list; record rulings and deferred minors in the ledger.

- [ ] **Step 5: Commit, merge, push** — commit `test(e2e): messy sample; docs: derived columns, messy loading; v0.10.0`; ff-merge `feat/m15b-findings` into `main`, push, delete branch, check CI (3 jobs).

- [ ] **Step 6: Live (after the owner deploys Render v0.10.0)** — health `0.10.0`; messy sample live: profile ≤ 8 s, dashboard ≤ 8 s, explore with token ≤ 3 s (3 runs, median); ADEME the same; record in `docs/DEPLOYMENT.md` "M15b timings"; browser check: es profile shows translated notices, 0 console errors.
