# M20: Calculated columns (design)

Date: 2026-12-25. Decided by Claude under the owner rule (2026-12-14: decide, record the calls, report after). Status: approved by that rule.

## Why

Many files hold the parts of a figure but not the figure. The retail sample has `quantity`, `unit_price` and `unit_cost`, yet the generated Dashboard cannot say anything about revenue or margin, only about the average price. It also cannot compare weekdays or age ranges unless the file already has such a column. Today the visitor has to go back to Excel, add the column and upload again.

Candidates considered for M20:

| Candidate | Verdict |
|---|---|
| **Calculated columns** | Chosen. The most common reason to leave the app, and every page gains from it. |
| Choose the measures | Smaller: the automatic pick of 6 usually covers a file. M20 needs one part of it (a calculated measure always gets a place). |
| Links to joined tables | Follow-up of M17 and M19, few users. |
| Lighthouse and first-load speed | Targets met, or within one point on a slow PC (M19). Measured again in this milestone. |

Success: on the retail sample, the visitor adds `revenue = quantity * unit_price` and `weekday` in under a minute, and lands on a Dashboard that ranks revenue by weekday. Ask answers "average revenue by weekday". The columns are still there after a reload and travel in a shared link.

## Goals

1. Three kinds of calculated column:
   - **Formula:** `([unit_price] - [unit_cost]) / [unit_price] * 100`. Numbers only: `+ - * /`, parentheses, numbers, column names.
   - **Part of a date:** year, quarter, month, weekday, hour.
   - **Ranges:** a number column cut at limits the visitor gives (`18, 30, 45` gives four groups).
2. Python computes them. They work on every generic page and call: profile, Dashboard, explorer, Ask, explorer export, for own files, samples and joined tables.
3. A calculated column is put first on the Dashboard: its measure always gets one of the 6 places and its dimension is a key column of the automatic pick.
4. The columns are remembered per file in the browser and are part of a shared link.
5. Reached from the profile page (section "Add a calculated column") and from the Dashboard (toolbar button **Add column**, Ctrl+K "Add a calculated column…").
6. v0.15.0, copy in en/es/fr, docs, E2E, live checks.

## Non-goals

- Functions, conditions (`if`), text operations, dates in formulas ("days between"), totals or running sums inside a formula.
- Editing a calculated column in place: remove it and add it again.
- Changing the type of a calculated column.
- Using a calculated column as a join key, or in the sales dashboard (both read the original file).
- Storing anything on the server.

## Anti-goals

- `eval`, `pandas.eval` or `numexpr` on text a visitor typed.
- A silent wrong number: a blank or a division by zero gives a blank cell, never 0.
- The browser computing a value or parsing the formula a second time with its own rules.
- A layout, note or filter that points at the values of an older column with the same name.

## Approaches

- **A. Definitions as a request field, computed on the typed table (chosen).** A `calculated` form field, like `overrides`: a JSON list sent with each call. The server computes the columns after typing and caches the result with the typed table. Nothing new to expire, a 410 recovery sends the same form again, and a link or `localStorage` only has to hold the small list.
- **B. A new server table with its own token, like a join (M17).** Later calls stay as they are, but each edit makes another cache entry (the cache holds 8), an expired token needs a recipe to rebuild, and a shared link would still need the list. Rejected.
- **C. Compute in the browser.** No request, but the browser would produce base numbers. Breaks the project's number rule. Rejected.

For the way to write a formula, a click-only builder (`column` `operator` `column`) was considered. It needs no parser, but a margin percentage takes three chained columns. A small hand-written parser reads one line, and buttons insert the column names, so nobody has to type them. Date parts and ranges have no natural formula, so they get plain fields.

## Rules (the builder must keep)

### Definitions

`calculated` = JSON list, at most **10**, in order; a definition may use the ones before it.

| `type` | Fields |
|---|---|
| `formula` | `name`, `formula` (at most 300 characters) |
| `date_part` | `name`, `column`, `part`: `year`, `quarter`, `month`, `weekday`, `hour`; `locale`: `en`, `es`, `fr` |
| `ranges` | `name`, `column`, `edges`: 1 to 9 decimal strings, strictly increasing |

- `name`: 1 to 60 characters after trimming, without `[`, `]` or `:`, not `-`, and different from every other column (ignoring case).
- Source columns of a formula and of ranges must be numbers (`number` or `integer`), of a date part `date` or `datetime`; `hour` needs `datetime`.

### Formula grammar

- Column: `[any name]` (`]]` stands for `]`), or a bare word of letters, digits and `_` that does not start with a digit. Names must match exactly.
- Number: `12`, `1.5`, `1,5` (no function takes several values, so the comma can only be a decimal separator).
- Operators `+ - * /`, also `−`, `×`, `÷`; usual priority, left to right; unary minus; parentheses up to 20 deep. At least one column.

### Values

