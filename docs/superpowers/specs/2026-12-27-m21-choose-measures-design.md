# M21: Choose the Dashboard measures (design)

Date: 2026-12-27. Decided by Claude under the owner rule (2026-12-14: decide, record the calls, report after). Status: approved by that rule.

## Why

The Dashboard measures at most 6 number columns, the ones with the fewest missing values. The others are left out and nothing on the page says so. M20 turned this idea down because "the automatic pick of 6 usually covers a file". Measured on 2026-12-27, that is wrong for wide files:

| File | Number columns | Left out of the Dashboard |
|---|---|---|
| Messy Excel sample (our own demo) | 23 | 17, among them satisfaction, monthly income and loyalty score |
| ADEME workbook (owner's real file) | 11 | 5, among them life satisfaction |
| Survey sample | 4 | 0 |
| Retail sample | 3 | 0 |

A visitor who cares about satisfaction cannot get it on the Dashboard at all, and may think the file was read badly.

Candidates considered for M21:

| Candidate | Verdict |
|---|---|
| **Choose the measures** | Chosen. The gap is on our own sample, and M18 already built the same thing for dimensions. |
| Wait less after a change | Its two cheap parts are included (goals 5 and 6), because a remembered choice would otherwise cost two requests. |
| Links to joined tables | Still few users. Stays a candidate. |

Success: on the Messy Excel sample the visitor reads that 6 of 23 number columns are measured, picks `Satisfaction (0-10)`, and sees a block and a KPI about it. The choice is still there after a reload and travels in a shared link.

## Goals

1. A **Measures** button on the Dashboard toolbar opens a dialog with every number column. The visitor ticks 1 to 6 and applies.
2. When the automatic pick leaves columns out, a line says so: "6 of 23 number columns are measured here." with the action **Choose measures**.
3. Ctrl+K offers "Choose measures…" and "Use {column} as a measure".
4. The choice is remembered per file and is part of a shared link, like the dimensions.
5. Opening a file with remembered dimensions or measures takes one Dashboard request, not two.
6. The Dashboard request no longer competes with the explorer request on the single server worker.
7. v0.16.0, copy in en/es/fr, docs, E2E, live checks.

## Non-goals

- More than 6 measures at once.
- Changing the measure of one block from its menu: Ctrl+K "Add block" already builds blocks from the measures in the cube.
- Choosing sum, median or another aggregate per measure.
- A search box in the dialog. Ctrl+K finds a column by name.
- Links to joined tables.

## Anti-goals

- The browser computing a figure that is not in the pack.
- A choice of measures that silently changes the dimensions, or drops a filter.
- A column the visitor picked that shows in no block.
- A remembered choice that stops the Dashboard from opening.

## Approaches

- **A. `measures` form field, Python rebuilds the pack (chosen).** The same shape as `keys` (M18): validation, options and source in the pack, storage, link and dialog all have a model to follow. Each change costs one request.
- **B. Put every number column in the pack.** No request on a change. Measured on the Messy sample, 23 measures instead of 6: 3.1 s instead of 0.9 s to build locally (Render is several times slower), 50 KB instead of 28 KB compressed. Every visitor would pay for it on every opening. Rejected.
- **C. Ask the server for one measure at a time, per block.** Small answers, but filters, notes, "Why?", drill-down and the simulator all read the cube; each would need a second path. Rejected.

## Rules

### Server

- `POST /datasets/dashboard` takes an optional form field `measures`: a JSON array of 1 to 6 column names. Missing or `[]` means automatic. It combines freely with `keys`.
- Every name must be a number column of the typed table (`measures_of`), calculated ones included. A repeated or unknown name, a seventh name, or a value that is not an array of strings gives `422 invalid_measures`. The details name the column (`field: "column"`) or the shape problem (`field: "measures"`), as `invalid_keys` does.
- The pack gains `measure_options`, a list of `{column, kind: "number" | "integer", in_use, weak}` in the automatic order (calculated first, then fewest missing), and `measures_source: "auto" | "user"`. `weak` means more than 20 % missing (`WEAK_MISSING_SHARE`).
- The chosen order is the measure order of the cube.
- **Choosing measures does not change the dimensions.** The automatic dimensions, `key_options` and the time column are ranked with the automatic measures, whatever the choice is. Filters therefore stay valid.
- **What the visitor added comes first.** An added measure is a chosen one that the automatic pick does not have. Each gets a block in the layout by the M20 rule (`_with_added`, headline kept, newest first when there is no room for all), and its mean comes first in the KPI strip, up to the 4 places after the row count.
- Without `measures`, every pack equals v0.15.0 except for the two new fields. The memoised sample answers serve only requests without `keys` and without `measures`.
- The fingerprint does not depend on the choice.

### Web

- The Measures dialog works like the Dimensions dialog: same focus, Escape, busy and error behaviour, **Back to automatic** when the choice is the visitor's. Both use one shared component.
- The button is there when the pack has at least 2 `measure_options`. An older API sends none, so nothing new shows.
- The "6 of 23" line shows only while the pick is automatic and leaves something out.
- After a change the old Dashboard stays until the new pack arrives. Then the M18 rules apply: edits that fit stay, undo history restarts. Blocks about a measure that is gone disappear; filters, time range and notes stay.
- "Use {column} as a measure" fills a free place, else replaces the last automatic measure (the last measure when none is automatic): it must not remove what the visitor picked. Changed during S2.
- State keeps `version: 3` and gains `measures: string[] | null`. Entries and links made before M21 read as automatic, so the README link stays valid.
- A remembered choice is sent with the first request, because the profile already carries the fingerprint (M20). When the server refuses it, the automatic pack is loaded, the part that can still be used (dimensions or measures) is asked for again, and one note names what is gone.
- Adding a calculated number column while the measures are chosen puts it first in the choice; at 6 the last automatic one leaves (the last one when none is automatic; changed during S3). M20 promised that a new column always has a place. Removing a calculated column takes it out of the choice.
- `/explore` starts when the Dashboard pack has arrived or failed, or as soon as the visitor opens another explorer page.

### Privacy

The choice holds column names only. It is stored where the dimensions already are (the visitor's browser, and the link when they share). Nothing new is stored on the server.

## Measured facts used here

- `/dashboard` alone against beside `/explore`, local: Messy 0.66 / 0.83 s, ADEME 0.61 / 0.82 s, survey 0.13 / 0.23 s, retail 0.10 / 0.18 s. Goal 6 removes that difference.
- Live v0.15.0: **Add column** until the block shows, 1.94 s at the median (target 2 s). Opening a sample with remembered dimensions: 1.5-2.0 s with two pack requests.

Live targets: **Add column** at the median no slower than 1.94 s. A new choice of measures on the survey sample under 2 s. On the Messy sample the time is recorded without a target, since the pack itself takes seconds on Render's free plan.

## Sessions

- S1: backend (options, choice, layout, KPIs, API).
- S2: web (choice in state, storage, link and loading; dialog; request order).
- S3: E2E, docs, merge. STOP: the owner deploys Render v0.16.0. Then live checks.

## Left to the builder

- Exact es/fr wording, within the copy style of the Dimensions dialog.
- Whether `KeyOption` and `MeasureOption` share a base class.
- How `Explorer` learns that the pack has settled (a callback is enough).

## Calls made while building

Added 2026-12-27. The rules for the choice are in `docs/METRICS.md`, "Chosen measures".

- `weak` on a measure means many missing values only. The share of distinct values, used for dimensions, says nothing about a number column.
- With 6 measures taken, Ctrl+K "Use X as a measure" and a new calculated column both push out the last automatic measure, not the visitor's own pick. Only when none is automatic does the last one leave.
- Which measures are automatic is read from the file's profile, because a column can be added before any Dashboard was opened. If this list ever differed from the server's, another measure would leave; no figure would change.
- A remembered choice goes with the first request. If the server refuses it, the automatic pack is loaded with the part that is still valid; a choice refused although every name is offered is dropped whole, without a third request.
- One notice covers a lost dimension and a lost measure: "No longer available: ... The automatic choice is used instead."
- The rule "`/explore` starts after the pack, or when another page opens" stays inside `Explorer` and is proved by E2E tests, not by a separate function.
- Live v0.16.0: a new choice takes 0.87 s at the median on the survey sample, 3.71 s on the Messy sample; **Add column** 1.39 s (1.94 s in M20).
