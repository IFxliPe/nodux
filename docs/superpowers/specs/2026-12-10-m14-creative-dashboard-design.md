# M14: Creative dashboard (design)

Date: 2026-12-10. Status: approved by the owner in conversation (approach C, feature list). This document is what the plan is written from.

## Intent

A person uploads any table (CSV or XLSX: survey, sales, anything) and Nodux hands them a finished analysis. They should not have to know which chart to ask for: Nodux picks the findings, computes them and says them in words. The person then plays with it (filters, drills down, asks, takes notes) and makes their own decisions. They can also show it in a meeting, a job interview or to friends straight from their screen.

The owner wants it to feel professional, dynamic, beautiful and interactive, and to hold up to hours of use. Functional first, but the look is part of the brief, not polish for later.

Reference prototype (throwaway, built in the brainstorm): `.superpowers/brainstorm/272-1796894431/content/dashboard-c4.html` (local, gitignored). It shows the layout, the living headline, diverging bars, cross-filtering, pinned Ask answers and presentation mode with the survey sample.

## Goals

1. **Automatic dashboard** for every file. It opens with:
   - a living headline (one sentence) and a three-sentence summary,
   - a KPI strip,
   - a grid of finding blocks. Each block has a conclusion title ("Germany is the most satisfied country"), a "why it matters" line, a chart, and its source line (rows, active filters).
2. **Speaks.** Every title and sentence is a template filled with numbers from the pack, in en/es/fr. Sentences rewrite themselves when filters change.
3. **Interactive.**
   - Hover links across charts: a value highlighted in one block is highlighted everywhere, including the words in the summary.
   - Click to cross-filter.
   - Brush a time range on a trend.
   - Drill down with breadcrumbs.
   - "Why?" on KPIs and findings.
   - Rich tooltips: value, rank, share of total, gap to the average, rows.
4. **Editable.** Reorder blocks: drag on desktop, move up/down from the menu on touch. Change width, switch chart/table, hide, restore the automatic layout, pin Ask answers as blocks. Undo/redo (Ctrl+Z / Ctrl+Y). Ctrl+K command palette.
5. **Notes** attached to a bar or point, shown in the chart and in presentation mode.
6. **Present and export.** Presentation mode shows one finding per slide, with keyboard, notes and progress. Zoom a block to full screen. Export a block as PNG, and the dashboard as PDF.
7. **What-if simulator.** Set a group's average (or size), see the overall figure change. It is always labelled as a simulation.
8. **Saved in the browser**, per file. On re-upload of the same file, the layout, notes and filters come back.

## Non-goals

- Comparing two groups side by side (owner deferred it).
- Shareable links, accounts, server-side storage (M15).
- LLM-written text. Free-text questions stay on the M11c rule parser.
- Real-time collaboration and comments.

## Anti-goals (failure even if it works)

- Looks like the generic SaaS card kit: identical cards, gradient washes, all-caps eyebrows. It must carry the Nodux identity.
- Any sentence states a number the pack did not produce, or claims a cause from an association.
- Interactions that wait on the network (brush, drill, slider must feel instant).
- Breaking what exists: sales dashboard, explorer pages, Ask, exports, i18n, E2E.
- Storing the user's data anywhere but their own browser. Even there, only layout, notes and filters are stored, never rows.

## Constraints

- **Number rule (adjusted by the owner on 2026-12-10).** Python computes every base number. The browser may only combine Python's parts (add sums and counts, divide). CI tests must prove that browser and Python give the same answer for the same filter. The rule is recorded in CLAUDE.md.
- Stack stays: FastAPI + pandas backend (stateless, file re-sent per request), Next.js 16 + React 19 frontend with hand-made SVG/HTML charts. Read `frontend/AGENTS.md` before writing Next.js code.
- Free plans: Render free (cold starts, 30 requests/min per IP), Vercel. Nothing paid.
- Existing limits apply: `explore_max_columns` 200, `explore_max_cells` 1M, `explore_max_xlsx_cells` 300k.
- en/es/fr with locale-aware numbers (M12 `format.ts`, `useAppText`). English output of existing features must not change.
- Lighthouse mobile on the landing stays at 95 or above. The dashboard code is lazy-loaded on the app page only.
- Accessibility: keyboard for every action, including the brush (arrows + Shift). Visible focus, reduced motion, table view for every chart, axe clean (serious/critical) in both themes.

