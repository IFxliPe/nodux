# M24: Percentages in Ask (design)

Date: 2026-12-28. Decided by Claude under the owner rule (2026-12-14: decide, record the calls, report after). Status: approved by that rule.

## Why

"What percentage of respondents use the app?" is the first question people ask a survey, and the demo file of this app is a survey. Ask cannot answer it in any wording, and neither can the guided builder: it has counts, sums and averages, but no percentage. The visitor has to ask twice and divide by hand.

Measured on 2026-12-28 (v0.18.0): 152 questions about shares, written in three languages on the samples and the E2E files. 116 are plain. **None is answered**; all 152 open the builder, which leads nowhere. No figure is wrong: that is what M23 fixed.

| Question (survey and retail samples) | Today | Correct (plain Python on the CSV) |
|---|---|---|
| what share of respondents use the app | builder | 36.3 % (218 of 600) |
| percentage of women in Germany | builder | 47.9 % (35 of 73) |
| what percentage of women are in Germany | builder | 12.4 % (35 of 283) |
| subscription rate by country | builder | Mexico 63.0 %, Colombia 61.5 %, Spain 61.4 %, Germany 60.3 %, France 56.2 %, Canada 48.8 % |
| percentage of units by category | builder | Sports 26.8 %, Electronics 25.2 %, Home 24.8 %, Beauty 23.2 % |
| what percentage of orders are Electronics | builder | 39.8 % (159 of 400) |

The second and third rows are why this needs a design: the same words, another whole.

Candidates considered for M24:

| Candidate | Verdict |
|---|---|
| **Percentages in Ask** | Chosen. The most common survey question, on the page of step 3 of the README tour. |
| Links to joined tables | Few users. Stays a candidate. |
| First read of a big workbook on Render | The time is the free machine's, not the code's. Stays a candidate. |
| LCP of `/upload` (2.0 s, Lighthouse 95 with nothing to spare) | Real, but one point from the target is no fault yet. First candidate for M25. |

Success, over two lists in `backend/tests/fixtures/` (question, expected sentence or "builder"):

- `ask_shares.tsv` (106, 80 answerable): every line as expected.
- `ask_shares_heldout.tsv` (46, 36 answerable): written before the parser is touched and first run when it is finished. Target of that first run: **no wrong answer** and at least 26 of the 36 answered as expected. The first score is recorded, whatever it is. The author is the same, so real visitors will do worse.
- `ask_questions.tsv` and its held-out list: no wrong answer; only the four lines about shares change.

## Goals

1. A percentage is a kind of query that Python computes, with the two numbers it comes from.
2. Ask reads percentage questions in English, Spanish and French, and opens the builder when the whole is unclear.
3. The builder can make every percentage that Ask can.
4. Pins, saved dashboards and shared links keep a percentage a percentage.
5. The caption and the table headers of an answer speak the app language ("mean of monthly_spend" is English in Spanish and French today).
6. v0.19.0, docs, E2E, live checks.

## Non-goals

- Change over time ("growth", "percentage change"), percentage points, "vs", confidence intervals.
- Percentages of averages, medians, minimums or maximums.
- A percentage block on the Dashboard. The share block and the "Edit" of a pin cover it.
- "Percentage with a comment" (filled or empty cells). The profile page shows that already.
- A button to swap part and whole. The answer shows both numbers in words.

## Anti-goals

- A percentage without its whole. "47.9 %" alone is half an answer.
- More answers at the price of one wrong answer.
- A pin that turns into a plain count when it is loaded again.

## Approaches

- **A. One optional field in the query, `share` (chosen).** `share: {part: [filter, ...]}` on top of a count, a sum or a count of different values. With a part, it is the part of each group (or of all rows) that matches. Without a part, it is the part of the whole that each group is. One executor, one sentence, and old queries stay valid because the field is optional.
- **B. A new aggregation `percent`.** Shorter to write, but the part needs a place of its own anyway, and `percent` says nothing about what is counted (rows, units, orders). Rejected.
- **C. The web divides two answers.** No API change. It breaks the rule that Python computes every figure of Ask, costs two requests, and the sentence of the API would be about something else. Rejected.

## Rules

### What is computed

