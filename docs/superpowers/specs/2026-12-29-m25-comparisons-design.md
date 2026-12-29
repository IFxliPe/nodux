# M25: Comparisons in Ask (design)

Date: 2026-12-29. Decided by Claude under the owner rule (2026-12-14: decide, record the calls, report after). Status: approved by that rule.

## Why

"Did we sell more than last month?" and "do women score higher than men?" are the questions people bring to a dashboard. Ask cannot answer either. It has no way to put two figures next to each other, and neither has the builder.

Measured on 2026-12-29 (v0.19.0) with 138 questions in three languages: 97 can be answered and 2 of those are, both with no two sides ("compare satisfaction by country"). **6 of the 138 get a figure for another question**, and a seventh gets a chart with both groups but no difference. The first two rows below are among the six; the first was also checked live.

| Question (survey and retail samples) | Today | Correct (plain Python on the CSV) |
|---|---|---|
| compare nps of women and men | 6.29, one average of both together | women 6.31, men 6.27, difference +0.04 |
| quantity and orders by category | units by category *and order number* | two figures were asked: the builder |
| quantity in December 2025 vs November 2025 | builder | 157, was 148: +9 (+6.1 %) |
| how many orders in December 2025 vs November 2025 | builder | 33, was 41: −8 (−19.5 %) |
| change in quantity by category between November and December 2025 | builder | Sports 50, was 27 (+23); Beauty −4, Electronics −4, Home −6 |
| satisfaction Germany vs France | builder | 3.77 against 3.71: +0.05 |

M23 set the rule that no question gets a figure for another one. "Compare" was on its list of words that change nothing, and that is the hole.

### The first candidate was a measuring error

M24 named the LCP of `/upload` (2.0 s live, Lighthouse 84, 95, 97) as the first candidate. It is not the app. NordVPN Threat Protection on the owner's PC intercepts what `chrome.exe` opens and adds a 158 kB script that blocks the first paint. The same live page in Playwright's headless shell, which it leaves alone, on the same PC and hour:

| Browser | Score | LCP | Added script |
|---|---|---|---|
| Chrome 159 | 95, 98, 98 | 2.2, 2.0, 2.0 s | yes |
| Playwright's full Chromium | 97, 97, 97 | 1.9, 1.9, 1.8 s | yes |
| Playwright's headless shell | 100, 100, 100 | 1.1, 1.2, 1.2 s | no |

The rows without the script agree with the local build (0.9 s), which NordVPN does not touch. So there is nothing to fix on the page. `.superpowers/tools/lighthouse-clean.cjs` measures this way from now on and says how many scripts were added.

| Candidate | Verdict |
|---|---|
| **Comparisons in Ask** | Chosen. A very common kind of question, none of the two-sided ones answered as meant, and 6 wrong answers. |
| LCP of `/upload` | Closed: 1.1 s when measured without the added script. |
| A builder filter with no value is dropped in silence | Real: the answer is then about all rows. Small, in the same form: part of this milestone. |
| Links to joined tables | Few users. Stays a candidate. |
| First read of a big workbook on Render | The time is the free machine's. Stays a candidate. |

Success, over two lists in `backend/tests/fixtures/` (question, expected sentence or "builder"):

- `ask_compare.tsv` (92 questions, 62 answerable): every line as expected.
- `ask_compare_heldout.tsv` (46, 35 answerable): written before the parser is touched, first run when it is finished. Target of that first run: **no wrong answer** and at least 25 of the 35 as expected. The first score is recorded, whatever it is. The author is the same, so real visitors will do worse.
- `ask_questions.tsv`, `ask_shares.tsv` and their held-out lists: no wrong answer. One line changes: "compare satisfaction between Germany and France" becomes a comparison.

## Goals

1. A comparison is a kind of query that Python computes: a value, the value it is compared with, the difference and, where it makes sense, the change in percent.
2. Ask reads comparisons of two periods or two groups in English, Spanish and French, and opens the builder when a side is unclear.
3. The builder can make every comparison that Ask can.
4. The answer says so when one of two periods is only partly in the file.
5. Pins, saved dashboards and shared links keep a comparison a comparison.
6. The builder never drops a condition in silence.
7. v0.20.0, docs, E2E, live checks.

## Non-goals

