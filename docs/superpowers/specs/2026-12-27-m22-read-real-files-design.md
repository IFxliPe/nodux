# M22: Read real files right (design)

Date: 2026-12-27. Decided by Claude under the owner rule (2026-12-14: decide, record the calls, report after). Status: approved by that rule.

## Why

The three samples show everything the app can do. A visitor's own file is where it can fail, and until now it was tested with our own files only. On 2026-12-27 the engine read 12 well-known practice datasets (downloaded, not kept in the repository) and 6 files made with the columns of common exports:

| File | What the app does today |
|---|---|
| Google Forms export (`14/03/2025 09:41:22`, `3/14/2025 9:41:22`) | The timestamp is read as an identifier. No trend, no time filter. |
| Online Retail (`12/1/2010 8:26`) | Same for `InvoiceDate`. The Dashboard measures the average `CustomerID`, `StockCode` and `InvoiceNo`. |
| Gapminder | `country` is free text, so it can't be compared. `year` is averaged like an amount. No trend. |
| Titanic | `PassengerId` is an amount. |
| Superstore | The first figure and the first trend are the average `Postal Code`. |
| Netflix, Shopify exports | `September 25, 2021` and `2025-03-14 09:41:22 +0100` are not dates. |
| Flights | The headline is "`year` goes together with `passengers`". |
| Excel "Unicode text", `.tsv`, `.txt`, `.xlsm`, columns split by a vertical bar | Refused. |
| A number column with 10 % `n.c.` or `NSP` | The whole column becomes text. |

An average postal code is worse than an error: the figure is exact, and it means nothing. Recruiters and students will bring this kind of file.

Candidates considered for M22:

| Candidate | Verdict |
|---|---|
| **Read real files right** | Chosen. It decides whether the first minute with an own file works. |
| A chosen pack on 4,000 x 40 rows takes 3.7 s | One wait on one kind of file. Stays a candidate. |
| Links to joined tables | Still few users. Stays a candidate. |
| More than 50,000 rows | The Covid dataset (161,000 rows) is refused with a clear message. The free server has 512 MB and one worker. Not now. |

Success: every file of the table opens with its dates as time, its codes never averaged, and its countries comparable, without touching a type. The three samples keep every figure they have today.

## Goals

1. Dates are read in the forms that Google Forms, Excel, shops and databases write.
2. A year or a month column is time, not an amount.
3. A number that is a code is never averaged by default.
4. A repeated name (country, city, product) is a dimension even with hundreds of values.
5. "No answer" words in a number column are missing values, not a reason to lose the column.
6. `.tsv`, `.txt`, `.xlsm`, UTF-16 text and columns split by `|` open.
7. The profile page says, per column, when one of these rules was used. The type menu still has the last word.
8. v0.17.0, en/es/fr copy, docs, E2E, live checks.

## Non-goals

- `.xls`, `.xlsb`, `.ods`: the message asks to save as `.xlsx`. An `.ods` cell can declare a million repeats, which the zip check does not see.
- Bigger files.
- Units ("12 kg", "90 min"), accounting negatives "(123)", `1'234.50`.
- Quarters ("2024-T1") as time; they stay a dimension.
- Time zones: the day and hour stay as written in the file.
- Turning a wide table (one column per year) into a long one.
- Dates with a weekday name ("Mon, 3 Mar 2025").

## Anti-goals

- A sample, a saved dashboard or a shared link on a sample that changes a figure.
- A silent guess: every rule that is not plain reading leaves a note.
- A code column that turns into a date, or a version number ("1.2.24") read as one.
- Slower typing for files that are already read well.

## Approaches

- **A. New rules after the current ones (chosen).** The current rules run first and their result stands whenever they already understand the column. The new readers only see columns that would end as id, category or text, plus integer columns with a telling name. The golden records prove that the samples do not move.
- **B. Let pandas or `dateutil` guess dates.** One line of code, but it reads "10" or "A 5" as dates, mixes day/month orders inside one column and gives no reason. Rejected.
- **C. Ask the visitor to confirm every type before the Dashboard.** Safe and honest, but it puts a form between the visitor and the result; the type menu is already there for corrections. Rejected.

