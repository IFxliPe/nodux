# M25 Comparisons In Ask Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ask and its builder compare two periods or two groups in English, Spanish and French, and show both values, the difference and, for what adds up, the change in percent.

**Architecture:** `AskQuery` gains one optional field, `compare`, with the conditions of each side; the executor runs the aggregation of today twice and subtracts. The rule parser learns words that sit between two sides and words of change, and finds the two sides. The web keeps "the last column is the value", so pins, links and the answer card need the field, a format and one new chart.

**Tech Stack:** FastAPI, Pydantic, pandas; Next.js 16, React 19, Vitest (node, no jsdom), Playwright + axe. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-29-m25-comparisons-design.md` (word lists and every rule are in its "Rules").

**Branch:** `feat/m25-comparisons`. Sessions: S1 = Tasks 1-3, S2 = Tasks 4-5, S3 = Task 6, STOP for the owner's Render deploy, Task 7. Native execution (owner rule). Ledger: `.superpowers/sdd/2026-12-29-m25-comparisons/progress.md`.

## Global Constraints

- **Do not open `backend/tests/fixtures/ask_compare_heldout.tsv` before Task 3 step 5.** Exclude it when you grep the fixtures folder.
- `ask_compare.tsv`, `ask_shares.tsv` and `ask_questions.tsv` hold the decisions. A line changes only with a ruling in the ledger that says why the expected sentence was wrong. Line 23 of `ask_questions.tsv` ("compare satisfaction between Germany and France") changes in Task 2 to "Average of satisfaction: country is Germany compared with country is France".
- A query without `compare` gives the same answer, sentence and JSON as v0.19.0, plus `compare: null` and `compared: null`. `packs.json`, the typing golden and `landing-facts.json` do not change.
- The web sends `compare` only when the query has one: an API older than v0.20.0 refuses unknown fields, even `null`.
- When two readings are possible, the builder opens. Python computes every figure. Nothing from the user is evaluated.
- `app_version` 0.20.0 (Task 3). Copy in en/es/fr, docs in English. Read `frontend/AGENTS.md` before writing Next.js code.
- Checks: `bash .superpowers/tools/pytest-parallel.sh` (`COV=1` adds coverage, floor 90), `bash .superpowers/tools/web-check.sh` (never next to a build); score with `.venv/Scripts/python.exe ../.superpowers/tools/check-ask.py ask_compare.tsv -v` from `backend/`; E2E build with `NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:8100`, `e2e-api.sh` up, `WORKERS=3 e2e-some.sh <filters>`; Lighthouse only with `node .superpowers/tools/lighthouse-clean.cjs <url>`, "injected" must be 0. Never a bare `python` in Git Bash: it hangs.

## Review Focus

1. A side with no rows (a period between two others with no data, or an explorer filter that removes one group): the answer names the empty side and shows no difference, never "−100 %" and never a crash. Test: Task 1 `test_a_side_with_no_rows`.
2. A pin with a comparison loaded by `readQuery` (`lib/dashboard/storage.ts`), which rebuilds the query field by field and would drop `compare`: the pin would show one figure over all rows. Test: Task 4 `keeps the comparison of a pin`.
3. The same words with the sides in the other order ("November vs December", "December vs November"): with periods the later one is always the side, so the sign means the same. Test: Task 2 `test_periods_in_date_order`.
4. A file with a column or label that is one of the new words (`growth`, `Change`, a label `Drop`): the file's own name wins, or the builder opens. Test: Task 2 `test_file_names_win_over_comparison_words`.
5. A negative or zero base ("profit −50 → 20"): the difference is right and there is no percent. Test: Task 1 `test_no_percent_without_a_positive_base`.

---

### Task 1: The query compares two sides

**Files:**
- Modify: `backend/app/schemas/ask.py`, `backend/app/services/ask_query.py`
- Create: `backend/app/services/ask_compare.py` (executor and partial periods; `ask_query.py` is long enough), `backend/tests/test_ask_compare.py`

**Interfaces:**
- Produces:
  - `class Compare(BaseModel)`: `side: list[FilterClause]`, `base: list[FilterClause]`, default empty, at most `MAX_PART` each, extra forbidden.
  - `AskQuery.compare: Compare | None = None`; `QueryDraft.compare: Compare | None = None`, carried by `to_query` and `from_query`.
  - `class PartialPeriod(BaseModel)`: `which: Literal["side", "base"]`, `first: str`, `last: str` (days, the file's own first and last date).
  - `class Compared(BaseModel)`: `side_rows: int`, `base_rows: int`, `partial: list[PartialPeriod] = []`; `QueryResult.compared: Compared | None = None`.
  - `ask_compare.execute_compare(typed: TypedTable, query: AskQuery) -> tuple[QueryResult, ChartHint]`, called by `execute_query`. Helpers that both files need stay in `ask_query.py`; import inside the function if the import would be circular.
  - `COMPARE_COLUMNS = ("value", "base", "percent", "difference")`; hints `number` and `table`.

- [ ] **Step 1: Failing tests** in `test_ask_compare.py`, on the survey and retail samples (`tests.pack_helpers`), each figure also computed in the test with `csv` and plain Python:
  - `test_two_periods`: sum of `quantity`, side `order_date eq 2025-12`, base `eq 2025-11` → rows `[[157, 148, 6.0811, 9]]`, columns `["value", "base", "percent", "difference"]`, hint `number`.
  - `test_two_groups_of_an_average`: `nps`, female and male → `[[6.3074, 6.2698, None, 0.0376]]`, `compared.side_rows` 283, `base_rows` 278, `rows_used` 561.
  - `test_distinct_orders`: `order_id` → `33, 41, -19.5122, -8`.
  - `test_by_group`: `quantity` by category for the two months → order Sports (+23), Beauty (−4), Electronics (−4), Home (−6), hint `table`; `sort asc` → Home first; `limit 2` → two rows.
  - `test_a_group_on_one_side_only`: a small table; `sum` and `count` give 0 for the absent side, `mean` gives `None` for it and for the difference, and that group is last in both orders.
  - `test_a_side_with_no_rows`: base with no rows, `sum`, `count` and `mean`: `percent` and `difference` are `None`, `base_rows` 0; both sides empty → no crash.
  - `test_no_percent_without_a_positive_base`: a base of −50, a base of 0 → `percent` `None`, `difference` right.
  - `test_partial_period`: dates 2026-01-01 to 2026-03-10, March against February → one entry `side, 2026-01-01, 2026-03-10`; the survey's October (ends on the 30th) → none; a label side → none; a column of years → none; the dates come from the whole file, not from the filtered rows.
  - `test_equals_the_plain_query`: for `count, sum, mean, median, min, max, distinct` and every category column of both samples, side and base of each group equal `execute_query` with that side as a filter (limit 50).
  - `test_compare_rules` → `invalid_query`: with `share`; with two groups; with a `time_grain`; conditions on two columns; the column also grouped or filtered; equal sides; an empty side. Six conditions → a validation error.
  - `test_sentences`: "Sum of quantity: order_date is 2025-12 compared with order_date is 2025-11"; with a group, a filter ("among rows where"), `bottom 10` and a quarter (`between`).
- [ ] **Step 2: Run them.** `.venv/Scripts/python.exe -m pytest -q tests/test_ask_compare.py` → all fail (`compare` is an extra field).
- [ ] **Step 3: Schemas**, then the checks in `check_query` and the sentence in `describe_query`, as in the spec.
- [ ] **Step 4: Executor.** `apply_filters` with the filters, then with each side; run the aggregation of today on both; join the groups of both sides. Round only the cells, after the difference, the percent and the order.
- [ ] **Step 5: Partial periods.** The first and last day of a side's clauses come from the readers of `services/filters.py` (a value `YYYY`, `YYYY-MM` or a day already means all its days there). Partial when the days outside the file's own dates are at least 10 % of the days of the period.
- [ ] **Step 6: Run** `tests/test_ask_compare.py tests/test_ask_share.py tests/test_ask_query.py tests/test_query_api.py` → pass. Tests that compare a whole JSON answer gain the two new fields and nothing else.
- [ ] **Step 7: Commit** `feat(api): Ask queries can compare two sides`.

### Task 2: Reading two sides

**Files:**
- Create: `backend/app/services/ask_sides.py` (class `CompareReader`, a mixin of the assembler like `ShareReader`)
- Modify: `backend/app/services/{ask_words,ask_time,ask_parser}.py`, `backend/tests/test_ask_parser.py`, `backend/tests/test_ask_questions.py`, `backend/tests/fixtures/ask_questions.tsv` (line 23)

**Interfaces:**
- Consumes: `Compare`, `QueryDraft.compare`, `check_query` (Task 1).
- Produces:
  - Roles in `KEYWORD_TABLE`: `versus` (no argument), `compare` (no argument) and `change` with argument `up`, `down` or `both`. All three join `YIELDS_TO_LABELS`; `versus` leads to a date, so that "2025 vs 2024" reads the second year. `compare`, `compara` leave the fillers.
  - `CompareReader._read_compare() -> bool`: true when the question is a comparison; the assembler then skips `_highest`, `_leftovers` rules that contradict it, and puts the two sides in `self.compare`.
  - `ask_time.period_before(period: Period) -> Period`: "2025-12" → "2025-11", "2025-01" → "2024-12", a quarter → the quarter before, a year, a day.
  - `ReadAs.code` gains `"previous"`, `words` the period asked and `value` the one before (`2025-11`, or `2025-07 to 2025-09`).
  - `AskColumn.periods: frozenset[str]`: the years or months a column with `finest` other than `day` has; empty otherwise.
  - The draft carries `compare` also when the builder opens, with the sides that were understood.

- [ ] **Step 1: Failing list tests** in `test_ask_questions.py`: `COMPARISONS = read_list("ask_compare.tsv")`, added to `test_no_wrong_answer` and to the property test; `test_every_comparison` runs over the lines whose expected sentence has no ` by `; Task 3 takes that condition away. Change line 23 of `ask_questions.tsv`.
- [ ] **Step 2: Failing unit tests** in `test_ask_parser.py`:
  - `test_periods_in_date_order`: four orders of "November" and "December 2025" with `vs`, `from ... to`, `between ... and`, `compare` → the same query.
  - `test_first_named_group_is_the_side`: "Germany vs France", "France vs Germany"; `subscribed vs not subscribed`.
  - `test_period_before`: month, January, quarter, Q1, year, day; "how much did quantity grow in January 2025" → builder (the file starts there); "lifeExp growth in 2007" → builder (`periods` has no 2006).
  - `test_other_conditions_are_filters`: a label next to two periods, a period next to two labels, a yes/no word next to either.
  - `test_file_names_win_over_comparison_words`: a number column `growth` in "average growth by region" → its mean; a category column `Change` → grouped; a label `Drop`.
  - `test_words_outside_comparisons`: "compare satisfaction by country" as today; "drop", "vs" and "change" with no side → builder with `compare` in the draft; "satisfaction between Germany and France" with no comparison word → grouped by country, as today.
  - `test_no_growth_of_an_average_in_percent`: "percentage change in satisfaction from May to June 2026" → builder; the same with `quantity` → answered.
- [ ] **Step 3: Implement.** Conditions go through the handlers of today, which already know dates, labels and yes/no columns; two of them on one column are the sides. A `TimeRange` or a "between" in a question with a change or compare word is its two ends, not a filter.
- [ ] **Step 4: Run** the parser test files, `test_query_api.py` and `test_landing_facts.py` → pass, 0 wrong in the three lists. Write the score of `ask_compare.tsv` in the ledger.
- [ ] **Step 5: Commit** `feat(api): Ask reads comparisons of two sides`.

### Task 3: Groups, ranks, and v0.20.0

**Files:**
- Modify: `backend/app/services/{ask_sides,ask_parser}.py`, `backend/app/core/config.py` (version), `backend/tests/{test_ask_parser,test_ask_questions,test_query_api}.py`, `docs/ASK.md`

**Interfaces:**
- Consumes: Task 2.
- Produces: `POST /datasets/query` answers and drafts with `compare`, `result.compared`; `app_version` 0.20.0.

- [ ] **Step 1: Failing unit tests:**
  - `test_comparison_by_group`: "by category", "in each category", in the three languages; a group on the column of the sides → builder.
  - `test_ranks_of_changes`: "which category grew the most in quantity ...", "fell the most", "top 3 products by quantity growth ...", in the three languages; without a measure → builder.
  - `test_three_labels_are_groups`: "compare Germany, France and Spain by satisfaction".
  - `test_two_things_to_measure`: "quantity and orders by category" → builder; "quantity by category and region" as today.
- [ ] **Step 2: Implement** until `test_every_comparison` passes over all 92 lines of `ask_compare.tsv`.
- [ ] **Step 3: API tests** in `test_query_api.py`: a question and a query with a comparison give the same result; explorer filters apply to both sides; a table token works; a `needs_builder` answer keeps `draft.compare`.
- [ ] **Step 4: Docs.** `docs/ASK.md`: query format, "Comparisons" (what is computed, percent, partial periods), keywords, examples (its table is a test), checks.
- [ ] **Step 5: Held-out list, once.** `check-ask.py ask_compare_heldout.tsv -v`; paste the first score in the ledger before changing anything. A wrong answer is fixed as a rule with its own test; a question that only opens the builder is not fixed by adding its word. Then write 40 new questions of odd wordings (not in any list), read every answer, and treat wrong ones the same way. Add `test_compare_heldout_no_wrong_answer`.
- [ ] **Step 6:** Speed: 20 comparisons on the Messy sample, parse median under 50 ms. `COV=1 bash .superpowers/tools/pytest-parallel.sh` and pip-audit → clean.
- [ ] **Step 7: Commit** `feat(api): Ask compares by group and ranks changes; v0.20.0`, push the branch.

### Task 4: The web keeps and names comparisons

**Files:**
- Modify: `frontend/src/lib/api/askTypes.ts`, `frontend/src/lib/ask/{builder,describe,examples}.ts`, `frontend/src/lib/dashboard/{storage,customBlocks}.ts`, `frontend/src/lib/i18n/app/{en,es,fr}.ts`, and their tests

**Interfaces:**
- Produces:
  - `interface Compare { side: FilterClause[]; base: FilterClause[] }`; `AskQuery.compare?`, `QueryDraft.compare?: Compare | null`; `QueryResult.compared?: { side_rows: number; base_rows: number; partial: { which: "side" | "base"; first: string; last: string }[] } | null`.
  - `describe.ts`: `isCompare(query): boolean`; `sideName(clauses, t, locale): string` ("Germany"; "December 2025"; a quarter as its two months; a yes/no value with its column); `signed(value: number | null, locale): string` ("+9", "−8", "0", "—"); `comparedLine(row, response, t, locale): string`; `partialLines(response, t, locale): string[]`; `answerHeaders` names the sides.
  - `builder.ts`: `type ShowAs = "value" | "share" | "compare"`; `showAs(state): ShowAs`; `setShowAs(state, ShowAs): BuilderState` (replaces `asShare`; a comparison drops the time grain, a date group and a second group). `toQuery` returns the missing item `"a value for each condition"` for a condition with a column and no value in the filters, the part or a side, and `"both sides"` for an empty side. A row with no column is still ignored.
  - Dictionary keys for the builder, the headers, the partial line, the line `previous`, the empty side and the two missing items.

- [ ] **Step 1: Failing tests:**
  - `storage.test.ts`: `keeps the comparison of a pin` (save, load, and a shared link through `encodeView`/`decodeView`); a malformed `compare` drops the pin; `forgetColumn` drops a pin whose side uses the column.
  - `customBlocks.test.ts`: `queryToBlock` is `null` for a comparison.
  - `describe.test.ts`: the English sentence equals the backend's for each form of Task 1 `test_sentences`, and es/fr read well; `signed(-8, "fr")`; `partialLines`; an answer from an older API or an older pin (no `compared`) has none.
  - `builder.test.ts`: a draft with a comparison survives `fromDraft` and `toQuery`; `setShowAs` in the six directions; `a filter with a column and no value is missing, not dropped`; a query with no comparison has no `compare` key.
  - `examples.test.ts`: a file with two full months gets a comparison of the last two, per language, checked against the real parser as the file already does; a file with less than two full months gets none. The example takes the place of `sumPerMonth`.
- [ ] **Step 2: Implement.** `bash .superpowers/tools/web-check.sh` → clean.
- [ ] **Step 3: Commit** `feat(web): comparisons in Ask queries, pins and links`.

### Task 5: The web shows and builds comparisons

**Files:**
- Create: `frontend/src/components/explorer/ask/CompareBars.tsx`
- Modify: `frontend/src/components/explorer/ask/{AnswerCard,QueryBuilder,ReadAsList}.tsx`, dictionaries

**Interfaces:**
- Consumes: everything Task 4 produces.
- Produces: `CompareBars({ groups: { label: string; value: number | null; base: number | null; difference: string; percent: string | null }[], sideName: string, baseName: string, format })`.

- [ ] **Step 1: Answer card.** Number, bars, table and lines as in "What the page shows". `CompareBars` shares one scale from zero over both sides; with a negative value among them the card shows the table alone. The conditions of the sides are not chips: the title and the key name them. `data-testid="ask-number"` holds the signed difference and `ask-compare` the line under it.
- [ ] **Step 2: Builder.** "Show as" with three choices; two `FilterRows` (max 5 rows each) under *Comparison*; the missing items, also the new one for filters.
- [ ] **Step 3: Look at it** with a Playwright script on the E2E build, 1440 dark en and 390 light es: units December against November; the same by category; women against men; a comparison from an empty builder; a filter with no value; a file whose last month is partial; the pin of a comparison after a reload. No sideways scroll, axe 0 serious, 0 console errors.
- [ ] **Step 4:** `web-check.sh`, then the build → clean. Commit `feat(web): Ask shows and builds comparisons`, push.

### Task 6: E2E, docs, review, merge

**Files:**
- Modify: `frontend/e2e/{ask,i18n,share}.spec.ts`, `docs/{METRICS,QA,DEPLOYMENT,CASE_STUDY}.md`, `README.md`, `ROADMAP.md`, `ARCHITECTURE.md`

- [ ] **Step 1: E2E**, desktop and mobile: (a) "compare nps of women and men" → both means and the difference counted from the CSV in the test; (b) retail, "quantity by category in December 2025 vs November 2025" → Sports first, `+23`; (c) the same question in Spanish: headers and lines in Spanish; (d) "quantity growth by month" opens the builder as a comparison with no figure; (e) a comparison from the empty builder, and the button that waits for a filter's value; (f) a pinned comparison after a reload and through a shared link; (g) axe in both themes on an answer with bars.
- [ ] **Step 2: Docs.** METRICS: comparisons, percent, partial periods. CASE_STUDY: "Limits" (growth by month, percentages of percentages) and, under what went wrong, the average that mixed both sides. DEPLOYMENT: "M25 release checks", unticked. The others: numbers of tests, v0.20.0, M25.
- [ ] **Step 3: Final review.** Self-review against the spec and the Review Focus, recorded in the ledger. Important findings: test first, then the fix.
- [ ] **Step 4: All checks:** pytest with coverage, web-check, build, npm audit, pip-audit, full E2E alone (`--workers=3`), Lighthouse mobile of the local `/upload` 3 times.
- [ ] **Step 5: Merge** fast-forward to `main`, push, delete the branch, CI green. Check the live web with the old API: samples open, Ask answers, "quantity in December 2025 vs November 2025" opens the builder, README link 73 rows, 0 console errors.
- [ ] **STOP:** the owner deploys Render (`nexus-bi-api`); health must say `0.20.0`.

### Task 7: Live checks

- [ ] **Step 1:** Health `0.20.0`. The API allows 30 requests a minute: one script run per minute.
- [ ] **Step 2:** `/query` for the six questions of the spec table = plain Python (`check-m25-api.py`, based on `check-m24-api.py`), with 8 timed runs of a comparison with a token, median recorded.
- [ ] **Step 3:** Browser, en 1440 and es 390 (`check-m25-live.cjs`): two of them, one from the builder, a pin after a reload, footer v0.20.0, README link 73 rows, 0 console errors.
- [ ] **Step 4:** `lighthouse-clean.cjs` on the live `/upload`, 3 runs: median at least 95, "injected" 0.
- [ ] **Step 5:** Tick the checks, add "M25 timings", move the rulings to the end of the spec, delete the ledger, ROADMAP "Done", CLAUDE.md "M25 DONE". Commit and push.
