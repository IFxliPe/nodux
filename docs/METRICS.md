# Metrics engine — formulas and rules

Source: `backend/app/services/metrics.py`. Tests: `backend/tests/test_metrics.py` and `backend/tests/test_analyze_api.py`. If a formula changes, change this file, the code and the tests together.

Endpoint: `POST /api/v1/datasets/analyze` (multipart). Fields:

| Field | Required | Format |
|---|---|---|
| `file` | yes | CSV file, same rules as `/datasets/validate` |
| `mapping` | no | JSON object, field name to column name (as in validation) |
| `date_from`, `date_to` | no | `YYYY-MM-DD`, inclusive |
| `categories` | no | JSON array of category names; empty means all |

Nothing is stored. Every figure comes from this engine; the frontend only formats it.

## Unit of data

One row is one order line. The fields are described in `backend/app/services/dataset_schema.py`.

## Formulas

For each order line *i*:

- line revenue = quantity × unit_price
- line cost = quantity × unit_cost

For any set of lines (the whole file after filters, one month, one category, one region):

- **Revenue** = Σ line revenue
- **Cost** = Σ line cost
- **Gross profit** = Revenue − Cost
- **Gross margin** = Gross profit ÷ Revenue, given as a ratio (`0.3125` = 31.25 %)
- **Orders** = number of distinct `order_id` values
- **Lines** = number of rows used
- **Units** = Σ quantity

Revenue is gross sales: the dataset has no discount, tax or return fields, so none are applied.

## Precision and rounding

- Arithmetic uses Python `Decimal`, never floats, so `0.10 + 0.20` is exactly `0.30`.
- Sums are exact. Input limits (quantity ≤ 1,000,000,000; unit price and unit cost ≤ 1,000,000,000,000) keep them within the 60 significant digits used.
- Rounding happens once, at the end, with **round half up**: money to 2 decimals, margin to 4 decimals.
- Gross profit and gross margin are computed from the unrounded revenue and cost, so gross profit can differ by 0.01 from (rounded revenue − rounded cost).
- For the same reason, the rounded group figures may not add up exactly to the rounded total.
- A rounded zero is always `0.00`, never `-0.00`.
- Money and ratios are sent as JSON strings to keep their exact decimal value.

## Edge cases

| Case | Behaviour |
|---|---|
| Revenue is zero | Gross margin is `null` ("not available"), never infinity or an error. A notice says why. |
| Cost above price | Gross profit and margin are negative. This is valid data. |
| Row with an error (bad number, bad date, missing required value, wrong number of columns, value out of range) | Excluded from every figure and counted in `rows.excluded`, with a notice. The validation report lists the reasons. |
| Empty optional value (`product`, `region`) | The row is used. In the region breakdown it appears under `(not specified)`. |
| No `region` column mapped | `by_region` is an empty list. |
| Required field not mapped | The request is rejected with `422 mapping_incomplete`. |
| Same `order_id` on several rows | Normal: an order has one row per product. All rows count; the order counts once in **Orders**. |
| Exact duplicate rows | Kept and counted, as the validation report already announces. They are not merged, because two identical lines can be real (the same product bought twice in one order). |
| Same `order_id` with different dates | Counted once in the totals and once in each month it appears. A notice reports how many. |
| An order spanning several categories, months or regions | Counted once in each group it touches, so group order counts can add up to more than the total. |
| No row matches the filters | All money is `0.00`, margin is `null`, `period` is `null`, breakdowns are empty, with a notice. |
| `date_from` after `date_to`, or a malformed filter | Rejected with `422 invalid_filter`. |

## Breakdowns and ordering

- `by_month`: key `YYYY-MM`, oldest first.
- `by_category`, `by_region`: highest revenue first; equal revenue sorted by name.
- `categories`: every category in the valid rows, before filters, sorted by name (for filter controls).

Results do not depend on row order: the same file, in any order, gives the same response (tested).

## Insights

`build_insights` (`backend/app/services/insights.py`) reads the finished analysis and returns plain findings in the `insights` field. It only uses figures already in the response, so every number matches the dashboard. A rule whose conditions are not met produces nothing. No AI is involved.

Each insight has `rule`, `severity` (`alert`, `watch`, `info`), `dimension`, `subject`, `values` (evidence), `baseline` (what it was compared with), `threshold` (the minimum that makes the rule fire) and `limitations`. All figures are strings; ratios have 4 decimals, rounded half-up.

| Rule | Fires when | Severity |
|---|---|---|
| `month_change` | at least 2 months, the last two are consecutive calendar months, previous revenue > 0, and `abs(last - previous) / previous >= 0.10` | drop of 25 % or more: alert; other drops: watch; rises: info |
| `concentration` | per category and per region: at least 2 groups, and the top group's share of revenue is `>= 0.50` | watch |
| `lowest_margin` | at least 2 categories with a margin, and the lowest margin is at least 0.05 (5 percentage points) below the overall margin | watch |
| `loss_making` | a category or region has gross profit `< 0`; at most 3 per dimension, worst first | alert |
| `excluded_rows` | `excluded / total >= 0.05` | 0.20 or more: alert; else watch |
| `short_history` | rows are used but there is only 1 month | info |

Limitations:

- `partial_month` (on `month_change`): the data ends before the last day of the last month, or starts after the first day of the previous month (for example because of a date filter). One of the compared months may be incomplete and the change misleading. `values` carries `first_date` and `last_date` so the reader sees the range.
- `few_rows`: the month or group behind the finding has fewer than 30 rows.
- `excluded_rows`: added to every other finding when the `excluded_rows` rule fires.

Order: severity first (alert, watch, info), then rule (`loss_making`, `month_change`, `excluded_rows`, `concentration`, `lowest_margin`, `short_history`), keeping each rule's own order. At most 8 insights. No rows used: only `excluded_rows` can appear.