## Approaches considered

| | How interactions are computed | Trade-off |
|---|---|---|
| A | Python on the server for every click, brush or slider move | Rule intact and simple, but 0.6–3 s per interaction plus cold starts. Brush and slider cannot feel live, and phones re-upload the file each time. |
| B | Python in the browser (Pyodide + pandas) | Instant and still Python, but a 15–25 MB first download. It kills mobile performance and Lighthouse. |
| **C (chosen)** | Python computes a **dashboard pack** once per upload. The browser only combines its exact parts. | Instant interactions. Medians and percentiles cannot be combined, so they show unfiltered or come from the server. High-cardinality columns are folded into "Other". Needs the rule adjustment above, which the owner approved. |

The owner picked C on 2026-12-10.

## Design

### 1. The dashboard pack (backend, Python)

New endpoint `POST /api/v1/datasets/dashboard`. It takes the same form as `/explore` (file, sheet, overrides) plus `locale`, and returns a `DashboardPack`. It is stateless, like every other endpoint.

The pack contains:

- **Dataset facts:** rows, columns, a content fingerprint (SHA-256 of the uploaded bytes plus the sheet name) used as the browser storage key, time span, and the chosen time grain (day/month/year from the span, same rule as explore).
- **Cube.** The cube is a sparse list of cells over the key dimensions:
  - Up to 4 key dimensions. Candidates are dimension-role columns with 2–30 distinct values, plus the time column at the chosen grain.
  - Each dimension keeps its top 12 values plus an `__other__` bucket.
  - A cell holds the row count and, for each of up to 6 key measures, the non-null count and the exact sum.
  - Sums are fixed-scale integer strings (value × 10^scale, scale = max decimals seen, capped at 6). The browser combines them with `BigInt`, so there is no float drift.
  - Hard cap of 20,000 cells. Over the cap, the lowest-priority dimension is dropped, and the pack records which dimensions were dropped.
  - Integer measures with 11 or fewer distinct values (rating scales) are also offered as a dimension, so their distribution can be filtered.
