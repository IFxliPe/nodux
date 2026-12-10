# M15 "CV ready" — design

Date: 2026-12-10. Status: draft for owner approval.

## Intent

Nodux Studio is a CV / university project. Visitors are recruiters and students who arrive from a link. The owner's bar: a visitor drops in **their own real file** and the app **works** — fast, correct, useful — not just a pretty landing. No accounts, no server storage of user data (owner decision 2026-12-10).

Evidence from the owner's real file (`Base_ADEME_nettoyee.xlsx`, 6 sheets, data = 'Base lisible' 4000 x 40), live on Render v0.8.0 on 2026-12-10:

- `/profile` 27 s, `/dashboard` 36 s (local: 8.7 s / 13.7 s; Render free is ~3x slower). Frontend timeout is 60 s per call.
- Every Explore filter and every Ask question re-uploads and re-parses the whole file (~13 s live each).
- Local breakdown: xlsx load 4.2 s (openpyxl walks the sheet 3 times: values + two passes for the uncached-formula check), pack 5.9 s (candidate scoring 2.5 s, Cramér's V over 105 pairs 1.9 s, cube 0.7 s).
- Headline is "Âge by Tranche d'âge": a bracket column derived from the measure itself. Block 2 repeats the pattern (Pièces achetées by its own bracket). Real survey files are full of these.

## Goals

1. **Speed.** On Render free, for a file like ADEME: profile ≤ 8 s, dashboard ≤ 8 s, every later Explore / Ask / sheet switch / export ≤ 3 s.
2. **Smarter findings on real files.** No block, KPI pair or association that only restates how a column was built (bracket of a measure, code of a label).
3. **Messy files load cleanly.** Title rows above the header, a totals row at the bottom, fully empty columns: handled with a visible notice, never silently.
4. **First visit + README.** A visitor understands in one minute what to try; the README shows the product working.

## Non-goals

- Accounts, sharing links, saved dashboards on the server, disk storage of any kind.
- A cache shared between workers or instances (Render runs 1 worker).
- Changing the sales flow endpoints (`/validate`, `/analyze`, `/export`): CSV only, already fast, stay file-only.
- New paid services.

## Anti-goals (failure even if it "works")

- Any number differs between a cached and an uncached request. Responses must be identical.
- A visitor sees an error because the cache expired or Render restarted.
- Uploaded data stays in memory beyond the limits written in `docs/SECURITY.md`.
- A finding disappears because a heuristic wrongly flagged a real relationship as "derived" (rules must be strict; tests include near-misses that must stay).

## Approaches considered (speed)

| | What | Trade-off |
|---|---|---|
| A | Optimise code only, stay fully stateless | ~6 s profile / ~10 s dashboard live, but every Explore filter still ~5 s. Not fluid for hours of use. |
| **B (picked)** | A + short-lived in-memory table cache keyed by a random token | Later calls ~1-2 s. Needs an amendment to the "no persistence" decision (RAM only, minutes, auto-deleted). |
| C | A + browser converts xlsx to CSV once (SheetJS) | Stateless, but npm SheetJS has known vulnerabilities and Excel dates would be parsed in the browser, breaking "Python computes every base number". |

Owner picked **B** on 2026-12-10.

## Design

### Part 1 — speed (M15a)

**1a. Code optimisations (both cached and uncached paths benefit).**

- xlsx load: skip the uncached-formula pass when the sheet XML has no `<f` element (check inside the zip, no openpyxl). When formulas exist, count uncached ones from the sheet XML in one pass instead of opening the workbook twice more. Counts must equal today's (existing tests + a new fixture with mixed cached/uncached formulas).
- `_cramers_v`: vectorise (category codes + `numpy.bincount` on combined codes) instead of building a crosstab per pair. Same values to the 4th decimal as today (test over the survey sample and a synthetic set).
- Candidate scoring: profile and remove repeated work (e.g. group-bys recomputed per candidate). Builder decides how; output must be identical (existing pack fixtures + parity file `packs.json` unchanged).
- Target, local, ADEME-like synthetic file: load ≤ 1.5 s, pack ≤ 2 s.

**1b. Table cache.**

- New `app/services/table_cache.py`: in-process LRU, thread-safe (lock).
  - Entry = raw bytes, filename, `LoadedTable` per sheet read so far, created/last-used times, estimated bytes (raw + `frame.memory_usage(deep=True)`).
  - Limits from settings: `NEXUS_TABLE_CACHE_MAX_MB` (default 150), idle TTL 15 min (`NEXUS_TABLE_CACHE_IDLE_SECONDS`), absolute TTL 2 h, max 8 entries. `0` MB disables the cache (every call must then carry the file; tests run both ways).
  - Eviction: expired first, then least recently used until under the byte cap. A single file bigger than the cap is not cached (call still succeeds).
  - Clock injectable (like `create_app(clock=...)`) for tests.
- Token: `secrets.token_urlsafe(16)` created when a file is first uploaded to a generic endpoint. Random, not a hash of the content (a content hash would let anyone holding the same file address another visitor's entry). Not tied to IP (mobile networks change IP); 128 random bits are the access control.
- API: `/profile`, `/explore`, `/dashboard`, `/query`, `/explore/export` accept **either** `file` **or** form field `table_token` (neither = existing 422 `missing_file`; both = new 422 `file_and_token`). Responses from an upload add `table_token` and `table_expires_in` (seconds). Unknown or expired token = **410 `table_expired`**.
- Token travels in the multipart body only, never in a URL path or query string, so access logs never contain it.
- `POST /api/v1/datasets/table/forget` (form field `table_token`): drops the entry, always 204 (no oracle).
- Sheet switch with a token re-reads from the cached raw bytes (no upload).

**1c. Frontend.**

- `lib/api`: a dataset handle `{ file, token?, sheet }`. Generic calls send the token when present; on 410 they resend once with the file and store the new token. The visitor never sees the 410.
- New file chosen, sample switched or page hidden (`pagehide`, `fetch` with `keepalive`): call `forget` for the old token, best-effort.
- Waiting state for the first upload: after 4 s show an honest line ("Large Excel files can take up to ~20 s on the free server"), en/es/fr. No fake progress bar.

**1d. Security doc.** `docs/SECURITY.md` gets a section "Short-lived processing cache": RAM only, never disk; 15 min idle / 2 h max; dropped on new file, tab close or restart; random token; not shared between workers. The rule "persistence needs auth + retention + delete" is restated to cover anything kept beyond this working-memory cache.

### Part 2 — smarter findings (M15b)

- **Derived bracket.** A dimension D *brackets* a numeric column M when, over rows where both are present (≥ 95 % of the rows where D is present), D has ≥ 2 groups and the groups' [min, max] ranges of M do not overlap (equal endpoints allowed). Such (M, D) pairs are removed from candidates (rank bars, distribution, share) and from KPI-by-dimension choices. M and D stay usable with other columns.
- **Code ↔ label.** Two dimensions where each value of one maps to exactly one value of the other, both ways (1:1), are one concept. The association between them is skipped and only the one with readable labels (longer average text, fewer digits) is offered as a dimension. Many-to-one (country → region) stays allowed: it is a real hierarchy, used for drill.
- **Penalise weak dimensions** in the scoring: share of missing values > 20 % and near-unique free text. Weights are the builder's call; ADEME's "Détail des vigilances" should no longer reach the default layout.
- `profile` exposes the detection (per column: `derived_from`, list) so the UI can say "Tranche d'âge looks like brackets of Âge" in the column card. en/es/fr.
- Python parity: `packs.json` regenerated; a new fixture case with a bracket column and a 1:1 code/label pair.

### Part 3 — messy files (M15b)

- **Header row detection** (CSV and xlsx): among the first 20 non-empty rows, the header is the first row with ≥ 2 filled cells, ≥ 60 % of the width of the rows that follow, mostly text, and followed by a data row. Rows above it are dropped with notice `title_rows_skipped` (count).
- **Totals rows:** up to the last 3 rows whose first text cell, folded, starts with `total`, `totaux`, `totales`, `grand total`, `sum`, `somme`, `suma` and that hold numbers: dropped, notice `total_rows_dropped`.
- **Fully empty columns:** dropped with notice `empty_columns_dropped` (if not already done today; builder checks).
- All notices shown in the profile view, en/es/fr.
- New synthetic sample `nodux-messy-sample-synthetic.xlsx` (generator script in `backend/scripts/`): read-me sheet first, 2 title rows, ~4000 x 40 survey with age + age bracket, a code/label pair, a totals row, an empty column, some formulas. It is the perf benchmark file and a third "Try a messy Excel" button on /upload. The owner's ADEME file is never committed.

### Part 4 — first visit + README (M15c)

- /upload: the three "Try ..." samples are the first thing visible, each with one line on what it shows.
- README: top section "Try it in 30 seconds" (live link, three steps), an animated GIF of upload → dashboard → Ask if ffmpeg is available, otherwise three screenshots; honest note on the free-tier first load.
- Live release checks: ADEME file and the messy sample against Render, numbers cross-checked with plain Python, timings recorded in `docs/DEPLOYMENT.md`.

## Constraints

- Python computes every base number; the cache stores parsed input, not results the browser could not verify. Same response with or without cache (tests compare both).
- Render free: 512 MB RAM, 1 worker. Measure RSS with a full cache before release; lower the default cap if needed.
- Rate limit (30/min per IP) unchanged; cached calls are cheap but still counted.
- No new dependency without the owner's OK (see open question on `python-calamine`).
- Frontend: Next.js 16, read `frontend/AGENTS.md` first. All new UI text in en/es/fr.

## Split and order

1. **M15a** — Part 1 (optimisations, cache, client token, SECURITY.md). Deploy by hand (v0.9.0) and measure live.
2. **M15b** — Parts 2 and 3 (findings, messy files, messy sample). v0.10.0.
3. **M15c** — Part 4 (first visit, README, live checks).

One session each, one plan each.

## Left to the builder

- Exact refactor of candidate scoring; Cramér's V implementation detail.
- XML scan details for formulas.
- Scoring weights for weak dimensions (validated on ADEME-like synthetic + survey sample).
- Component layout of the waiting line and sample cards.

## Calls made by Claude (owner may override)

- Random token instead of content hash (privacy).
- 150 MB / 15 min idle / 2 h absolute defaults.
- 410 + silent re-upload instead of an error message.
- Messy synthetic sample doubles as benchmark and as a third demo button.
- Many-to-one hierarchies kept; only 1:1 code/label pairs merged.