## Rules

### Files

- Accepted: `.csv`, `.tsv`, `.txt` (text table), `.xlsx`, `.xlsm` (same reader; macros are never run). The sales check keeps `.csv` only, and its button shows only for `.csv`.
- UTF-16 with a byte order mark is decoded. Without a mark it is still refused as binary.
- `|` joins comma, semicolon and tab. The first line still picks the separator. If that reading fails with `ragged_row` or `single_column`, the other separators are tried, most frequent first; the first that gives two columns or more and no long row is used. If none does, the first error stands.

### Dates

The current formats go first. If none reads 95 % of the values, a second reader tries, over the distinct values:

- numeric dates with `-`, `/` or `.`; year first, day first or month first; one order for the whole column;
- a two-digit year only with `/` (`31/12/25`): 00-68 is 20xx, 69-99 is 19xx;
- a month name or its short form in English, Spanish or French: `Jan 5, 2024`, `12 janv. 2024`, `5 de enero de 2024`, `12-Jan-24`;
- a time after a space, `T` or a comma: `h:mm`, seconds, fractions, AM/PM;
- `Z`, `UTC`, `GMT+1`, `+0100`, `+01:00` are dropped, with the note `zone_dropped`.

The order that reads more values wins. On a tie it is day first, with the "Ambiguous dates" warning that exists today. The 95 % rule is the same.

### Years and months

- **Year:** a whole-number column whose name has the word `year`, `annee`, `ano` or `anio`, with every value from 1800 to 2100. A name that also has a birth word (`birth`, `born`, `naissance`, `nacimiento`) stays a number: people average it.
- **Month:** `2024-03`, `03/2024`, `mars 2024`, `Mar 2024`.
- Both have kind `date`. A year column is never shown finer than a year, a month column never finer than a month: on the Dashboard, in the explorer, in Ask and in the profile, which writes `1952`, not `1952-01-01`.
- When the years of a column are evenly spaced by more than one (Gapminder: every five), the time axis lists only those years. Otherwise the line would be a row of loose dots.
- Ask: "by year" on a column called `year` works. Grouping by a year or month column without a grain takes its own. A finer grain than the column has is raised to it.
- A formula can't use a year column as a number unless the visitor sets its type to whole number. "Part of a date" on a year column offers the year only; anything else is refused with the reason `too_coarse`.

### Codes

Names are split at capital letters too (`CustomerID`, `PassengerId`). A whole-number column is a code when:

- one of its values starts with a zero and has two digits or more (`07030`), or
- its name has one of the words `id`, `ids`, `identifier`, `identifiant`, `identificador`, `code`, `codigo`, `zip`, `zipcode`, `postal`, `postcode`, `siret`, `siren`, `insee`, `isbn`, `ean`, `sku`, or ends with `no`, `nro`, `ref`, `reference`, `key`, `cle`, `clave`, `phone`, `telephone`, `telefono`, `tel`.

A code is an `id` when it is nearly unique (the rule of today) and otherwise a category, or an `id` when it has too many values for one. It keeps its text as written. `num`, `numero` and `number` stay out: "number of children" is a count.

### Repeated names

Text is also a category when at most 20 % of its values are distinct and they are 40 characters long at most on average. Today's rules (50 distinct values, or 5 %) stay.

The Dashboard offers dimensions with up to 1,000 values in its dialog (30 before). Those with more than 30 are last in the list and never picked by default: the block shows the most frequent values and folds the rest into Other, which says little when all countries have the same number of rows (found while building).

### No-answer words