- **Subject**, what is added up: rows (`count`), the sum of a column (`sum`), or different values of a column (`distinct`, for orders).
- **Whole**, the 100 %: the subject over the rows that pass the filters. **Part**: the subject over those rows that also match `part`.
- With a part and groups, each group is its own whole: "percentage of women by country" is women out of the people of each country.
- With no part, the whole is all the groups together, also those the top 10 leaves out: "percentage of respondents by country" adds up to 100 % when every group shows.
- **Missing cells.** A row with no value in the column of the part (or of the group, with no part) is in neither number. The answer says how many: "38 rows without monthly_spend are left out." This is how surveys report ("of those who answered"). The Dashboard shows the missing rows as a group of their own instead, so the two differ when cells are missing; `docs/METRICS.md` says so.
- An empty whole gives no percentage ("—"), never 0 %.
- A sum with a negative value among the rows used has no percentage: 422 `invalid_share`, with a sentence in the app language.
- Percentages are computed from the unrounded numbers and shown with one decimal. Rounded percentages may add up to 99.9.

### Query and answer

- `AskQuery` and `QueryDraft` get `share: {part: [filter]} | null` (default `null`, at most 5 conditions).
- Checked before anything runs (`invalid_query`): the aggregation is `count`, `sum` or `distinct`; without a part there is exactly one group and no `distinct` (an order with two categories would count twice); a column of the part is not a group.
- `result.columns` is `[*groups, "part", "whole", "percentage"]`. **The percentage is the last column**, like the value of every other answer, so that an open tab with the old page shows the right number.
- `result.rows_used`: the rows of the 100 %. New `result.rows_missing`: the rows left out.
- Sort and limit work on the percentage. Time groups give a line; a period with no rows is a gap.
- The sentence: `Percentage of {rows | the sum of X | distinct values of X}[ where PART][, by G | , per month of D][, among rows where FILTERS][, top N]`. Examples: "Percentage of rows where gender is female, among rows where country is Germany"; "Percentage of the sum of quantity, by category, top 10".

### Reading the question

- **Share words:** `percentage, percent, pct, proportion, share, fraction, %` / `porcentaje, por ciento, proporcion` / `pourcentage, pour cent, proportion, part`. `rate, tasa, taux` only with a yes/no column ("subscription rate"). `breakdown, distribution, split` / `desglose, distribucion, reparto` / `repartition, ventilation` only with a group. A column or label of the file with that name wins ("market_share").
- **The subject** follows the share word: a rows word or nothing (rows), a column that can be added up (its sum), an identifier by its short name (its different values), or conditions ("women").
- A column can be added up here when M23 says so (quantity, units, sales, revenue, amount, profit) or when it is a spend, a budget, an income, a population or a cost. Prices, unit costs, rates, ratings and ages cannot: builder.
- "Total" inside a share changes nothing ("of total units"). Any other aggregation word opens the builder.
- **Verbs** split the question: what is before the verb is the whole, what is after it is the part. "What percentage of women **are** in Germany" is 35 of 283. English `is, are, was, were, who, that, come(s), came, live(s), use(s), used, have, has`; Spanish `es, son, fue, que, vive(n), viene(n), usa(n), tiene(n), esta(n)`; French `est, sont, qui, vit, vivent, habite(nt), vient, viennent, utilise(nt), ont` (`a` stays a filler: it is an article in English). A verb counts only after the subject. Outside a share these words are fillers when a label, a yes/no column or a comparison follows, so "how many people live in Germany" is answered too; elsewhere a new verb is an unknown word.
- **No verb, and the subject is a condition:** the first one (one column, "women or men" together) is the part, the others are the whole. "Percentage of women **in Germany**" is 35 of 73.
- **No verb, and the subject is rows, a sum or orders:** the condition is the part. "Percentage of respondents from Germany".
- **A period** is the whole when another condition is the part ("percentage of women in June 2026"). Alone it follows the rules above.
- Before the share word: a condition after "in" is the whole ("In Germany, what percentage are women"); one right before it is the part ("women percentage by country").
- **With a group:** with a part, the percentage inside each group. Without one, the split of the whole; a condition after the group is the whole ("by channel in Germany"). A condition between the subject and the group ("respondents from Germany by channel") has two readings: builder.
- **Ranks:** "which country has the highest share of women" and "top 3 countries by percentage of women" order the groups by the percentage.
- **At the end:** "respondents by country in percent" is a split. With conditions in the question: builder.
- The part of a question is always one column. Two of them ("are women in Germany", "subscribed women") have two readings: builder. So has a part on the column that groups.

### What the page shows