## Export

`POST /api/v1/datasets/export` takes the same form fields as `analyze` (file, mapping, date_from, date_to, categories), runs the same analysis and returns it as a CSV report (`app/services/report.py`). It does no arithmetic of its own: every figure is the string the analysis computed. Nothing is stored.

- Response: `text/csv; charset=utf-8`, UTF-8 with BOM (so Excel reads accents), CRLF line ends, `Content-Disposition: attachment; filename="<file stem>-summary.csv"` (stem reduced to `A-Z a-z 0-9 _ -`, at most 60 characters, `dataset` when empty), `Cache-Control: no-store`. CORS exposes `Content-Disposition` so the browser can use that name.
- Layout: a block of `label,value` lines (generation time in UTC, source file name, filters, period, row counts, currency and rounding notes); a blank line; a table `section,key,revenue,cost,gross_profit,gross_margin,orders,lines,units` with one `summary` row and the `month`, `category` and `region` rows in the dashboard order; then, when present, an insights table (`rule,severity,dimension,subject,values,baseline,threshold,limitations`, evidence as `key=value; ...`) and a `notice` list. An empty `gross_margin` means not available (zero revenue).
- Formula injection (OWASP "CSV Injection"): every text cell that can come from the upload (source file name, filter categories, category and region keys, insight subjects and evidence) is prefixed with `'` when its first non-space character is `=`, `+`, `-`, `@`, tab, CR, LF or a full-width `＝ ＋ － ＠`. Figures computed by the backend are not escaped, so a negative profit (`-5.00`) stays a number. The source file name keeps any "synthetic" label, so a report from the sample file says it is synthetic data.
- Errors: the same as `analyze` (`{"error": {...}}` JSON with 4xx).
- Language: the sales report is always in English (labels, notes, machine-readable codes), whatever the app language. The sales dashboard on screen is translated (en/es/fr); its export is not, by design for M12.

## Generic explorer

The explorer UI (`/upload`) shows the first 12 measures or dimensions in each heatmap, with a note when more exist. The UI formats numbers only and never computes a figure.

Samples (M15c): the three public synthetic samples are sent by id (`sample=sales|survey|messy`) instead of the file. The server holds them parsed and typed for the life of the process (`backend/app/samples/`, copies of `frontend/public/samples/`, kept equal by a test), so every figure is exactly the one an upload of the same file gives (tested per endpoint). A sample opens on the Dashboard; the messy sample shows "Fixes made while reading this file: N." with a link to the notices in the columns view.

Ask (`POST /api/v1/datasets/query`) runs structured queries on the same typed table with the same filters; its format, parser and rules are in `docs/ASK.md`. When a question names no average or total, the parser picks one from the column name and the answer says which (`read_as`).

A **percentage** in Ask (M24) is `100 × part ÷ whole`, both computed by Python from the unrounded numbers and shown next to it. A row with no value in a column of the part or of a group is in neither number, and the answer says how many were left out: a percentage "of those who answered", as surveys report it. The share block of the Dashboard keeps those rows as a group of their own. So the two agree when no cell is missing (a test compares them on the survey and retail samples) and differ when some are: with 38 of 600 `monthly_spend` cells empty, Ask divides by 562. An empty whole gives "—", never 0 %. A sum with a negative value among its rows has no percentage (`invalid_share`).

`POST /api/v1/datasets/profile` and `POST /api/v1/datasets/explore` accept any `.csv`, `.tsv`, `.txt`, `.xlsx` or `.xlsm` file (code in `app/services/{tabular,typing_rules,date_reader,profiling,explore,explore_insights,filters}.py`). Unlike the sales engine above, figures are floats (pandas), not exact decimals. Nothing is stored.

### Form fields

| Field | Endpoints | Meaning |
|---|---|---|
| `file` | both | `.csv`, `.tsv`, `.txt` (same decoding as the sales path) or `.xlsx`, `.xlsm` |
| `sheet` | both | XLSX sheet name; default the first table-like sheet (see below). Unknown name → 422 `unknown_sheet` |
| `overrides` | both | JSON object `{column: kind}`, at most 200 keys; invalid → 422 `invalid_overrides` |
| `calculated` | both, and `/dashboard`, `/query`, `/explore/export` | JSON list of at most 10 calculated columns (see "Calculated columns"); invalid → 422 `invalid_calculated` |
| `filters` | explore | JSON array of `{column, op, value}`, at most 20; invalid → 422 `invalid_filter` |

### Loading

