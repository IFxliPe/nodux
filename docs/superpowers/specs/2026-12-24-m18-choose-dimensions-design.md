# M18 — Choose the Dashboard's dimensions (design)

Date: 2026-12-24. Decided by Claude under the owner rule (2026-12-14: decide, record the calls, report after). Status: approved by that rule.

## Why

The Dashboard compares the table along at most 4 key columns (time + 3 dimensions), picked by `select_keys` (`backend/app/services/dashboard_candidates.py`). The pick is good on average but the visitor cannot change it:

- After an M17 join, the added columns (e.g. `region`) are coarser than the main key (`country`), score lower and never become dimensions, so the joined columns are invisible on the Dashboard: the visitor joined a file and sees the same Dashboard (M17 deferred minor; M17 E2E had to filter `region` on the Columns page).
- On real files (ADEME, messy workbooks) the visitor often knows which column matters (a region, a segment) better than an eta² score.

Second, smaller gap: API error details (`details: [{field, message}]`) never reach the UI, so `lookup_key_not_unique` cannot name the duplicated keys (M17 deferred minor).

Success: on the joined survey, the visitor picks `region` in a "Dimensions" dialog, the Dashboard rebuilds in about a second with region bars, filters and drill, and the choice survives a reload. Every number still comes from the Python pack.

## Goals

1. `POST /datasets/dashboard` takes an optional `keys` field: the dimensions the visitor chose (ordered, at most the free slots). Python builds the cube, candidates, layout, headline and KPIs for those keys. Without `keys` the pack is byte-identical to v0.13.0 apart from the new `key_options` field.
2. The pack lists `key_options`: every column that may be a key (the `select_keys` options in their ranked order, with kind and whether it is in use) and `keys_source` (`auto` | `user`).
3. Dashboard toolbar button **Dimensions** opens a dialog: checkboxes over `key_options` (max = free slots, the rest disabled with a reason), **Apply**, **Back to automatic**, **Cancel**. Also in Ctrl+K ("Choose dimensions", "Use <column> as a dimension").
4. The choice is stored per file fingerprint with the layout (state v3, `keys: string[] | null`); a reload asks for the stored keys.
5. On a joined table (`joinFor(file)`), a one-line hint on the Dashboard: "Columns from the join can be compared here: Choose dimensions" until the visitor has chosen keys or closed the hint.
6. `ApiError` carries `details`; the join section shows the duplicated keys for `lookup_key_not_unique` ("Repeated: Spain / spain").
7. v0.14.0, copy in en/es/fr, docs, E2E, live checks.

## Non-goals

- Choosing the time column or grain (stays automatic; a time column is never offered as a dimension key).
- Choosing measures (the 6 measures stay automatic).
- More than 4 keys (cube size cap stays as it is).
- Server-side storage of the choice (owner decision 2026-12-10: no server storage).

## Anti-goals

- The browser computing any number for a chosen key (it only receives a new pack).
- A choice silently replaced: if a stored key no longer exists (overrides changed it to a measure, file changed), the Dashboard says "Back to automatic: <column> is no longer available" once, never an error page.
- Losing the automatic pick: "Back to automatic" always gives exactly the v0.13.0 pack.

## Approaches

- **A. Keys as a request field, Python rebuilds the whole pack (chosen).** Same engine path as today with `select_keys` replaced by the visitor's list; exactness and parity fixtures unchanged; one extra request per change (~0.3-1 s with a token).
- **B. Ship a wider cube (all options) and let the browser pick.** Cube cells grow with the product of distinct values (30 options make it explode), the layout and findings would need a browser-side ranker: breaks "Python computes every base number" in spirit. Rejected.
- **C. Keep the cube; serve non-key dimensions through `/query` blocks.** Works for one bar block but not for cross-filter, drill, findings or KPIs under filters. Rejected: half a Dashboard.

## Rules (the builder must keep)

- `keys`: JSON array of column names, 1..room where room = 4 − (1 if the table has a time key). Each must be in `key_options`. Duplicates, unknown columns, a time column, too many → `422 invalid_keys` with details (field `column`, message the name). An empty array or a missing field = automatic.
- Chosen order is kept (it is the cube dimension order after time).
- `key_options` order = `select_keys` ranking (scales after real dimensions, weak last); each item `{column, kind: category|boolean|scale, in_use: bool, weak: bool}`.
- Fingerprint unchanged (table + sheet), so stored layouts and notes stay attached to the file; when keys change, the stored blocks and filters that no longer exist are dropped by the existing pack validation and the new pack layout is used.
- Samples: the memoised default answers are used only without `keys`.
- Joined tables, tokens, samples, files: `keys` works on all of them.

## Frontend

- `dashboardPack(file, {sheet, overrides, keys})`; `DashboardPack.key_options`, `keys_source` (guard tolerates their absence for an older backend).
- State v3 = v2 + `keys: string[] | null` (v1/v2 still load, keys null). Reload: first pack automatic; if stored keys differ from the pack's, fetch once more with them (second request only for visitors who chose).
- Dialog: modal, focus trapped, Escape closes, the checkbox list labelled by kind ("category", "yes/no", "scale"); a weak column shows "(many missing values or near-unique)". Apply is disabled until the set differs. While the new pack loads, the current Dashboard stays with a busy state.
- Undo/redo: a key change is not in the undo history (it rebuilds the pack); "Back to automatic" is the way back. Recorded call.
- Error details: `ApiError.details: {field: string, message: string}[] | null`, read from the error body.

## Sessions

S1 backend (keys field, key_options, validation, fixtures regenerated, v0.14.0). S2 frontend (client, state v3, dialog, palette, join hint, error details, i18n). S3 E2E, docs, merge, STOP for the owner's Render deploy, then live checks.

## Left to the builder

Dialog layout, exact copy, where the hint sits, test names, whether the palette lists one "Use <column>" item per unused option (cap 10).
