# M17 — Add columns from a second file (lookup join)

Date: 2026-12-15. Status: designed by Claude under the owner rule (2026-12-14: decide, record the calls, report after). Version target: v0.13.0.

## Intent

Real work rarely lives in one file. A survey has `country`; a second sheet says which region and support team each country belongs to. A sales export has `product`; a price list says the supplier. Today Nodux Studio explores one table at a time, so the visitor has to join in Excel first (VLOOKUP), which is exactly the friction the product is meant to remove.

M17 lets the visitor add columns from a second file, matched on a shared key, and then use every existing page (Dashboard, Columns, Relationships, Trends, Ask, export) on the result. For the CV audience (recruiters, students) it shows a real data-engineering skill: key detection, match diagnostics, and a join that can never silently change the numbers.

## Goals

1. After profiling a file, the visitor can pick a second file (CSV/XLSX, any sheet) or the synthetic "countries" lookup sample, and the app suggests the key pair with a match rate.
2. One click adds the lookup's columns to the main table. A banner says how many rows matched, shows the most common unmatched keys, and offers "Undo join".
3. Every existing page works on the joined table without changes to their code paths (the joined table is a cached table with its own token).
4. The main table's numbers never change: same row count, same values; the join only adds columns. Python proves it in tests.
5. en/es/fr, axe clean, E2E, v0.13.0, live checks.

## Non-goals

- Many-to-many joins, inner/outer/right joins, stacking files (append/union), joining 3+ files. One lookup at a time; a second join on a joined table is allowed only after "Undo join" (kept simple: no chains).
- Fuzzy key matching ("Germany" vs "Deutschland"). Matching is exact after a fixed normalisation (below).
- Saving joins between visits (no storage, owner decision 2026-12-10).
- A join in the sales template flow (the sales dashboard reads one CSV; it is hidden for joined tables).
- A deep link for the join (`/upload?sample=survey&join=countries`). Possible later.

## Anti-goals (a failure even if it works)

- A join that multiplies rows (duplicate lookup keys) and inflates sums. Forbidden: the lookup key must be unique after normalisation, else a clear error with examples.
- Rows silently dropped because they did not match. Left join only: every main row stays; unmatched rows get empty lookup cells and are counted on screen.
- Numbers computed in the browser. Match counts, rates and examples come from Python (business-numbers rule).

## Approaches considered

A. **Join in the browser** (both tables already profiled; join client-side, send the joined CSV back). Rejected: re-uploads a possibly large file, and the browser would compute match counts, against the business-numbers rule.

B. **Join endpoint that returns a new cached table (chosen).** Both sides are already in the M15a table cache (tokens or pinned samples). `POST /datasets/join` builds the joined string frame in Python, stores it as a new cache entry, and returns its profile with a new `table_token`. Every other endpoint already accepts a token, so the Dashboard, Ask, export etc. need no join logic. Cost: a "virtual" cache entry kind, plus a rebuild path when that token expires (410).

C. **Every endpoint takes two files and a join spec.** Rejected: touches every endpoint, every memo and the dashboard fingerprint; the join would be recomputed on each call.

## Design

### Matching rules (backend `services/join.py`)

- Left join of the **main** table (left) with the **lookup** table (right) on one key column each.
- Both frames are the parsed string frames (`LoadedTable.frame`: every cell `str` or `None`). Key normalisation: strip whitespace, `casefold()`, and an integer written as a float (`"7.0"`) becomes `"7"`. Leading zeros are kept (`"007"` is an ID, not 7). Empty or `None` keys never match.
- The lookup key must be unique after normalisation. Otherwise 422 `lookup_key_not_unique` with `{column, duplicates, examples[≤5]}`.
- Result columns: all main columns in order, then the lookup columns except its key. A lookup column whose name already exists gets the suffix ` (<lookup file stem>)`, `_2` if still taken; each rename is a notice `join_renamed`.
- Result row count = main row count, always. Unmatched rows get `None` in lookup columns.
- Limits: the result must respect `explore_max_columns` and `explore_max_cells`, else 422 `join_too_large`.
- Join summary (all from Python): `main_rows`, `matched_rows`, `match_share` (4 dp string, like other ratios), `unmatched_rows`, `unmatched_examples` (≤5 most frequent unmatched key values with counts, original text), `unused_lookup_rows`, `added_columns`, `renamed`.

### Key suggestions

`POST /datasets/join/keys` scores every (main column, lookup column) pair where the lookup column is unique and non-empty: score = matched main rows / main rows with a non-empty key. Ties: same normalised column name first, then fewer distinct main values. Returns the top 3 pairs with `matched_rows` and `match_share`; pairs under 0.2 are dropped. With explicit `main_key` + `lookup_key` it scores just that pair (the manual picker) and also reports `lookup_unique` so the UI can explain why a pair cannot be used. Cost bound: distinct-value sets per column, columns with > 50 000 distinct values are skipped as lookup candidates (said in docs).

### API