- **Block candidates, ranked by Python.** Each candidate has a type, its columns, and a score.
  - `rank_bars`: measure × dimension, scored by effect size (eta²).
  - `trend`: measure over time, scored by the relative change between the first and last period plus the spread.
  - `distribution`: a rating-scale or binned measure.
  - `share`: a boolean or a 2–6 value category.
  - `association`: from the existing relationships (Spearman / Cramér's V).
  - The automatic layout takes the top 6, with no dimension used twice in a row and at most one `association`. The headline comes from the strongest candidate.
- **Association points:** up to 1,000 sampled (x, y) pairs per association block, plus Python's coefficient for all rows. Under filters, this block re-fetches `/explore` relationships with the filters. It is the only network-bound block, and it shows a loading state.
- **Unfiltered extras** that cannot be combined: median, min/max, and outlier count per key measure, shown with the note "all rows".

Python unit tests check that every cube aggregate equals a direct pandas computation, and that the caps and the "Other" folding work. They cover CSV and XLSX and the two samples. Docs: `docs/METRICS.md` gets a "Dashboard pack" section; the backend version goes to 0.8.0.

### 2. Combining in the browser (frontend, `lib/pack/`)

Pure functions, no React:

- `decimal.ts`: BigInt fixed-scale add, and divide with half-up rounding to the display scale.
- `cube.ts`: `slice(filters)`, `groupBy(dim, measure)`, `total(measure)`, `share(dim)`, `series(timeDim, measure, range)`.
- `findings.ts`: rebuilds each block's sentence parameters (top group, bottom group, gap to the average, best/worst period, change).
- `drivers.ts`: the "Why?". For a gap between the current slice and the total (or between two periods), each group of each other dimension contributes `n_i / N × (mean_i − mean)`. It returns the top 2 contributors.
- `simulate.ts`: overall mean if group g's mean became v, or if its size changed by k %.

**Parity tests.** A Python script (`backend/scripts/make_pack_fixtures.py`) writes a JSON fixture: a pack for each sample plus about 40 filter cases, each with Python's answers. Vitest checks that the browser functions return exactly the same strings. CI fails on any mismatch, and this is how the number rule is enforced.

### 3. Screen and layout

After the profile step, the **Dashboard** becomes the first explorer page and replaces "Overview". Columns, Relationships, Trends and Ask stay as "dig deeper" pages. The sales template button stays.

```
[logo] file.csv  600 rows, 11 columns            [theme] [Ctrl+K] [Present]
Living headline in Big Shoulders, one sentence
Three-sentence summary; underlined words highlight and filter on hover/click
Filters: Country: Colombia ✕   Months: Jul–Sep ✕   breadcrumb: All › Colombia › web
[KPI][KPI][KPI][KPI][KPI]   count-up on change, sparkline, gap to total, "Why?"
[ block: conclusion title, why line, chart, source  ][ block ... ]
[ wide trend block with brush ............................................ ]
                 [ Ask dock: question field + suggestions ]
```

- Visual language from the prototype:
  - Big Shoulders for headlines and figures, Inter Tight for text.
  - Violet `#8b7bff`/`#5b3fd6` marks, mint highlight (`--accent`), amber below the average.
  - Bars diverge from the average line, so small gaps are visible; the axis states "below / average / above".
  - Dark and light themes from the existing tokens.
  - The one bold element is the living headline. Everything else stays quiet.
- Motion: bar widths, KPI count-up, the line drawing in, FLIP on reorder, View Transitions API for zoom (without it, no animation). Everything is off under reduced motion.
- Charts follow the `dataviz` skill: thin marks, recessive grid, a legend for 2+ series, a table view for every chart, text in text colours.

### 4. Interactions

- **Hover link:** the same dimension value is highlighted in all blocks and in the summary words; other bars dim.
- **Cross-filter:** clicking a bar toggles a filter. The block of that dimension keeps showing all values, with the selected one highlighted. All other blocks, KPIs and sentences recompute from the cube.
- **Brush:** drag across the trend, or use Shift+arrows from the keyboard, to set a time-range filter, shown as a chip.
- **Drill down:** from a bar's menu or by double-click, the block re-groups the selected value by the next dimension (the next-ranked key dimension). Breadcrumbs above the grid step back. A drill into `__other__` or into a dimension dropped by the cap calls `/query` and shows a loading state.
- **Why?:** a popover from the `drivers.ts` result, with one sentence per contributor and a mini bar.
- **Tooltips** (all from the pack): value, rank "2 of 6", share of rows, gap to the average, rows.

### 5. Editing, memory, undo

- Dashboard state: block order, widths, chart/table view, hidden blocks, pinned Ask blocks, filters, drill path, notes and simulator settings.
- It lives in one reducer with a history stack (50 steps) for undo/redo.
- It is stored in `localStorage` under `nodux-dashboard:<fingerprint>` with a schema version. A bad or old entry is ignored and the automatic layout is used.
- "Restore automatic layout" is undoable.

### 6. Ctrl+K command palette

Fuzzy search over:
- column values ("Colombia", which filters),
- blocks (jump and flash),
- "Add block: <measure> by <dimension>",
- questions (sent to `/query` and pinned),
- actions (present, export PDF, theme, language, undo, restore layout).

Full keyboard support, focus trap, and the palette opens from the button it belongs to.

### 7. Notes

Click a bar or point, choose "Add note", type up to 280 characters. The note is anchored to the block id plus the data key, shown as a small marker with a popover, listed in presentation mode under the slide, and stored with the dashboard state. Notes whose anchor disappears (for example after a re-profile with overrides) are kept in a "loose notes" list, not dropped.

### 8. Presentation, zoom, export

- **Presentation:** full screen. Slide 1 is the headline and summary, then one slide per visible block, in order, with notes. Keys: ← → space Esc. Click advances. It uses the current filters.
- **Zoom:** a block expands to full screen through a view transition, keeping its interactions. Esc closes it.
- **Export PNG** per block: uses `html-to-image` (pinned exact version, MIT, small). The fonts are embedded and the background is set to the theme colour.
- **Export PDF** of the dashboard: a print stylesheet (one block per page section, no dock or tools) plus `window.print()`. The browser's "Save as PDF" does the rest. No server work.

### 9. Simulator

It is a panel opened from a `rank_bars` block or from Ctrl+K:
- Pick a group, then drag its average (bounded by the measure's min/max) or its size (−50 % to +100 %).
- It shows "Simulation: overall X would be Y (now Z)".
- The block draws a ghost bar for the simulated value.
- It never changes real figures elsewhere, and a visible "Simulation" label stays on while it is active.

### 10. Text

New dictionary sections in `lib/i18n/app` (`dashboard`, `findings`, `drivers`, `simulate`, `palette`, `notes`) in en/es/fr. Each sentence template is keyed by block type and filled with formatted pack numbers. Rules:
- association blocks say "goes together with", never "causes";
- simulations always say "would";
- "Other" is named as such.

## Split into sessions (one milestone part per session, like M11)

- **M14a, engine (backend):** pack builder, candidate ranking, `/dashboard` endpoint, the caps, pytest, the parity fixture script, docs, v0.8.0.
- **M14b, dashboard UI:** `lib/pack/*` with parity tests, Dashboard page as the first explorer page, layout, living headline, KPIs, blocks, hover link, cross-filter, brush, drill-down, Why?, tooltips, editing, storage, undo/redo, i18n, E2E.
- **M14c, power tools:** Ctrl+K, notes, zoom, PNG/PDF export, simulator, presentation mode, final review, merge, push, Render deploy (by hand in the dashboard: the owner, or Claude if given access), live check.

## Calls made by Claude (not asked of the owner)

- Dashboard replaces "Overview"; the other explorer pages stay.
- Cube caps: 4 key dimensions, top 12 values + Other, 6 measures, 20,000 cells, sum scale ≤ 6.
- Association blocks re-fetch under filters, the only network-bound block.
- Touch devices reorder via the block menu, not drag.
- PNG via `html-to-image`; PDF via print stylesheet; no server rendering.
- View Transitions API for zoom, with graceful fallback.
- Storage key = content fingerprint; rows are never stored.
- Undo history of 50 steps.
- KPI strip: row count + up to 4 figures taken from the best-ranked candidates (a measure mean or a boolean share).
- Aggregation: blocks show the mean by default, with a mean/sum toggle (both come from the cube). Count is always available.
- Weak files: with no dimension or no measure, the headline is descriptive ("600 rows across 11 columns, 96 % complete"), and the blocks fall back to distributions and data-quality findings (existing explore insights).
- Pinned Ask answers: if the query is expressible from the cube (count/sum/mean over cube dimensions), it becomes a normal block that follows the filters. Otherwise it stays a fixed answer labelled with the filters it was asked under.
- Performance budget: `/dashboard` takes at most twice the time of `/explore` for the same file. Any interaction answered from the cube renders in under 100 ms for a 20,000-cell pack on a mid-range laptop.

## Left to the builder

Exact scoring weights for candidate ranking, sentence wording per locale, component file split, palette fuzzy-match algorithm, and the exact cube JSON shape (within the caps above). Each must keep the constraints and anti-goals.
