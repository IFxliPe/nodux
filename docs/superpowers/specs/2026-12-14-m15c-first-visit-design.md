# M15c "first visit" — design

Date: 2026-12-14. Status: approved by the owner 2026-12-14. Parent: `2026-12-10-m15-cv-ready-design.md` (Part 4), extended with the first-load speed left open by M15b.

## Intent

Visitors are recruiters and students arriving from the owner's CV. In under a minute, without reading docs, they must see Nodux Studio working on real-looking data, and their own file must load fast. M15b left one miss: live `/profile` for the messy sample takes 9.2 s (target ≤ 8 s); ADEME 7.8 s.

## Goals

1. **Samples are instant and first.** On /upload the three samples are the first thing seen, each with one line on what it shows. A sample click shows a dashboard in ≤ 2 s live (warm Render).
2. **Own files load faster.** Live `/profile`, for a file uploaded by the visitor: messy sample ≤ 6 s, ADEME ≤ 6 s (today 9.2 s / 7.8 s).
3. **README sells it.** Top section "Try it in 30 seconds": live link, three steps, an animated GIF (upload → dashboard → Ask), an honest note on the free-tier first load.
4. **Live release checks** recorded in `docs/DEPLOYMENT.md` "M15c timings", numbers cross-checked with plain Python.

## Non-goals

- Changing what any endpoint answers for a given file (same JSON, byte for byte, except the new fields below).
- Precomputed answers shipped as static JSON in the frontend (numbers must come from the running Python).
- Sales flow endpoints (`/validate`, `/analyze`, `/export`): unchanged, file-only.
- New dependencies or paid services.

## Anti-goals

- Any typed value, profile, pack or answer differs from today's for any file (vectorised code must be exactly equivalent).
- A sample click fails because the server restarted or the cache was full.
- A visitor's own file is treated as a sample (sample handling keyed by a public id, never by content).

## Approaches considered

| | What | Trade-off |
|---|---|---|
| A | Vectorise the hot per-cell Python loops | Helps every file; risk of subtle differences, covered by equivalence tests. Alone, sample clicks stay ~5-6 s live. |
| B | Samples preloaded on the server | Sample click < 2 s; visitors' own files unchanged. |
| **C (picked)** | A + B | Both the first click and the visitor's own file get faster. More work (backend + frontend). |

Owner picked **C** on 2026-12-14.

## Measurements (local, messy sample, 2026-12-14)

load_table 0.42 s, type_table 0.49 s, profile_columns 0.16 s (cProfile total 1.07 s). Hot spots: `typing_rules._parse_number` (42k calls) inside `_numbers`, `_missing_mask` / `_is_missing`, `_vote_separator`; `tabular._xlsx_cell` and `_clean_cell` (~160k calls each), `_trim`, `_blank_notices`; `profiling._top_values`. Render free is ~5-8x slower than this PC, plus ~1 s to upload 824 KB.

## Design

### Part 1 — vectorised loading and typing (backend)

- Replace the per-cell loops listed above with pandas/numpy column operations (string methods, regex `str.fullmatch`/`str.extract`, `to_numeric`, masks). Which functions and how is the builder's call, guided by a fresh profile.
- **Equivalence is the contract.** Before rewriting a function, copy the current scalar version into `backend/tests/reference_typing.py` (test-only). New tests feed both versions the same inputs and require identical output: the three samples, ADEME-like synthetic data, and generated edge cases (decimal comma vs dot, thousands separators, `%`, currency signs, null markers in en/es/fr, `-0`, leading zeros, very long digits, dates in each accepted format, mixed types, whitespace and NBSP). Existing tests and `packs.json` must stay unchanged.
- Target, local, messy sample: load + type + profile ≤ 0.5 s (today ~1.1 s). Bench: `scripts/bench_tables.py`.

### Part 2 — preloaded samples (backend)

- Sample files are copied into `backend/app/samples/` (Render deploys `backend/` only). A test asserts they are byte-identical to `frontend/public/samples/` so the download links and the server never disagree. The generator scripts write both places.
- At startup (FastAPI lifespan) the app loads and types each sample once (default sheet, no overrides) and keeps it in a pinned store outside the LRU: never evicted, never expires, not counted in `table_cache_max_mb`. Startup failure on a sample is logged and that sample falls back to normal parsing (startup must not crash).
- API: `/profile` accepts form field `sample` (`sales` | `survey` | `messy`) as a third alternative to `file` / `table_token`. More than one of the three = 422 `file_and_token` (renamed message covers samples); unknown id = 422 `unknown_sample`. The answer is the same JSON an upload of that file returns, with a fresh `table_token` whose cache entry points to the pinned parsed table (no copy of the frame; cache bytes count only the entry overhead). Later calls (`/explore`, `/dashboard`, `/query`, sheet switch, overrides, export) work unchanged with that token. The pinned store also keeps each sample's raw bytes, so a sheet switch (messy sample: "Read me" sheet) or a type override re-reads / re-types from them without an upload.
- Memoise the sample's default `/dashboard` pack (no filters, no overrides) in the pinned store on first request (or at startup if it adds < 3 s locally; builder measures).
- Response field `filename` stays the sample file name, so exports keep their names.
- `docs/SECURITY.md`: one paragraph: samples are public synthetic files held in RAM for the life of the process.