- Limits: `NODUX_UPLOAD_MAX_BYTES`, `NODUX_UPLOAD_MAX_ROWS` (as the sales path), `NODUX_EXPLORE_MAX_COLUMNS` (200), `NODUX_EXPLORE_MAX_CELLS` (1 000 000 rows × columns, 413 `too_many_cells`). XLSX files have their own budget, `NODUX_EXPLORE_MAX_XLSX_CELLS` (300 000), because openpyxl reads about 100 000 cells per second; the 413 message suggests saving the sheet as CSV. Measured on the dev PC: `/explore` on a 50 000 × 20 CSV takes 2.6 s, on a 50 000 × 6 XLSX 3.9 s.
- Text files (M22): UTF-8, Windows-1252 or UTF-16 with a byte order mark. The first line picks the separator among comma, semicolon, tab and `|`. When that reading fails (`ragged_row`, `single_column`) or leaves over half of the rows short, the others are tried, most frequent first; one is used only when it fills every column in at least 90 % of the rows. If none does, the first answer stands.
- `.xls`, `.xlsb` and `.ods` are refused (`unsupported_file_type`); the web app asks to save them as `.xlsx`. The sales endpoints read `.csv` only, and the sales button does not show when title rows were skipped.
- Header names are stripped; an empty name becomes `column_<position>` and a repeated name gets `_2`, `_3`, ... Each rename is reported in `notices`.
- Cells are stripped text; empty cells are missing. A cell longer than 1000 characters is cut (one notice). CSV rows shorter than the header are padded with missing cells; longer rows → 422 `ragged_row`.
- XLSX: the zip is checked before opening (at most 2000 entries, declared uncompressed size at most 10 × the upload limit, else 413 `xlsx_too_large`). Opened read-only with saved values (`data_only`); `defusedxml` guards the XML. Without `sheet`, the first sheet with cells is read (chart sheets are listed but skipped; asking for one → 422 `not_a_data_sheet`), unless its stored dimension has a single column (a read-me or title page): then the biggest sheet with 2+ columns that fits the .xlsx cell cap is read, by stored dimension. A read sheet with one column → 422 `single_column_sheet`. The header is the first non-empty row; blank rows and trailing empty columns are dropped. Numbers keep their digits (`4.0` → `4`), dates become ISO (`2026-01-05`, or `2026-01-05T08:30:00` with a time), booleans `true`/`false`. Formula cells with no saved result are read as missing and counted in a notice.
- Messy rows (M15b, CSV and XLSX, `backend/app/services/messy.py`), each reported as a coded notice `{code, params, message}` (the profile view translates it; an older backend's plain string still shows):
  - `title_rows_skipped`: among the first 20 non-blank rows, the header is the first row with ≥ 2 filled cells covering ≥ 60 % of the width of the next rows, more than half of them text (not numbers or dates), followed by a row with ≥ 2 filled cells. Rows above it are skipped only when each holds at most max(2, 20 % of the width) filled cells; otherwise row 1 stays the header.
  - `total_rows_dropped`: up to 3 rows at the bottom whose first text cell starts with total, grand total, totales, totaux, somme, suma or sum and that hold a number. The first data row is never dropped.
  - `empty_columns_dropped`: columns with no name and no value. A named empty column stays (kind `empty`).
  - `excel_errors`: cells holding an Excel error (`#DIV/0!`, ...) are read as missing.

### Column kinds and roles

Rules run on present values. Null markers count as missing: empty, `NA`, `N/A`, `null`, `None`, `-`, `—`, `nan`, `#N/A` (any case). Checks in order (what decides beyond this table is in "Real files" below):

| Kind | Rule | Role |
|---|---|---|
| `empty` | no present value | ignored |
| `constant` | one distinct value | ignored |
| `boolean` | every value in yes/y/true/sí/oui/vrai/1 or no/n/false/non/faux/0 (accents and case ignored) | dimension |
| `date` / `datetime` | ≥ 95 % parse with one format: `%Y-%m-%d`, `%Y/%m/%d`, `%d/%m/%Y`, `%m/%d/%Y`, `%d-%m-%Y`, `%d.%m.%Y`, `%Y-%m-%dT%H:%M:%S`, `%Y-%m-%d %H:%M:%S`, `%d/%m/%Y %H:%M`. A tie between day/month and month/day → day/month and an `ambiguous_dates` warning | time |
| `id` | ≥ 20 present, unique ratio ≥ 0.98, and either integers with a name like `*_id`, `code`, `key`, `no`, `num`, `number`, or non-numbers with mean length ≤ 40 | identifier |
| `integer` / `number` | ≥ 95 % parse as numbers; `integer` when every value is whole and none has a currency sign or `%` | measure |
| `category` | ≤ 50 distinct values, or distinct / present ≤ 0.05 | dimension |
| `text` | anything else | free_text |

Numbers accept currency signs `$ € £ ¥`, spaces, a trailing `%`, and thousands separators. The decimal separator is chosen per column by a vote of unambiguous values: with both `.` and `,` the last one is decimal; a lone `,` not shaped like thousands (`1,234`) means decimal comma; default `.`. So a Spanish Excel export (`1.234,56`) reads as 1234.56. Values that do not parse are counted as `unparsed` (warning `mixed_types`) and treated as missing. A user override forces the kind; values that do not convert become missing and are counted the same way.

### Real files (M22)

These rules run **after** the table above and only on columns it leaves as id, category or text, plus whole-number columns with a telling name. The three samples keep every figure: golden records and the parity fixtures prove it. Each rule leaves a code in `ColumnProfile.reading`, which the profile and the Columns page show as one sentence. A type set by the visitor always wins and leaves `reading` empty.

| `reading` | Rule |
|---|---|
| (none) | **More dates** (`services/date_reader.py`): year, day or month first with `-`, `/` or `.`; month names in English, Spanish and French (`Jan 5, 2024`, `12 janv. 2024`, `5 de enero de 2024`); a time after a space, `T` or comma, with AM/PM. Two-digit years only with `/` or a month name. One order for the whole column: the one that reads more values, day first on a tie (with the `ambiguous_dates` warning). ≥ 95 % must parse. |
| `zone_dropped` | The dates carried `Z`, `UTC`, `GMT+1` or `+01:00`. Day and hour stay as written in the file. |
| `year` | Whole numbers from 1800 to 2100 in a column whose name has the word `year`, `annee`, `ano` or `anio`, without a birth word (`birth`, `born`, `naissance`, `nacimiento`: people average those). Kind `date`. |
| `month` | `2024-03`, `03/2024`, `mars 2024`. Kind `date`. |
| `code` | Whole numbers that are a code: a value with two digits or more starts with zero (`07030`), or the name has a code word (`id`, `code`, `zip`, `postal`, `postcode`, `siret`, `siren`, `insee`, `isbn`, `ean`, `sku`, ...) or ends with one (`no`, `ref`, `key`, `phone`, `tel`, ...). Names are split at capital letters (`CustomerID`). Kind `id` when nearly unique or with too many values, else `category`. Never averaged; the text stays as written. `num`, `numero` and `number` stay out: "number of children" is a count. |
| `no_answer_words` | In a number column, words such as `n.c.`, `nd`, `NSP`, `sin dato`, `unknown`, `?` or an Excel error count as missing. The rest must be ≥ 95 % numbers, and numbers at least half of all present values. In any other column the words are answers and stay. |

Text is also a `category` when at most 20 % of its values are distinct and they are 40 characters long at most on average (countries in a panel).

**A year or month column is never finer than it is.** Its values are written `1952` or `2024-03`, its time grain is at least year or month everywhere, and when its years are evenly spaced by more than one (every five years), the time axis lists only those years. The time key prefers the first column with full dates.

### Profiles and warnings

- Per column: present, missing, `missing_pct` (0–100), distinct, top 10 values (count desc, then value asc). Measures: min, max, mean, median, sample std, p25, p75 (linear interpolation), outliers (outside `[p25 − 1.5·IQR, p75 + 1.5·IQR]`), histogram of `min(20, distinct)` equal bins. Time: min, max, span in days. Text-like: average length.
- Warnings: `high_missing` (> 20 % missing), `constant`, `empty`, `mixed_types`, `ambiguous_dates`, and the dataset warning `duplicate_rows` (exact copies).
- Sales template: when a CSV maps every required sales field with the alias rules above, `sales_template.mapping` is returned so the client can offer the exact sales dashboard. XLSX files never get it (the sales endpoints read CSV only).

### Explore

Types are inferred on the whole file; filters then select rows; every section is computed on the rows left.

- Overview: rows, columns, completeness (present cells / all cells × 100), duplicate rows, kinds count.
- Time: the first time column. Grain by span: ≤ 90 days → day (`2026-03-05`), ≤ 3 × 365 days → month (`2026-03`), else year (`2026`). Every period between the first and last is listed; an empty period has `count 0` and null sums. Sums per measure are null when no value is present.
- Relationships (association, not causation): Spearman between measures; Cramér's V `sqrt(chi² / (n · (min(r, c) − 1)))` between dimensions with 2–50 categories. At most 15 measures and 15 dimensions, chosen by fewest missing. A pair with fewer than 10 complete rows is null. `top_pairs`: the 5 largest `|value|` off the diagonal.
- Groups: the 2 dimensions with 2–20 categories and the 2 measures with fewest missing (at most 4 comparisons). Per group: n (rows with the measure present), mean, median; sorted by n desc, at most 20 groups, `small` when n < 5. Text columns never take part.
- Filters: dimensions and text-like columns take `eq`, `ne`, `in` (compared with the shown labels, booleans as `true`/`false`); measures take every operator, compared as numbers; time columns take every operator with an ISO date `YYYY-MM-DD`, a month `YYYY-MM` or a year `YYYY`, compared by day; a month or a year stands for all its days (`gt 1990` starts on 1 January 1991, `lte 2026-02-01` includes that whole day). `between` takes 2 values, `in` 1–200. Missing cells never match. Filters that leave no row give a 200 answer with `rows: 0` and the limitation `no_rows_after_filters`.

### Derived columns

Found once per typing on the whole file (`backend/app/services/derived.py`); filters never change them. Both need ≥ 20 rows. Each appears in the profile as `derived_from` on the derived column, and the Columns page says so under its card.

- **Bracket** (`relation: "bracket"`): a dimension D with 2–30 values brackets a measure M when, on the rows where both are present (≥ 95 % of the rows where D is), M has ≥ 2 distinct values and the groups' [min, max] ranges of M follow each other without overlap (equal endpoints allowed; sorted by range, each next max must be higher). When every group holds a single value, M must be whole numbers (a numeric code of D); a decimal per group is a lookup (a product's price) and stays. The pair (M, D) is never a dashboard candidate, a group comparison or a key-column score: "age by age bracket" only restates how the bracket was built.
- **Code ↔ label** (`relation: "code"`): two dimensions whose values map one to one, both ways, on the rows where both are present (≥ 95 % of the rows where either is). Chains form one group. The most readable column is kept (fewer digits over its distinct values, then longer text, then file order); the others leave the explorer's dimension lists (relationships, group comparisons, dashboard keys). Filters and Ask still accept them by name. Many-to-one (country → region) is a real hierarchy and stays.
- **Id names:** a whole-number column whose name reads as an id (a name part, accents folded: id, ids, identifier, identifiant, identificador, code, codigo, key, cle, clave, no, nro, num, numero, number, ref, reference; `N°` reads as `no`) and holds ≥ 98 % distinct values on ≥ 20 rows is kind `id`, not a measure.