Both endpoints are multipart (like the others) and take **no files**: each side is `main_token|main_sample` (+ `main_sheet`) and `lookup_token|lookup_sample` (+ `lookup_sheet`). Missing side = 422 `missing_file`; both token and sample on one side = 422 `file_and_token`; an expired token = 410 `table_expired` (the client re-profiles that side and retries). Files go through `/profile` first, which already gives tokens and handles sheets, messy headers and size limits. If the cache is disabled (`table_cache_max_mb=0`), 422 `join_needs_cache`.

- `POST /api/v1/datasets/join/keys` → `{suggestions: [{main_key, lookup_key, matched_rows, main_rows, match_share, lookup_unique}]}`.
- `POST /api/v1/datasets/join` (+ `main_key`, `lookup_key`) → `ProfileResponse` of the joined table (new `table_token`) plus `join: JoinSummary`. `filename` = `<main stem>+<lookup stem>.<main ext>`, `sheets` = `[]`, `sheet` = `null`, `sales_template` = `null`.

### Cache: joined entries (`services/table_cache.py`)

- New `TableCache.store_joined(table, filename, seed)`. The entry has `raw = seed`, `joined = True`, one table reachable for every `sheet` value (a joined token ignores `sheet`). Size = frame bytes. Same TTL/LRU rules as uploads.
- `seed` = `b"nodux-join:" + sha256(main raw) + sha256(lookup raw) + sheets + keys`. It is what `build_pack` hashes for the dashboard fingerprint, so a saved dashboard layout belongs to one exact join and never collides with another.
- Joined entries never re-parse (`load_table` is never called on the seed).
- The main and lookup entries stay alive on their own tokens ("Undo join" = go back to the main token).

### Frontend

- `ProfileView`: below the column cards, a section **"Add columns from another file"** (collapsed button). Steps: choose a file (CSV/XLSX) or "Use the sample countries list" (shown only when the main table is the survey sample) → the file is profiled (`/profile`, sheet picker if several sheets) → suggestions as radio rows "country ↔ country — 559 of 600 rows match (93.2 %)" → manual picker (two selects, live score via `/join/keys`) → **Add columns**.
- After joining, the profile is the joined profile; a banner shows the summary, the top unmatched keys and **Undo join**. Type overrides restart on the joined table (overrides made before the join are dropped; said in the banner copy).
- `lib/api/tableTokens.ts`: a joined token keeps its recipe `{main, lookup, mainSheet, lookupSheet, mainKey, lookupKey}` (each side a `File` or a sample id). On 410 for a joined token, `sendWithTable` re-profiles both sides, re-joins, then resends the original request once. `forgetTable` forgets the joined token and both sides.
- "Open sales dashboard" is hidden for joined tables. Exports name the file `<main stem>+<lookup stem>-explore.csv`.
- New dictionary section `join` in en/es/fr; error codes `lookup_key_not_unique`, `join_too_large`, `join_needs_cache`, notice `join_renamed`.

### Sample

`backend/scripts/generate_country_lookup.py` writes `nodux-countries-lookup-synthetic.csv` (frontend `public/samples` + `backend/app/samples`, pinned as sample id `countries`): columns `country, region, main_language, support_team, market_tier`. Canada is deliberately missing (41 survey rows unmatched), Italy is extra (1 unused lookup row), and `mexico` is lowercase (normalisation). `support_team` and `market_tier` are invented and the file is labelled synthetic. Expected demo: 559 of 600 rows match (93.2 %).

### Tests and checks

- pytest: normalisation table; uniqueness error; left-join row count and order; every main column byte-identical after the join; unmatched examples; renames; limits; suggestions ranking; endpoints (tokens, samples, 410, 422 codes); joined entry TTL/LRU and fingerprint seed differs per key pair; `/dashboard`, `/explore`, `/query`, `/explore/export` on a joined token.
- vitest: recipe rebuild on 410 (mocked fetch), i18n keys present in all locales.
- E2E `join.spec.ts`: survey sample → add countries sample → suggestion `country` → Add columns → banner 559/600 → Dashboard filter by `region` → Ask "mean satisfaction by region" answers → Undo join; es locale + axe in both themes.
- Docs: METRICS "Joining two files", SECURITY (joined entries in the cache), DEPLOYMENT "M17 release checks", QA, README, ROADMAP, ARCHITECTURE.
- Live (after owner deploys Render v0.13.0): health, the demo numbers above, a join of two uploaded files, Lighthouse `/upload` unchanged.

## Calls made by Claude (for the owner to check)

1. Left join with a unique lookup key only (VLOOKUP semantics); no other join types.
2. Exact match after strip + casefold + "7.0"→"7"; leading zeros kept; no fuzzy matching.
3. Join endpoints take tokens/samples only; files are profiled first.
4. Joined table = new cache entry with its own token and a seed for the fingerprint.
5. No chained joins; overrides restart after a join; sales dashboard hidden for joined tables.
6. Countries lookup sample with Canada missing on purpose, to show the unmatched diagnostics.
7. Split: S1 backend, S2 frontend, S3 E2E + docs + release.

## Left to the builder

Exact component split inside the join section, copy wording, suggestion tie-break details beyond the rules above, and the dictionary keys' names.