### Part 3 — first visit (frontend)

- /upload order: page title, one-line intro, then **three sample cards** (title, one line on what each shows, "Try" button, "Download" link), then the drop zone "Or use your own file" with the limits line. en/es/fr. Card lines (en, translator adapts):
  - Retail sales: "Orders with dates, categories and prices: revenue, margins and trends."
  - Customer survey: "600 answers: who is satisfied, by country and age."
  - Messy Excel: "A real-life workbook: title rows, a totals row, formulas. Watch it get cleaned."
  - The builder checks each line against the sample's real columns and counts and corrects it if it does not match.
- "Try" fetches the static file as today (needed for the sales flow and the 410 resend) but sends `sample=<id>` instead of the bytes to `/profile`. On 410 later, the client resends `sample=<id>` (not the file).
- **A sample opens the explorer Dashboard directly** (skips the columns view; the existing "back to columns" stays). The messy sample's cleaning notices must still be visible: the dashboard shows a one-line notice summary with a link to the columns view. Own files keep today's flow (columns view first).
- Landing "Try a sample" link (`/upload#sample`) keeps working (anchor moves to the cards).

### Part 4 — README and live checks

- README top: "Try it in 30 seconds" (live link; 1 open /upload, 2 click "Try Customer survey", 3 click a bar, ask a question), the GIF, the note "the API is on a free server: after a quiet hour the first request can take up to a minute". The opening paragraph is rewritten for the current product (any CSV/XLSX, dashboard, Ask in en/es/fr), the feature table stays below.
- GIF: recorded with a Playwright script (`frontend/scripts/record-demo.mjs`, not part of E2E) against a local prod build + local API at 1280x720, converted with ffmpeg (palette pass) to `docs/media/demo.gif`, ≤ 4 MB, ≤ 20 s. The script is kept so the GIF can be re-recorded.
- Live checks after the owner deploys Render (v0.11.0): sample `/profile` and `/dashboard` timings; own-file `/profile` for messy and ADEME (5 runs, median); Python cross-check of row/column counts and one mean per file; sample token lifecycle (410 → resend `sample`); browser check es + en, 0 console errors. Recorded in `docs/DEPLOYMENT.md` "M15c timings".

## Constraints

- Python computes every number; the pinned sample store holds parsed input and a pack Python built, never browser-made numbers.
- Render free: 512 MB RAM. Measure RSS with the pinned samples + full cache (`scripts/measure_cache_rss.py`); must stay < 350 MB.
- Rate limit unchanged; sample calls count.
- Next.js 16: read `frontend/AGENTS.md` first. All new UI text in en/es/fr. E2E + axe for the new /upload layout in both themes, 1440 and 390.

## Split

One plan, three sessions on branch `feat/m15c-first-visit`:
- **S1** Part 1 (vectorise, equivalence tests).
- **S2** Part 2 + Part 3 (pinned samples, API field, /upload cards, sample → dashboard), merge, owner deploys Render v0.11.0.
- **S3** Part 4 (GIF, README, live checks, docs).

## Left to the builder

- Which loops to vectorise and how; order guided by the profiler.
- Whether the sample pack is built at startup or on first request.
- Exact card layout at 390 px.
- GIF frame rate and crop.

## Calls made by Claude (owner may override)

1. Samples open the Dashboard directly; own files keep the columns view first.
2. Sample cards go above the drop zone.
3. Own-file targets set to ≤ 6 s live (stricter than M15's 8 s), since the miss was the reason for this work.
4. The frontend still downloads the sample file (from Vercel's CDN, fast) so the sales flow and the 410 resend keep working; only the upload to the API is skipped.
5. Version v0.11.0.
6. (Plan, 2026-12-14) `sample` is accepted by all five generic endpoints, not only `/profile`, so the 410 resend works on any call without the file; samples load lazily under a lock and a lifespan warm-up loads all three in a thread (tests that do not start the lifespan pay nothing).

Owner approved this design on 2026-12-14.