### Calculated columns

Columns the visitor adds (M20, `backend/app/services/{calculated,formula}.py`). The definitions travel with each request in the form field `calculated`, are computed on the typed table and appended to it in order, so the profile, explorer, dashboard pack, Ask and the explorer export read them like any other column. A definition may use the ones before it. The browser never parses a formula and never computes a value.

| `type` | Fields | Result |
|---|---|---|
| `formula` | `name`, `formula` | number |
| `date_part` | `name`, `column`, `part` (`year`, `quarter`, `month`, `weekday`, `hour`), `locale` (`en`, `es`, `fr`) | category |
| `ranges` | `name`, `column`, `edges` (1 to 9 decimal strings, strictly increasing) | category |

- **Names:** 1 to 60 characters after trimming, no `[`, `]` or `:`, not `-`, different from every other column ignoring case.
- **Formula:** `+ - * /` (also `−`, `×`, `÷`), unary minus, parentheses up to 20 deep, numbers (`1.5` or `1,5`) and number columns, written `[any name]` (`]]` stands for `]`) or as a bare word. At most 300 characters and 50 operations, at least one column. No functions, conditions or text. The usual priority, left to right.
- **Exactness:** each operand is the decimal of the file (42.37, not its float). `+ - *` are exact up to 100 digits, `/` uses 28 digits, and the result is rounded half-up to 6 decimals.
- **Blank, never 0:** a missing operand, a division by zero or a result of 1e15 or more in size gives a blank cell.
- **Kind:** `integer` when every value is whole, else `number`; one single value is `constant` and no value is `empty`, as for any column. An `id` column is not a number until its type is changed.
- **Date parts:** year `2026`; quarter `Q1` (en) or `T1` (es, fr); month and weekday are full names in the language of the page when the column was made (they are data from then on); hour `00` to `23`, only from a column with a time.
- **Ranges:** edges `18, 30` give `< 18`, `18 – < 30`, `≥ 30`: the lower limit belongs to the range.
- **Averages:** the mean of a ratio column is the mean of its rows, not a ratio of totals: the mean of row margins is not the overall margin. The form says so when a formula divides.
- **On the Dashboard:** calculated measures take the first of the 6 measure places and calculated dimensions come first among the key columns. Every calculated column gets a block: when the score order gives it none, its best candidate (one that uses more calculated columns first, then `rank_bars`, then the score) replaces the last block without a calculated column. The headline stays.
- **No empty findings:** ranges of a measure are its brackets ("Derived columns"). A formula and the columns it is made from, directly or through another formula, go together by construction: the pair is left out of `top_pairs`, association blocks and insights. The matrix still shows its value.
- **Twins:** when a calculated dimension maps one to one to a column of the file, the calculated one is kept.
- **Errors:** `422 invalid_calculated` with details `column` (the calculated column, `""` when unknown), `reason` and, for some, `value` (the unknown column, or the 1-based position). Reasons: `shape`, `too_many`, `bad_name`, `name_taken`, `unknown_column`, `not_a_number`, `not_a_date`, `no_time`, `syntax`, `too_long`, `no_column`, `bad_edges`.
- **Memory:** the fingerprint is that of the file and sheet, whatever columns were added. `/profile` and `/join` return it, and the browser keeps the definitions in `localStorage` under `nodux-columns:<fingerprint>`. Without `calculated`, every other answer is the one of v0.14.0.

