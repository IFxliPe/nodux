# M24 Percentages In Ask Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ask and its builder answer percentage questions in English, Spanish and French, and always show the two numbers behind the percentage.

**Architecture:** `AskQuery` gains one optional field, `share`, computed by the executor of today with a second, narrower selection. The rule parser learns share words and verbs and puts each condition in the part or in the whole. The web keeps "the last column is the value", so the answer card, pins and links need the field, a format and two lines of text.

**Tech Stack:** FastAPI, Pydantic, pandas; Next.js 16, React 19, Vitest (node, no jsdom), Playwright + axe. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-28-m24-percentages-design.md` (word lists and every rule are in its "Rules").

**Branch:** `feat/m24-percentages`. Sessions: S1 = Tasks 1-3, S2 = Tasks 4-5, S3 = Task 6, STOP for the owner's Render deploy, Task 7. Native execution (owner rule). Ledger: `.superpowers/sdd/2026-12-28-m24-percentages/progress.md`.

## Global Constraints

- **Do not open `backend/tests/fixtures/ask_shares_heldout.tsv` before Task 3 step 5.** Exclude it when you grep the fixtures folder.
- `ask_shares.tsv` and `ask_questions.tsv` hold the decisions. A line changes only with a ruling in the ledger that says why the expected sentence was wrong. The four share lines of `ask_questions.tsv` (44, 45, 69, 77) change in Task 2 or 3 to the sentence the same question has in `ask_shares.tsv` (45: "Percentage of rows where channel is app").
- A query without `share` gives the same answer, sentence and JSON as v0.18.0, plus `share: null` and `rows_missing: 0`. `packs.json`, the typing golden and `landing-facts.json` do not change before Task 7.
- When two readings are possible, the builder opens. Python computes every figure. Nothing from the user is evaluated.
- `app_version` 0.19.0 (Task 3). Copy in en/es/fr, docs in English. Read `frontend/AGENTS.md` before writing Next.js code.
- Checks: `bash .superpowers/tools/pytest-parallel.sh` (`COV=1` adds coverage, floor 90), `bash .superpowers/tools/web-check.sh` (never next to a build); score with `.venv/Scripts/python.exe ../.superpowers/tools/check-ask.py ask_shares.tsv -v` from `backend/`; E2E build with `NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:8100`, `e2e-api.sh` up, `WORKERS=3 e2e-some.sh <filters>`. Never a bare `python` in Git Bash: it hangs.

## Review Focus

1. A pin with a percentage loaded by `readQuery` (`lib/dashboard/storage.ts`), which rebuilds the query field by field and would drop `share`: the pin would show a count under a percentage question. Test: Task 4 `keeps the share of a pin`; a pin whose `share` is malformed is dropped, not loaded without it.
2. Missing cells in the part's column, in the group's column, and in both. Test: Task 1 `test_missing_cells_are_in_neither_number`.
3. A group or a period with an empty whole, a selection with no rows, and a sum of zero: "—" or "no rows", never 0 %, never a crash. Test: Task 1 `test_empty_whole`.
4. A file with a column or label that is a share word or a new verb (`market_share`, `Part`, a label `Use`): the file's own name wins. Test: Task 2 `test_file_names_win_over_share_words`.
5. The part and a filter on the same column ("percentage of Canada in Germany"): builder. Test: Task 2 `test_part_and_whole_on_one_column`.

---

### Task 1: The query computes percentages

**Files:**
- Modify: `backend/app/schemas/ask.py`, `backend/app/services/ask_query.py`
- Create: `backend/tests/test_ask_share.py`

**Interfaces:**
- Produces:
  - `class Share(BaseModel)`: `part: list[FilterClause]`, default empty, at most `MAX_PART = 5`, extra forbidden.
  - `AskQuery.share: Share | None = None`; `QueryDraft.share: Share | None = None`, carried by `to_query` and `from_query`.
  - `QueryResult.rows_missing: int = 0`.
  - `SHARE_AGGS = frozenset({"count", "sum", "distinct"})` in `ask_query.py`; `execute_query` and `describe_query` keep their signatures.
  - Error code `invalid_share` (422), message `A percentage of {column} needs values of zero or more; this file has negative ones.`

- [ ] **Step 1: Failing tests** in `test_ask_share.py`, on the survey and retail samples (`tests.pack_helpers`), each figure also computed in the test with `csv` and plain Python:
  - `test_part_of_the_rows`: part `channel eq app` → rows `[[218, 600, 36.3333…]]`, columns `["part", "whole", "percentage"]`, hint `number`, `rows_used` 600.
  - `test_part_among_filtered_rows`: part women, filter Germany → `35, 73`; swapped → `35, 283`.
  - `test_part_by_group`: subscribed by country → six rows, first `["Mexico", 34, 54, …]`, last `["Canada", 20, 41, …]`; `sort asc, limit 2` → Canada, France.
  - `test_part_by_two_groups` → hint `table`; `test_part_per_month` → hint `line`, one row per period.
  - `test_split_of_the_rows`: by country → parts 178, 132, 122, 73, 54, 41 of 600; with `limit 2` the whole is still 600.
  - `test_split_of_a_sum`: `quantity` by category → Sports 436, Electronics 411, Home 404, Beauty 378 of 1629.
  - `test_part_of_distinct_orders`: 159 of 400.
  - `test_missing_cells_are_in_neither_number`: part `monthly_spend gt 30` → whole 562, `rows_missing` 38; a small typed table with a missing group and a missing part value covers the split and the grouped part.
  - `test_empty_whole`: a filter that leaves no rows → `[[0, 0, None]]` without a group, no rows with one; a period without rows → `None`; a sum of zero → `None`.
  - `test_negative_sum_is_refused` → 422 `invalid_share`; negatives outside the filtered rows do not matter.
  - `test_share_rules`: `mean` with a share, a split with no group, with two groups or with `distinct`, and a part on a grouping column → `invalid_query`; six conditions → a validation error.
  - `test_sentences`: the examples of the spec, a part by country, a part per month, a split with a filter and `bottom 3`.
  - `test_split_equals_the_dashboard`: for each category column without missing cells of both samples, the parts equal the row counts of the cube (`build_pack`).
- [ ] **Step 2: Run them.** `.venv/Scripts/python.exe -m pytest -q tests/test_ask_share.py` → all fail (`share` is an extra field).
- [ ] **Step 3: Schemas.** As in Interfaces.
- [ ] **Step 4: `check_query` and `describe_query`.** The rules and the sentence of the spec.
- [ ] **Step 5: Executor.** Filter, drop the rows with a missing part column (or group column for a split) and count them, then run the aggregation of today twice over the same groups: all rows and the rows that match the part (`apply_filters`). A group absent from the second one has part 0. `percentage = 100 * part / whole`, `None` when the whole is 0.
- [ ] **Step 6: Run** `tests/test_ask_share.py tests/test_ask_query.py tests/test_query_api.py` → pass. Tests of today that compare a whole JSON answer gain the two new fields and nothing else.
- [ ] **Step 7: Commit** `feat(api): Ask queries can be percentages`.

### Task 2: Reading a part and a whole

**Files:**
- Modify: `backend/app/services/ask_words.py`, `backend/app/services/ask_names.py`, `backend/app/services/ask_parser.py`, `backend/tests/test_ask_parser.py`, `backend/tests/test_ask_questions.py`, `backend/tests/fixtures/ask_questions.tsv`

**Interfaces:**
- Consumes: `Share`, `QueryDraft.share`, `check_query` (Task 1).
- Produces:
  - Roles `share` (arg `part`, `rate` or `split`) and `verb` in `KEYWORD_TABLE`; both in `YIELDS_TO_LABELS`. `is, are, es, son, est, sont, que, qui` and the others of the spec move from `stop`/`filler` to `verb`; `have, has, tiene, ont` too.
  - `ask_names.can_be_shared(name: str) -> bool`.
  - `_tokens` turns a `%` that is not after a number into the share word `percent` (today an unknown word).
  - The assembler reports `share` in the draft also when the builder opens, so that the builder starts as a percentage.

- [ ] **Step 1: Failing list tests** in `test_ask_questions.py`: `SHARES = read_list("ask_shares.tsv")`; `test_no_wrong_share` and, with `test_shares_as_expected` marked `xfail(strict=True)` until Task 3, every line as expected. The property test (`zorgly` at every position) also runs over the answered lines of `SHARES`.
- [ ] **Step 2: Failing unit tests** in `test_ask_parser.py`:
  - `test_part_and_whole`: the lines of the spec table and of "Reading the question" without a group, in the three languages (part and filters compared, not only the sentence).
  - `test_verbs_outside_shares`: "how many people live in Germany" → rows where country is Germany; "average nps of people who use the app" → mean with a filter; "what is the average nps" → as today; "average nps live" and "how many people use" → builder.
  - `test_file_names_win_over_share_words`: a number column `market_share` in "average market share" → its mean; a category column `Part` in "average nps by part" → grouped; a label `Use`.
  - `test_part_and_whole_on_one_column`: "percentage of Canada in Germany" → builder.
  - `test_not_a_share`: "average percentage of women", "percentage of nps", "percentage", "percentage of women vs men", "50 percent of women", "response rate by country" → builder.
  - `test_what_can_be_shared`: `monthly_spend`, `Budget mensuel`, `quantity`, `Sales`, `total_cost`, `population` yes; `unit_cost`, `unit_price`, `nps`, `age`, `discount_rate`, `lifeExp` no.
- [ ] **Step 3: Implement.** A share question assembles its conditions with the handlers of today, then each filter goes to the part or stays, from the position of its item against the share word, the subject and the first verb after it. Conditions made of several clauses on one column ("not in Canada and Mexico") move together.
- [ ] **Step 4: Run** the four test files of the parser, `test_query_api.py` and `test_landing_facts.py` → pass, 0 wrong in both lists. Score `ask_shares.tsv` and write it in the ledger.
- [ ] **Step 5: Commit** `feat(api): Ask reads percentages`.

### Task 3: Groups, ranks, splits, and v0.19.0

**Files:**
- Modify: `backend/app/services/ask_parser.py`, `backend/app/core/config.py` (version), `backend/tests/test_ask_parser.py`, `backend/tests/test_ask_questions.py`, `backend/tests/test_query_api.py`, `docs/ASK.md`

**Interfaces:**
- Consumes: the roles and the part of Task 2.
- Produces: `POST /datasets/query` answers and drafts with `share`, `result.rows_missing`; `app_version` 0.19.0.

- [ ] **Step 1: Failing unit tests:**
  - `test_share_by_group`: "percentage of women by country", "in each country", "women percentage by country", "by month", two groups.
  - `test_split`: "percentage of respondents by country", "breakdown of ...", "respondents by country in percent", "percentage of units by category", "share of responses per month".
  - `test_condition_after_the_group_is_the_whole`: "percentage of respondents by channel in Germany"; before the group → builder.
  - `test_ranks_of_shares`: highest, lowest, `top 3 ... by percentage of ...`, in the three languages.
  - `test_shares_with_two_readings`: every `builder` line of the list, and the part on the grouping column.
- [ ] **Step 2: Implement** until `ask_shares.tsv` is 106 of 106; remove the `xfail`; update the four lines of `ask_questions.tsv`.
- [ ] **Step 3: API tests** in `test_query_api.py`: a question and a query with a share give the same result; explorer filters are part of the whole; a table token works; a negative sum gives `invalid_share`; a `needs_builder` answer keeps `draft.share`.
- [ ] **Step 4: Docs.** `docs/ASK.md`: query format, percentages (what is computed, missing cells), keywords, "From words to a query", examples (its table is a test), checks. The sentence in "When a question is answered" that names "percentage" as unknown changes.
- [ ] **Step 5: Held-out list, once.** `check-ask.py ask_shares_heldout.tsv -v`; paste the first score in the ledger before changing anything. A wrong answer is fixed as a rule with its own test; a question that only opens the builder is not fixed by adding its word. Then write 40 new questions of odd wordings (not in any list), read every answer, and treat wrong ones the same way. Add `test_no_wrong_share_heldout`.
- [ ] **Step 6:** Speed: 20 share questions on the Messy sample, median under 50 ms. `COV=1 bash .superpowers/tools/pytest-parallel.sh`, pip-audit → clean.
- [ ] **Step 7: Commit** `feat(api): Ask splits a whole and ranks percentages; v0.19.0`, push the branch.

### Task 4: The web keeps and names percentages

**Files:**
- Modify: `frontend/src/lib/api/askTypes.ts`, `frontend/src/lib/ask/{builder,describe,examples}.ts`, `frontend/src/lib/dashboard/{storage,customBlocks}.ts`, `frontend/src/lib/i18n/app/{en,es,fr}.ts`, and their tests

**Interfaces:**
- Produces:
  - `interface Share { part: FilterClause[] }`; `AskQuery.share?: Share | null`, `QueryDraft.share?: Share | null`, `QueryResult.rows_missing?: number` (absent from an older API or an older pin).
  - `describe.ts`: `isShare(query: AskQuery | null): boolean`; `valueText(value: number | null, query, locale): string` (`formatPct` for a share, `formatNumber` with 2 decimals otherwise); `shareOf(row, query, t, locale): string` ("35 of the 73 rows"); `headers(result, query, t): string[]`; `valueName(query, t): string` ("Average of monthly_spend" in the app language).
  - `builder.ts`: `emptyBuilder()` has `share: null`; `aggsFor(column, asShare: boolean)`; `toQuery` returns `missing: ["a group or a part"]` for a share with neither.
  - `errors.invalid_share` in the three dictionaries.

- [ ] **Step 1: Failing tests:**
  - `storage.test.ts`: `keeps the share of a pin` (save, load, `toStored`/`readState`, and a shared link through `encodeView`/`decodeView`); a malformed `share` drops the pin; a pin without `share` loads as today; `forgetColumn` drops a pin whose part uses the column.
  - `customBlocks.test.ts`: `queryToBlock` is `null` for a share.
  - `describe.test.ts`: the English sentence equals the backend's for each form of Task 1 `test_sentences`, and es/fr read well; `shareOf` for rows, a sum and different values; `valueText(47.945, share, "es")` → `47,9 %` with the spaces of `format.ts`.
  - `builder.test.ts`: a draft with a share survives `fromDraft` and `toQuery`; `mean` is dropped when the builder becomes a percentage; empty conditions of the part are left out.
  - `examples.test.ts`: one example per language is a percentage by a dimension; check each against the real parser as the file already does.
- [ ] **Step 2: Implement.** `bash .superpowers/tools/web-check.sh` → clean.
- [ ] **Step 3: Commit** `feat(web): percentages in Ask queries, pins and links`.

### Task 5: The web shows and builds percentages

**Files:**
- Create: `frontend/src/components/explorer/ask/FilterRows.tsx` (the condition rows of today's builder, moved)
- Modify: `frontend/src/components/explorer/ask/{AnswerCard,AnswerBars,QueryBuilder}.tsx`, `frontend/src/components/explorer/charts/LineChart.tsx`, dictionaries

**Interfaces:**
- Consumes: everything Task 4 produces.
- Produces: `FilterRows({ columns, clauses, onChange, legend, addLabel, max })`; `LineChart` gets an optional `format(value: number | null): string`; `AnswerBars` gets `format` and an optional `notes: string[]` ("75 / 122").

- [ ] **Step 1: `FilterRows`** with no change of behaviour: `ask` E2E as before (labels and names stay).
- [ ] **Step 2: Answer card.** Number, bars, line and table as in "What the page shows"; the rows left out, when there are any; caption and headers in the app language for every answer, not only percentages. The part shows as a chip among the filters.
- [ ] **Step 3: Builder.** "Show as" select, "The part" with `FilterRows` (max 5), the missing item.
- [ ] **Step 4: Look at it** with a Playwright script on the E2E build, 1440 dark en and 390 light es: "percentage of women in Germany", "subscription rate by country", "percentage of women by month", a percentage from an empty builder, the pin of one on the Dashboard after a reload. No sideways scroll, axe 0 serious, 0 console errors.
- [ ] **Step 5:** `web-check.sh`, build → clean. Commit `feat(web): Ask shows and builds percentages`, push.

### Task 6: E2E, docs, review, merge

**Files:**
- Modify: `frontend/e2e/ask.spec.ts`, `frontend/e2e/i18n.spec.ts`, `frontend/e2e/share.spec.ts`, `docs/{METRICS,QA,DEPLOYMENT,CASE_STUDY}.md`, `README.md`, `ROADMAP.md`, `ARCHITECTURE.md`

- [ ] **Step 1: E2E**, desktop and mobile: (a) "percentage of women in Germany" → `47.9%` and "35 of the 73 rows", both counted from the CSV in the test; (b) "tasa de suscripción por país" in Spanish: first bar, its two numbers, table headers in Spanish; (c) "percentage of respondents from Germany by channel" opens the builder as a percentage with no figure; (d) a percentage made from the empty builder; (e) a pinned percentage after a reload and through a shared link; (f) axe in both themes on an answer with bars.
- [ ] **Step 2: Docs.** METRICS: percentages, and why they can differ from the share block when cells are missing. DEPLOYMENT: "M24 release checks", unticked. The others: numbers of tests, v0.19.0, M24.
- [ ] **Step 3: Final review.** Self-review against the spec and the Review Focus, recorded in the ledger. Important findings: test first, then the fix.
- [ ] **Step 4: All checks:** pytest with coverage, web-check, build, npm audit, pip-audit, full E2E alone (`--workers=3`), Lighthouse mobile of the local `/upload` 3 times.
- [ ] **Step 5: Merge** fast-forward to `main`, push, delete the branch, CI green. Check the live web with the old API: samples open, Ask answers, a typed percentage opens the builder, README link 73 rows, 0 console errors.
- [ ] **STOP:** the owner deploys Render (`nexus-bi-api`); health must say `0.19.0`.

### Task 7: Live checks

- [ ] **Step 1:** Health `0.19.0`. The API allows 30 requests a minute: wait 60 s between batches.
- [ ] **Step 2:** `/query` for the six questions of the spec table = plain Python (`check-m24-api.py`, based on `check-m23-api.py`), with 8 timed runs of a percentage with a token, median recorded.
- [ ] **Step 3:** Browser, en 1440 and es 390 (`check-m24-live.cjs`): two of them, one from the builder, a pin after a reload, footer v0.19.0, README link 73 rows, 0 console errors.
- [ ] **Step 4:** Landing: the second chip of each language becomes a percentage ("percentage of women by country", "porcentaje de mujeres por país", "pourcentage de femmes par pays"). Regenerate the facts: same figures. `test_landing_facts.py`, `front-door` and `i18n` E2E pass; push; look at it live.
- [ ] **Step 5:** Lighthouse mobile live `/upload` 3 times (median at least 95; M23 had 95). Tick the checks, add "M24 timings", move the rulings to the end of the spec, delete the ledger, ROADMAP "Done", CLAUDE.md "M24 DONE". Commit and push.