- Number: `47.9 %`, and under it "35 of the 73 rows". For a sum: "411 of 1,629 (sum of quantity)"; for different values: "159 of the 400 values of order_id".
- Bars: the percentage, and "75 / 122" next to it. A small group is easy to spot.
- Line: percentages on the axis and in the reading. Table: part, whole and percentage with headers in the app language.
- "Computed on N rows" stays; the line about the rows left out goes next to it.
- Builder: **Show as** *Value* or *Percentage*. With *Percentage*, the aggregations are count, sum and different values, and a second list of conditions, "The part", works like the filters. With no condition it needs a group, and says so.
- One of the example questions of a file is a percentage.

## Checks

- Both lists. The property test of M23 (an unknown word anywhere opens the builder) also runs over the answered lines of `ask_shares.tsv`.
- The six figures of the table above equal plain Python in tests, and live.
- For every category of the survey and retail samples with no missing cells, the split of the rows equals the share block of the Dashboard cube.
- A pin with a percentage is the same query after saving, loading and a shared link.
- The new web app with the old API: typed percentages still open the builder; a percentage made in the builder is refused with a sentence. This lasts until the owner deploys v0.19.0, as in M22.

## Risks

- "Percentage of women in Germany" can mean 12.4 % to some readers. The sentence, and "35 of the 73 rows", say which one it is.
- "Part" is also "piece" in French. It is a share word only in a question that works as a share; every other use opens the builder.
- New fillers could let a wrong reading through. They count only before a condition, and the lists of M23 run on every change.

## Sessions

- S1: query, executor, parser, API v0.19.0, held-out run (Tasks 1-3).
- S2: web (Tasks 4-5).
- S3: E2E, docs, merge (Task 6). STOP: the owner deploys Render v0.19.0. Then live checks (Task 7).

## Left to the builder

- The wording in Spanish and French, and how "75 / 122" fits at 390 px.
- How the parser keeps the parts of a share apart, as long as the lists, the property test and the interfaces of the plan hold.

## Calls made while building (2026-12-28 and 2026-12-29)

Query and figures:

- A row with no value in a grouping column is left out of a grouped percentage too, and counted in the line about rows left out.
- Figures are rounded to 4 decimals like every figure of Ask; the order and the division use the unrounded numbers.
- A query with no percentage is sent without the field `share`, because an API older than v0.19.0 refuses even an empty one.

Reading a question:

- After "women", the whole needs "in", "where", "among" or "for" (and their Spanish and French forms), a period, or an excluding word. "Women from Germany", "women over 40" and "women with nps over 8" open the builder, since they have two readings. Cost: one click.
- A label that is also a share word or a new verb opens the builder. The design says the file's name wins; that holds for columns only. "USA" is the country when the file has it.
- "Average share" and "average rate" name a column (`market_share`); without an averaging word they are share words.
- "Breakdown of women by country" is where the women are: conditions belong to the whole.
- 135 odd wordings read by hand gave 6 wrong or doubtful readings, fixed as rules with tests (women between two ages; "percentage of spend over 50"; "de la part des femmes"; a rank with "in"; "is there"; "women who responded in Germany").
- "how many men use the app", in the held-out list of M23 as a question for the builder, now gets the count it asks for.
- A name with a typing error must share the first letter of each word with the column. Found in the final review: "unsubscribed rate by country" was answered with the subscribed, an error that had been live since M11, also outside percentages. Cost: an error in the first letter opens the builder.

Web:

- The percentage example takes the place of "how many rows by ...", since the Dashboard shows counts everywhere.
- The builder names what is missing in each case, also a condition of the part with a column and no value (found in the final review: it was dropped, and another percentage came out).
- The two lists of conditions have different accessible names. Bars keep one width for the value and one for the two numbers, so their tracks are equally long.
- The table under a drill on the Dashboard had English headers in every language; it got the same fix.

Score: the 106 questions used as tests are all right. The held-out list gave 44 of 46 on its first run with none wrong (target 26 and 0 wrong). The two that opened the builder were left alone. The same author wrote the list and the parser, so expect less from real visitors.

Left for later: a filter with a column and no value is still dropped without a word (the title shows what was computed); "nps is 10" or "nps 9 or 10" as a part opens the builder; the text of a "between" filter is English in Spanish and French.

Live v0.19.0: every figure checked equals plain Python; see `docs/DEPLOYMENT.md`, "M24 release checks".