Example, retail sample (synthetic): `revenue = [quantity] * [unit_price]` has mean 85.34 over 663 rows (56,580.38 in all). By `weekday` of `order_date`, Tuesday has the highest mean, 104.69.

### Generic insights

Codes with their evidence in `params`; the client writes the sentence. Priority order, at most 8:

| Code | Fires when | Params |
|---|---|---|
| `strong_association` | a top pair with `|spearman| ≥ 0.5` or `cramers_v ≥ 0.3` | `a, b, method, value` |
| `dominant_category` | a dimension with ≥ 3 categories whose top value has ≥ 50 % of present values | `column, value, share_pct` |
| `outliers` | outliers are ≥ 5 % of a measure's present values | `column, outliers, share_pct` |
| `high_missing` | a column has > 20 % missing | `column, missing_pct` |
| `period_change` | ≥ 3 periods with rows, and the last period's row count differs from the previous period's by ≥ 20 % (previous > 0) | `column, from, to, change_pct` |

Limitations: `small_sample` (fewer than 30 rows), `ambiguous_dates` (per column), `no_rows_after_filters` (alone).

### Number format

Floats are rounded to 4 decimals; NaN and ±inf become `null`. Percentages are 0–100.

### Explorer export

`POST /api/v1/datasets/explore/export` takes the same form as `/explore` plus `locale` (`en` default, `es`, `fr`; anything else is 422 `invalid_locale`). It runs the same explore computation and writes what is on screen as CSV (`services/explore_report.py`); it does no arithmetic of its own.

- File: UTF-8 with BOM, `Content-Disposition: attachment; filename="<stem>-explore.csv"`, `Cache-Control: no-store`.
- Sections, one blank row between: metadata (title, generated at UTC, file, sheet, rows, columns, filters), columns (name, kind, role, missing %, distinct, warnings joined with `; `), numeric columns (min, mean, median, max), top values (top 5 per dimension column), insights and limitations (code, params as `k=v; k=v`). Empty sections are left out.
- Only section titles and column headers follow the locale. Kinds, roles and codes stay as codes.
- Numbers: dot decimal, no grouping, up to 4 decimals without trailing zeros; a missing value is an empty cell.
- Every text cell from the file (column names, values, filter values, file and sheet names) goes through `escape_cell` (formula injection, see "Export").

## Dashboard pack

`POST /api/v1/datasets/dashboard` (v0.8.0) takes the same form as `/explore` without filters: `file` (.csv/.xlsx), optional `sheet`, optional `overrides`, optional `keys` (v0.14.0, see "Chosen keys"), optional `measures` (v0.16.0, see "Chosen measures"). It returns a `DashboardPack` (`schemas/dashboard.py`), computed once per upload. The M14 dashboard combines its parts in the browser so filters, brushes and drill-downs need no network.

### Number rule

Python computes every base number. The browser may only combine Python's parts: add counts and sums, divide. CI tests must prove that browser and Python give the same answer for the same filter (owner OK, 2026-12-10). The pack holds codes and numbers only, no sentences. That is why the endpoint takes no `locale` field (the spec mentioned one): the frontend writes all text in en/es/fr.

### Cube encoding

- `cube.dimensions`: the time key first (when present), then up to 3 more key dimensions in priority order (4 at most in all). For each dimension, code `i < len(values)` is `values[i]`. Code `len(values)` is **Other**, and exists only when `has_other` is true (`other_distinct` = how many distinct values were folded). Code `-1` is a missing value. Other is a flag, never a label: a real value spelled `__other__` stays a normal value.
- Categories, booleans (`true`/`false`) and rating scales keep their **top 12** values by row count (ties by label). The rest fold into Other. Time periods are never folded: `values` is every period from the first to the last at the grain (empty periods included), so codes are chronological.
- `cube.measures`: up to **6** measures: the calculated ones, then those with the fewest missing values, or the ones the person chose ("Chosen measures"). `scale` = the most decimals seen, capped at **6**. `rounded: true` means some value had more decimals and was rounded half-up to 6.
- `cube.cells`: only non-empty combinations. `k` = one code per dimension, `rows` = row count, `n[j]` = non-null count of measure j, `s[j]` = exact sum of measure j as an integer string scaled by `10^scale` (each value is taken as the decimal it was written as, e.g. 42.37, not its float).
- At most **20,000 cells**. Over the cap, the lowest-priority non-time dimension is dropped and the cube rebuilt. Dropped names are listed in `dropped_dimensions`.
- A table with no key dimension has one cell with `k: []` holding the totals.