- Operands are the decimals of the file (`Decimal(repr(value))`, as in the pack). `+ - *` are exact and `/` uses 28 digits. The result is rounded half-up to 6 decimals. Up to 15 significant digits survive the way back to a stored number.
- A blank operand, a division by zero, or a result of 1e15 or more gives a blank.
- Type of a formula column: `integer` when every value is whole, else `number`; `empty` or `constant` as for any column.
- Date parts and ranges are `category` columns. Year `2025`; quarter `Q1` (en), `T1` (es, fr); month and weekday are full names in the language of the page when the column was made (they are data from then on); hour `00` to `23`.
- Range labels: `< 18`, `18 – < 30`, `≥ 45`, with the limits as given.

### Errors

`422 invalid_calculated` with details `column` (name of the calculated column), `reason`, and `value` (the unknown column, or the 1-based position). Reasons: `shape`, `too_many`, `bad_name`, `name_taken`, `unknown_column`, `not_a_number`, `not_a_date`, `no_time`, `syntax`, `too_long`, `no_column`, `bad_edges`. Each has a sentence in en/es/fr.

### On the Dashboard

- Measures of the cube: calculated measures first, then the present order, 6 in all. Key columns: calculated dimensions first in the ranking. Without calculated columns every pack is identical to v0.14.0.
- "Derived columns" (M15b) is found again on the whole table, so an age range against age is not shown as a finding.
- A stored layout would hide the new blocks. After a column is added or removed, the next load uses the new automatic layout and keeps the edits that still fit (block settings, notes, filters, added blocks), as a change of key columns does since M18.
- Key columns the visitor chose (M18) stay chosen; a new calculated dimension then waits in the Dimensions dialog.

### Fingerprint and memory

- `ProfileResponse` gets `fingerprint`, equal to `pack.facts.fingerprint`. The fingerprint stays that of the file and sheet: adding a column keeps the notes, filters and layout.
- `localStorage` key `nodux-columns:<fingerprint>` holds the list. After the profile of a file or sheet, the web app looks it up and asks for the profile again with it. If the server refuses it (the file's types changed), the plain profile stays and a sentence says that the saved columns could not be added.
- Removing a column also removes what the stored Dashboard keeps for it (filters, notes, drill path, key column). A new column with the same name has other values, and codes would point at the wrong ones.
- After a join the columns are asked for on the joined table; "Undo join" brings back those of the main table.
- The section shows only when the profile has a `fingerprint`. The web app deploys before the API, and an older API ignores the field without a word.

### Shared links

- The payload gets `c`, the list, left out when empty: links made in M19 stay the same and stay valid. Its shape is checked; a bad list makes the link unreadable.
- The recipient's own list is not touched until "Keep". "Open my own dashboard", or any other way out of the shared view, goes back to the recipient's own list.

### Interface

- Section "Add a calculated column" on the profile page, between the column table and the join section: three choices, the fields of the chosen one, a name (proposed for dates and ranges), **Add column**, **Cancel**, and the list of present columns with **Remove**.
- Formula field with one button per number column that inserts `[name]` at the cursor. The limits of ranges are proposed from the profile's quartiles.
- When a formula divides, a line says: "Averages of this column are averages of its rows, not a ratio of totals." The mean of row margins is not the overall margin, and the Dashboard shows means.
- In the column table a calculated column shows its definition where other columns have the type menu.
- Opened from the Dashboard, a successful **Add column** goes straight back to the Dashboard.
- An error shows next to the fields and what was typed stays.

## Privacy and security

- The formula is untrusted text: own parser, closed grammar, limits on length, depth and count, no evaluation of code. New row in the threat model of `docs/SECURITY.md`.
- The dialog text of a shared link already names column names; formulas are added to it.
- Names go through `escape_cell` in the CSV export like every other column name.

## Sessions

- **S1:** backend (parser, values, pack priority, API field, fingerprint, v0.15.0).
- **S2:** web (client, memory, link, section, Dashboard entry points, copy).
- **S3:** E2E, docs, merge. STOP for the owner's Render deploy, then live checks.

## Left to the builder

Layout of the section, wording in es and fr, test names not given in the plan.

## Calls made while building

Added 2026-12-27. The rules for values and the Dashboard are in `docs/METRICS.md`, "Calculated columns".

- `+ - *` are exact up to 100 digits, not without limit, and a formula has at most 50 operations: 150 products on 50,000 rows took 3.5 s.
- A calculated dimension that maps one to one to a column of the file is the one kept.
- A constant calculated column is stored as text, like any constant column, so a later formula cannot use it.
- Every calculated column gets a Dashboard block, even when a stronger finding loses its place. The headline stays.
- A formula is never compared with its own columns, so an informative pair such as revenue and quantity is not proposed either.
- Removing a column also removes its pinned answers, without undo. A note on a whole block stays and is listed as loose.
- A joined table asks for the main table's columns plus those saved for that join before, at most 10.
- Columns of a shared link cannot be removed one by one: keep the view first. "Keep" replaces the visitor's own columns, and the button says so.
- A refused saved list is tried again after a type change, which may be what makes it fit.
- Known and left as is: month and quarter of one date give an obvious association on the explorer pages; "Insert" adds no space after an operator.