For numbers only: `n.c.`, `nc`, `n.d.`, `nd`, `n/d`, `s/d`, `n.r.`, `nr`, `nsp`, `ns/nc`, `sin dato`, `sin datos`, `no data`, `missing`, `unknown`, `inconnu`, `desconocido`, `?`, `.`, `..`, `...`, `--`, `---`, `*`, and Excel's error texts. A column is a number when 95 % of the values that are not such words are numbers, and at least half of all present values are. The words are read as missing and counted with the values that could not be read. In a column that is not a number they stay as they are: "NSP" is an answer in a survey.

### Notes

Each column of the profile gets `reading`, a list of codes: `code`, `year`, `month`, `zone_dropped`, `no_answer_words`. The profile page writes one short line per code. A type set by the visitor leaves the list empty.

## Checks

- Golden records and `packs.json`: no change for the three samples. In the edge-case file only the column `datetimes` may change (two spellings of the same moment, now read as time). `reading` is a new field, empty for the samples.
- The 18 files of the table: before and after, recorded in the plan's ledger and summed up in the case study. The public files stay out of the repository; small hand-made files with the same columns go into the tests.
- Typing the Messy sample: no slower than today beyond noise.
- Live: a Google Forms style file and a Gapminder style file, en and es.

## Costs we accept

- A real amount with a code-like name ("lines of code") is not averaged until the type is changed. A missing average is visible; a wrong one is not.
- A saved formula of an own file that used its year column as a number is refused after this version, with the message that exists today.

## Sessions

- S1: backend readers (files, no-answer words, dates, codes, repeated names).
- S2: backend time (years and months in every service), notes, v0.17.0.
- S3: web, E2E, docs, merge. STOP: the owner deploys Render v0.17.0. Then live checks.

## Left to the builder

- Wording of the notes in the three languages.
- Whether the new date reader is one module or part of `typing_rules.py` (one module is suggested).
## Calls made while building

Added 2026-12-27. The reading rules are in `docs/METRICS.md`.

Files:

- Another separator is accepted only when it fills every column in at least 90 % of the rows, so a ";" inside comments does not split a broken comma file.
- The retry also runs when the first separator leaves over half of the rows short (a title such as "Report, March 2025" above a ";" table). Still not handled: that title above a table with decimal commas.
- No sales button when title rows were skipped: the sales endpoints read the header from the first row.
- UTF-16 also opens on the sales endpoints, which share the decoder.

Dates and codes:

- A column read as `%d/%m/%Y %H:%M` now also gets the "Ambiguous dates" warning on a tie. An American file with days up to 12 used to be read day first in silence.
- Years count only from 1000 to 2999. Phone numbers and part numbers stay out.
- Two letters are needed before a capital to split a name ("iPhone" stays one word).
- A numeric `level_code` next to `level` is a code and its label, not a bracket.
- A plain unique identifier, found by the rule from before M22, has no note.
- "Mixed value types" stays next to the no-answer note, since other unread values may be there too.

Time:

- Month columns have one format, `flex:my`.
- The time axis prefers the first column with full dates over an earlier year column. If wrong, the visitor sees days instead of years.
- "By month" picks a date column that has months; a file with only years answers by year, and the answer says "per year".
- A date filter takes a year or a month for all its days, and Ask reads a whole number from 1000 to 2999 after a year column as a year. Without this, "where year > 1990" had stopped answering.
- The web reads what a date column holds from its values, so it is also right for a type the visitor chose. Parts and grains a column does not have are left out, not disabled.

Dashboard:

- Dimensions with 31 to 1000 values are offered, never picked. The visitor picks "country" by hand.

Found on the way: the trend line had been cut at about 65 % on wide charts since M14b; fixed in 55482b7.

Left for later: "average lifeExp in 1952" and "since 1990" still open the builder, as before M22.

Live v0.17.0: every figure checked equals plain Python. `/profile` of the Messy workbook missed its 5.8 s target (7.4 s at the median) although the code is as fast as in M15c; see `docs/DEPLOYMENT.md`, "M22 timings".