- Change from each period to the next ("growth by month"). It is a line, not two sides. First candidate for M26; until then the builder opens.
- Three or more sides. "Compare Germany, France and Spain" is a chart by country, as today.
- Two measures ("satisfaction vs nps"), correlation, causes ("what drives satisfaction").
- A comparison of percentages ("percentage of women in Germany vs France").
- "This month", "last year": relative to today or to the end of the file? Builder.
- Statistical significance. The number of rows of each side is shown instead.
- A comparison block on the Dashboard.

## Anti-goals

- A growth figure against a period the file does not have, or has in part, without saying so.
- "+100 %" from zero.
- More answers at the price of one wrong answer.

## Approaches

- **A. One optional field in the query, `compare` (chosen).** `compare: {side: [filter, ...], base: [filter, ...]}` on top of any aggregation. The same shape as `share` of M24: one executor, one sentence, old queries stay valid.
- **B. Group by the column and let the web subtract.** Works for two labels, not for two periods by category. It breaks the rule that Python computes every figure of Ask. Rejected.
- **C. Two queries and two cards.** No API change, but the visitor does the subtraction, which is the question. Rejected.

## Rules

### What is computed

- `side` is what the question is about, `base` is what it is compared with. **Difference = side − base.** With two periods the later one is always the side, in whatever order they are written. With two groups the first one named is the side ("Germany vs France" is Germany − France).
- Each side is the aggregation of the query over the rows that pass the filters and the conditions of that side.
- **Percent** = 100 × difference / base, only for what adds up (`count`, `sum`, `distinct`) and only when the base is above zero. Otherwise there is none ("—"). Averages show their difference alone: "+0.05" on a scale of 1 to 5 says more than "+1.4 %".
- With one group, both sides are computed for each group. A group with rows on one side only counts as 0 on the other for `count`, `sum` and `distinct`, and has no value, no difference and the last place for the rest.
- Groups are ordered by the difference, largest first; "fell the most" is smallest first. Ordering by percent would put the smallest groups on top.
- A side with no rows: no difference, and the answer names the side that is empty. Never "−100 %".
- Figures are rounded to 4 decimals like every figure of Ask; the difference, the percent and the order use the unrounded values.

### Periods that are only partly in the file

- For a side made of a period, Python compares it with the first and last date of that column in the whole file. When at least a tenth of the days of the period lies outside, the side is partial and the answer says: "2026-10 has data only until 2026-10-20."
- One missing day of a month is no news: the survey sample ends on 30 October.
- It never blocks the answer. Columns of years or months only (`finest` not `day`) are never partial.

### Query and answer

- `AskQuery` and `QueryDraft` get `compare: {side: [filter], base: [filter]} | null` (default `null`; 1 to 5 conditions per side in a query, a draft may have an empty side).
- Checked before anything runs (`invalid_query`): no `share` next to it; at most one group and no `time_grain`; all the conditions of both sides are on one column; that column is not the group and not in the filters; the two sides are not the same.
- `result.columns` is `[*groups, "value", "base", "percent", "difference"]`. **The difference is the last column**, like the value of every other answer.
- `result.compared`: `{side_rows, base_rows, partial: [{which: "side" | "base", first, last}]}`; `null` for other queries. `rows_used` is the rows of both sides.
- Chart hint: `number` without a group, `table` with one. No new hint, so an open tab with the old page still draws something true.
- The sentence: `{Sum of X | Average of X | Number of rows | ...}[ by G]: {SIDE} compared with {BASE}[, among rows where FILTERS][, top N]`. Example: "Sum of quantity by category: order_date is 2025-12 compared with order_date is 2025-11, top 10".

### Reading the question