### Key columns

- Dimension options: dimension-role columns (category, boolean) with 2–30 distinct values, then integer measures with 2–11 distinct values (rating scales, kind `scale`). A code column (see "Derived columns") is not an option: its label column is.
- Priority: dimension-role columns first, then scales; inside each group, non-weak before weak, then the best `rank_bars` score (eta²) against the key measures, a measure's own brackets left out. Scales come second because a scale against another scale only repeats their Spearman association. A dimension is **weak** when more than 20 % of its rows are blank or it has more than one distinct value per two present rows.
- **Many values (M22):** a dimension with 31 to 1,000 distinct values (a country, a customer code) is an option too, last in the list and never picked by default. Its blocks show the most frequent values and fold the rest into Other.
- The time key is the first time column at the explore grain (day ≤ 90 days, month ≤ 3 × 365 days, year beyond). It takes one of the 4 slots.

### Chosen keys

The person can replace the automatic key dimensions (M18). Python then builds the whole pack again for those columns: cube, candidates, layout, headline and KPIs. The browser computes nothing new.

- `keys` is a JSON array of 1 to `room` column names, `room` = 4, minus 1 when the table has a time key. The order is kept (it is the cube's dimension order after time). Missing or `[]` = automatic.
- Every name must be in `key_options`. A repeated or unknown name, the time column, too many names or a value that is not an array of strings gives `422 invalid_keys`; its details name the column (`field: "column"`) or the shape problem (`field: "keys"`).
- `key_options` lists every column that may be a key, in the priority order above: `column`, `kind` (category, boolean, scale), `in_use` (really in the cube) and `weak`. `keys_source` is `auto` or `user`.
- The cell cap still applies: when the chosen columns make too many combinations, the last ones are left out and listed in `cube.dropped_dimensions`; the Dashboard says which.
- The time key stays automatic, and the measures have their own choice (below). The fingerprint does not change, and a value keeps its code whatever the other keys are, so filters stay valid on a column that is still a key.

### Chosen measures

The person can replace the automatic measures (M21). Python builds the whole pack again for them.

- `measures` is a JSON array of 1 to **6** column names, in the order they go into the cube. Missing or `[]` = automatic. It goes with `keys` or without it.
- Every name must be in `measure_options`. A repeated or unknown name, a column that is not a number, more than 6 names or a value that is not an array of strings gives `422 invalid_measures`; its details name the column (`field: "column"`) or the shape problem (`field: "measures"`).
- `measure_options` lists every column that can be measured, in the automatic order: `column`, `kind` (number, integer), `in_use` and `weak` (more than 20 % of its rows are blank). `measures_source` is `auto` or `user`.
- **The key dimensions do not change:** they are ranked against the automatic measures, whatever is chosen, so filters stay on and the row count is the same.
- A chosen measure the automatic pick lacks gets a block, by the rule of calculated columns ("On the Dashboard"), and the first KPI places after the row count.

### Candidates and scores

Each candidate has an id `type:measure:dimension:second` (`-` when empty), sorted by score (descending), then id.

| Type | When | Score |
|---|---|---|
| `rank_bars` | measure × key dimension, ≥ 2 groups of ≥ 5 rows (rows with both values; smaller groups left out); a scale is never paired with itself, a measure never with its own brackets | eta² = SS_between / SS_total on those rows; × 0.5 for a weak dimension |
| `trend` | measure over the time key, ≥ 3 periods with ≥ 5 values | 0.8 × min(1, \|last period mean − first period mean\| / std of the measure) |
| `trend` (row counts) | a time key with ≥ 2 periods and no qualifying measure trend | 0.1 |
| `distribution` | each key measure with values | 0.3 for a rating scale, 0.15 otherwise |
| `share` | category or boolean key dimension with 2–6 values | top share − 1 / k |
| `association` | Spearman top pair (explore relationships) with \|ρ\| ≥ 0.3, both key measures | \|ρ\| |
| `overview` | weak file: no candidate other than `distribution` | 0, placed first |

Cramér's V pairs are left out of the candidates: two dimensions that go together already show as `rank_bars` and `share` blocks. Candidates that name a column missing from the cube (a dropped dimension) are removed.

### Layout, headline, KPIs

- Layout: greedy in score order, at most **6** blocks; a candidate is skipped when its dimension equals the previous block's dimension, or when it is a second `association`, or when its type already has **2** blocks (variety; `rank_bars` is exempt). Every calculated column then gets a block (see "Calculated columns"). The headline is the first layout block. On a weak file the layout starts with `overview`.
- KPIs: the row count, then up to 4 more in candidate order without repeats: the mean of a `rank_bars`/`trend`/`distribution` measure, or the `true` share of a boolean `share`.

### Associations and extras

- `associations`: one entry per `association` candidate. The Spearman ρ is computed on all rows with both values; `points` are at most **1,000** (x, y) pairs sampled with seed 14, sorted, so the same file always gives the same points.
- `extras`: per key measure, the unfiltered numeric summary of `/profile` (min, max, mean, median, quartiles, outliers, histogram). They cannot be combined, so the browser shows them as "all rows".

### Fingerprint

`facts.fingerprint` = the first 32 hex characters of SHA-256(file bytes + `\0` + sheet name). The browser uses it as the storage key for the dashboard state. The sheet is the resolved one, so naming the default sheet or not gives the same key.

### Parity fixtures

`backend/scripts/make_pack_fixtures.py` writes `frontend/src/lib/pack/__fixtures__/packs.json`: the pack of the retail sample, the survey sample, a synthetic edge-case table (blanks, Other, a literal `__other__`, accents, negatives, more than 6 decimals) and a synthetic derived-columns table (`derived-synthetic.csv`, M15b: an age bracket, a country code, a region above the country, an 80 % blank column), plus 77 filter checks (all rows, single and double filters, Other, missing, time ranges). Each check's rows, scaled sums, means (sum / n, half-up to 6 decimals, as a string) and per-group rows and means (keyed by code, so Other stays a flag) are computed from the pandas rows, not from the cube.
- `group_by.rows[code].share`: group rows / check rows, half-up to 6 decimals.
- `gap` (checks other than all rows, when the measure has values): slice mean minus all-rows mean, computed exactly as (S_S·N_R − S_R·N_S) / (N_S·N_R·10^scale), never as the difference of two rounded means; 6 decimals, half-up away from zero, no `-0`.
- `drivers[dimension][code]`: each group's exact share of that gap, (S_i·N_R − n_i·S_R) / (N_S·N_R·10^scale), for every cube dimension the check does not fix (a filtered column is fixed; the time dimension is fixed when the check has a time range); the contributions of one dimension add up to the gap before rounding.

`tests/test_pack_fixtures.py` checks that the cube gives the same answers and that the committed file is current. The M14b browser tests must return the same strings.

### Performance

50,000 rows × 20 columns (6.2 MB CSV): `/explore` 8.1 s, `/dashboard` 12.0 s locally (budget: at most 2× `/explore`).

Messy sample (4000 × 40 XLSX, `bench_tables.py` without arguments, 2026-12-14, PC under load): load 0.72 s, typing 0.93 s (derived-column detection 0.04 s of it), profile 1.28 s, explore 1.40 s, explore with cached types 0.50 s, dashboard pack 1.76 s.

## Dashboard UI

The first explorer page (M14b) draws the dashboard pack. The browser only adds the cube's counts and sums and divides them (`frontend/src/lib/pack`, BigInt, half-up), with parity tests against Python.

- **Follows the filters:** KPIs, headline, summary, rank, share, trend and distribution blocks from the cube (`where` codes and the time brush), with no network call. A bar block ignores only its own column's filter (all its values stay, the picked one is highlighted); the trend block ignores the time range (the brush band shows it).
- **All rows:** the histogram of a measure that is not in the cube, the scatter dots (a sample), and the KPI "vs all rows" reference. Their source line says "all rows".
- **Network:** the association block's ρ under filters (`/explore` with the filters as clauses) and a drill-down into Other or by a dimension the cube cap dropped (`/query`; "inside Other" = one `ne` clause per kept value, which drops blanks like the cube). Filters on Other or missing values cannot be sent: those items say so.
- **Why?:** exact driver contributions (`lib/pack/drivers.ts`): a mean KPI under filters vs all rows, a rank block's top group vs the block's slice (Mean only), a mean trend's last vs first period. Contributions add up to the gap; the popover shows the two biggest that push the same way.
- **Empty:** filters that leave no rows give "No rows match these filters.", KPIs "—", and empty blocks; nothing reads as 0.
- **Storage:** `localStorage` key `nodux-dashboard:<fingerprint>`, `version: 3` (M18; `version: 1` and `2` entries still load): the chosen key columns and measures, block order, widths, views, hidden blocks, Mean/Sum, filters, time range, drill path (each step: value kept, dimension regrouped by), notes, added blocks and pinned questions. Never rows and never answers. A bad, old or foreign entry is ignored. An edit is saved 300 ms after the last change, or at once when the page is left. Undo history: 50 steps (Ctrl+Z, Ctrl+Y / Ctrl+Shift+Z).

- **Dimensions (M18):** the "Dimensions" button, or Ctrl+K, chooses the key columns; the old Dashboard stays until the new pack arrives. The new automatic layout is used; added blocks and pinned questions that still fit, block settings, notes and filters on kept columns stay; the drill path and the undo history are cleared. On a reload the automatic pack is asked first, then the stored keys when they differ. Stored keys that are no longer options go back to automatic, with a note shown once.
- **Measures (M21):** the "Measures" button, or Ctrl+K, chooses the number columns to measure. When some are left out, a line says so ("6 of 23 number columns are measured here."). Ctrl+K "Use … as a measure" takes a free place; when all 6 are taken, the last automatic measure leaves, and only without one the last measure. A new calculated number column enters a choice by the same rule. A remembered measure that is no longer a number is named once, the automatic measures are used, and the chosen dimensions stay.
- **Order of requests (M21):** `/explore` starts once `/dashboard` has answered or failed, or when another page is opened: the free server has one worker. A remembered choice goes with the first `/dashboard` request.
- **Calculated columns (M20):** "Add column", or Ctrl+K, opens the form and comes back to the Dashboard. A stored layout would hide the new blocks, so after a column is added or removed the automatic layout is used once, with the block settings, notes, filters and added blocks that still fit. Key columns the visitor chose stay chosen. Removing a column also removes its filters, notes, drill path and pinned questions: a new column with the same name has other values.
- **Share ranks (M19):** in a share block the missing group is listed by size but has no rank; the other groups are ranked among themselves, so the tooltip ("1 of 2") and the text ("2 groups") count the same groups.
- **Shared view (M19):** "Share", or Ctrl+K, puts what `localStorage` would hold into a link, plus the file name, sheet, fingerprint and changed column types ([SECURITY.md](SECURITY.md) "Shared links"). It holds no figures: the recipient's browser asks for the pack of the same file with the link's sheet, types and key columns, and computes everything again. The view opens only when the fingerprint matches, because value codes mean nothing on another table. If the server refuses the key columns, the automatic layout is used with the edits that still fit, and a note names the columns. Edits to a shared view stay in memory until "Keep as my dashboard".

### Power tools (M14c)

- **Ctrl+K palette:** actions (present, export PDF, theme, language, undo/redo, restore, clear filters, simulate), go to a block, filter by any cube value, add a block, ask the typed text. Matching folds accents and case; scattered letters over a long label do not match.
- **Added blocks:** "mean of a measure by a dimension", "share of a dimension" and "a measure (or rows) over time", answered from the cube like the automatic ones. They are removed, not hidden. "Restore automatic layout" drops them and keeps notes.
- **Notes:** on a whole block or one bar or period, up to 280 characters, 200 per file. A note whose block or value no longer exists is listed under "Loose notes", not dropped.
- **Ask dock:** asks under the dashboard filters when they can be sent as clauses, else on all rows (and says so). "Pin to dashboard": a count, sum or mean by one cube dimension (no question filters, every group shown, not folded into Other), or by the time column at the pack grain, becomes an added block that follows the filters. Anything else is a fixed pin: the question, the query and the filters it was asked under are stored, and `/query` is asked again each time it is shown.
- **Simulator** (rank blocks, Mean): overall mean over the block's slice if one group's mean were `v` (at most 2 decimals, bounded by the measure's min and max), `(S − S_g + v·n_g) / N`, or if its size changed by `k` % (−50 to +100, same group mean), `(100·S + k·S_g) / (100·N + k·n_g)`. Exact BigInt (`lib/pack/simulate.ts`); `make_pack_fixtures.py` writes Python's answers for each sample and `simulate.test.ts` must match them. Always labelled "Simulation", never saved, never changes other figures; a dashed ghost bar shows the simulated mean.
- **Zoom, PNG, PDF, presentation:** zoom is the block itself full screen (a modal; Escape closes). PNG is drawn in the browser (`html-to-image` 1.11.13, loaded on click); nothing is uploaded. "Export PDF" prints a light print sheet (headline, KPIs, blocks with notes; no tools) through the browser's "Save as PDF". Presentation: slide 1 = headline, summary and KPIs, then one slide per visible block with its notes; the charts are read-only there.

## Joining two files (M17)

`POST /api/v1/datasets/join/keys` and `POST /api/v1/datasets/join` add the columns of a second table (the *lookup*) to the profiled table (the *main* table). Code: `backend/app/services/join.py`.

### Rules

- **Left join only.** The result has exactly the main rows, in the same order, with the main columns byte-identical. The lookup adds its other columns; a main row with no matching lookup row gets empty cells.
- **The lookup key must be unique** after normalisation, so a join never multiplies rows. Otherwise `422 lookup_key_not_unique` (details: the column, the number of duplicated keys and up to 5 examples, first original spelling each).
- **Key normalisation** (both sides): strip whitespace, `casefold()`, and integer-valued float text `"7.0"` becomes `"7"`. Leading zeros are kept (`"007"` stays `"007"`). An empty or missing key never matches: the row is kept, counted unmatched, and never listed among the unmatched examples.
- **Same key name on both sides** (`country`/`country`): the lookup key column is dropped, no rename. Any other lookup column whose name exists in the main table is renamed ` (<lookup stem>)`, then `_2`, `_3`…, with one `join_renamed` notice each.
- **Limits:** the joined table must fit `NODUX_EXPLORE_MAX_COLUMNS` and `NODUX_EXPLORE_MAX_CELLS` (`422 join_too_large`) and the table cache (`422 join_needs_cache`; the cache off also gives this code).
- **Inputs:** no files. Each side is a table the server already holds: `<side>_token` (from `/profile`) or `<side>_sample` (`sales`, `survey`, `messy`, `countries`), plus `<side>_sheet`; side is `main` or `lookup`. `main_key` and `lookup_key` name the columns (`422 join_unknown_column` when missing or unknown).

### Summary (all computed in Python)

`main_rows`, `matched_rows`, `match_share` (matched / main rows as a 4-dp decimal string, half-up, like every other ratio), `unmatched_rows`, `unmatched_examples` (up to 5 most frequent unmatched key values with their row counts, original text), `unused_lookup_rows`, `added_columns` (names in the joined table), `renamed`. The web app only formats these: the share is shown as a percent by moving the decimal point in the text, then rounded to 1 dp for display.

### Suggestions

`/join/keys` without keys scores every pair of a main column and a lookup column and returns the top 3 by match share; pairs under 0.2 are dropped and lookup columns with more than 50 000 distinct values are skipped. With `main_key` and `lookup_key` it scores that pair only (the web app's manual picker). Each suggestion says whether the lookup column is unique after normalisation (`lookup_unique`). `main_rows` there counts main rows with a key value.

### The joined table

The joined table is a new table-cache entry with its own token, file name `<main stem>+<lookup stem>.<main ext>`, no sheets and no sales template. Every generic endpoint (`/profile`, `/explore`, `/dashboard`, `/query`, `/explore/export`) works on it unchanged; its fingerprint seed is built from both sources, their sheets and the keys, so a stored dashboard layout never mixes with the main table's. A stale `sheet` sent with a joined token is ignored. When the joined token expires, the web app joins again from its recipe and resends the call once.

### Demo (synthetic)

Survey sample + `countries` sample (`backend/scripts/generate_country_lookup.py`: `country, region, main_language, support_team, market_tier`; Canada missing on purpose, Italy extra, `mexico` lowercase) on `country`: 600 main rows, 559 matched, share `0.9317` (93.2 %), 41 unmatched (Canada), 1 unused lookup row (Italy), 4 columns added. Europe (France, Germany, Spain) = 383 rows.