- **Between the sides:** `vs, versus, against, compared with, compared to` / `vs, frente a, contra, comparado con, comparada con` / `vs, contre, par rapport a, compare a`.
- **Compare:** `compare` / `compara, comparar` / `comparer, compare`. It leaves the fillers.
- **Change:** `change, growth, grow, grew, increase, increased, decrease, decreased, fall, fell, drop, dropped, variation, evolution, difference` / `cambio, crecimiento, crecio, aumento, subio, bajo, cayo, caida, variacion, evolucion, diferencia` / `changement, croissance, augmentation, augmente, hausse, baisse, variation, evolution, difference`. With "how much did", "cuánto" or "de combien" before it, the question is the same.
- A column or label of the file with one of these names wins ("growth", "Change").
- **Two sides** are needed: two periods of the same size (day, month, quarter or year) of one date column, two labels of one column, or a yes/no column and its opposite ("subscribed vs not subscribed").
- **A range with a change word is its two ends.** "Change from May to June 2026" is June against May. "Growth from January to December 2025" is December against January, not a sum of the months between. The sentence shows both ends.
- **"November and December 2025"** in a comparison are two periods; the month without a year takes the year that follows, or the year before when that month comes later in the year.
- **One period with a change word** is compared with the one right before it, of the same size: "how much did quantity grow in December 2025" is against November. The answer says it ("Compared with the period before: 2025-11"). When the dates of the file do not reach both, or a column of years or months does not have both, the builder opens. "Difference" and "compare" do not do this: they need both sides.
- **"Compare" with three labels or more** of one column groups by it, as today. With no label it changes nothing ("compare satisfaction by country").
- **What is measured** follows M23: the column, its default average or total, `how many`, a rows word, or orders by their short name. Nothing to measure: builder.
- Other conditions are filters of both sides ("Electronics quantity in December vs November 2025"). With two periods and one label, the label is the filter; with two labels and one period, the period is.
- **Two pairs** ("women vs men in Germany vs France"), a second side on another column ("women vs Germany"), the same side twice, or periods of different size ("2025 vs November 2025"): builder.
- **Ranks:** "which category grew the most in quantity between ..." groups by the category, largest difference first; `fell, dropped, decreased, bajo, cayo, baisse` with "the most" are smallest first. "Top 3 products by quantity growth ..." keeps its limit.
- "Percentage change" is a change, not a share. For an average, which has no percent here, it opens the builder.
- A time group next to a comparison ("change per month"): builder.
- **Two things to measure:** a number column and an identifier by its short name joined by "and" ("quantity and orders by category") open the builder.
- "Average nps for Germany and France", with no comparison word, stays the average of both together. The sentence says "one of Germany, France".

### What the page shows

- Number: `+9` with `+6.1 %` next to it, and under it "157 in 2025-12, 148 in 2025-11" with the rows of each side. The sign is always there; no green or red, because a rise is not always good.
- One group: for each group two bars on one scale (the side in the accent colour, the base muted) and the difference in words next to them. The colours are never the only sign: each bar has its number, and a key names the sides.
- Table: value, compared with, change in percent and difference, with headers in the app language that name the sides.
- The line about a partial period and the line about the period before, in the app language.
- Builder: **Show as** gets a third choice, *Comparison*, with two lists, "This" and "Compared with", that work like the filters. The time grain goes away.
- One of the example questions compares the last two full months of a file that has a date and two of them.
- **A condition with a column and no value** is listed as missing ("a value for each condition") and the button waits, in filters, part and sides alike.

## Checks

- Both lists. The property test of M23 (an unknown word anywhere opens the builder) also runs over the answered lines of `ask_compare.tsv`.
- The figures of the table above equal plain Python in tests, and live.
- For each group, side and base equal the answer of the plain query with that side as a filter (property test on both samples, every aggregation).
- A pin with a comparison is the same query after saving, loading and a shared link; a malformed `compare` drops the pin.
- The new web app with the old API: typed comparisons open the builder as before (or give the wrong answers above); one made in the builder is refused with a sentence. This lasts until the owner deploys v0.20.0.

## Risks

- "Difference between Germany and France" can be meant without a sign. The sentence says which one is subtracted.
- `drop`, `change`, `evolution` or `bajo` could be the only word that makes a wrong reading pass. They count only with two sides, or with one period and a measure.
- In French `compare` is both the verb and part of `compare a` (comparé à). The longer phrase wins, as in every keyword.

## Sessions

- S1: query, executor, parser, API v0.20.0, held-out run (Tasks 1-3).
- S2: web (Tasks 4-5).
- S3: E2E, docs, merge (Task 6). STOP: the owner deploys Render v0.20.0. Then live checks (Task 7).

## Left to the builder

- The wording in Spanish and French, and how two bars and a difference fit at 390 px.
- How the parser finds the two sides, as long as the lists, the property test and the interfaces of the plan hold.
