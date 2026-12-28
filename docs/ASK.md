# Ask — questions about any file

Ask turns a question typed in English, Spanish or French into a structured
query. Python runs the query on the uploaded file. There is no LLM, no paid
service and nothing is stored: every request re-sends the file.

When the question is not fully understood, no number is shown. The answer is
`needs_builder`, and the guided builder opens with what was understood.

## Endpoint

`POST /api/v1/datasets/query` (multipart form)

| Field | Required | Meaning |
|---|---|---|
| `file` | yes | The CSV or XLSX file (same limits as `/explore`). |
| `sheet` | no | XLSX sheet name. |
| `overrides` | no | Column type changes, JSON object (as `/profile`). |
| `calculated` | no | Calculated columns, JSON list (`docs/METRICS.md`, "Calculated columns"). A question names them like any other column: "average revenue by weekday". |
| `filters` | no | Explorer cross-filters, JSON list of `{column, op, value}`. Applied first. |
| `text` | one of | The question, 1 to 300 characters. |
| `query` | one of | A query as JSON (the format below), for example from the builder. |

Send exactly one of `text` or `query`; otherwise the answer is 422 `invalid_query`.

The response:

| Key | Meaning |
|---|---|
| `status` | `answered` or `needs_builder`. |
| `query` | The query that ran (`null` for `needs_builder`). |
| `draft` | What was understood. Every field is optional. The builder starts from it. |
| `interpretation` | One English sentence, for example "Average of satisfaction by country, top 10". The web app shows it as is in English; in Spanish and French it builds the same sentence from `query` (`frontend/src/lib/ask/describe.ts`). |
| `confidence` | 0 to 1 (see below). 1.0 when a `query` was sent. |
| `language` | `en`, `es` or `fr` for a question; `null` for a `query`. |
| `recognised`, `unknown` | Words that were understood or not. |
| `result` | `{columns, rows, rows_used}`. `null` for `needs_builder`. |
| `chart_hint` | `number`, `bar`, `line` or `table`. |

## Query format

```
{measure: {agg: count|sum|mean|median|min|max|distinct, column?},
 group_by: [col]?, time_grain?, filters: [{column, op: eq|ne|gt|gte|lt|lte|between|in, value}],
 sort?: asc|desc, limit?: 1..50}
```

Rules (checked before anything runs; a broken rule gives 422 `invalid_query`):

- Every column must be a column of this file. Unknown keys are refused.
- `sum`, `mean`, `median`, `min` and `max` need a `number` or `integer` column.
- `distinct` needs a column of any kind. `count` counts rows and ignores `column`.
- `group_by` has at most 2 columns, each used once. They can be category, boolean, text or ID columns.
- A date column can be grouped only with `time_grain` (`day`, `month` or `year`). The date column is then the only group.
- A year or month column (`docs/METRICS.md`, "Real files") needs no `time_grain`: it takes its own. A finer grain than the column has is raised to it. The sentence says "per year", not "per year of year".
- Filters follow the explorer rules (`docs/METRICS.md`, "Generic explorer"). A filter that does not fit its column gives `invalid_filter`.

How it runs:

- Query filters apply on top of the explorer filters. `rows_used` counts the rows left.
- Rows with a missing group value are not a group. Missing measure values are skipped. The sum of a group with no values is `null`.
- Grouped results are sorted by value, largest first (`sort: asc` for smallest first). Missing values come last. 10 groups are kept unless `limit` says otherwise.
- A time series is in date order. It keeps the empty periods between the first and the last: `0` for counts, `null` for other aggregations. `sort` and `limit` do not apply.
- Chart hint: no group gives `number`; a time grain gives `line`; one group gives `bar`; two groups give `table`.
- Numbers are rounded to 4 decimals. Counts are whole numbers.

## Parser

The text is folded (lower case, no accents) and split into words. Dates (`YYYY-MM-DD`) and numbers stay one word. At each position, the longest span (up to 6 words) is tried in this order:

1. A column name, exact. `_` and `-` count as spaces. A plural also matches (`countries` matches `country`).
2. A keyword (table below).
3. A label of a category or boolean column. It must be exact: labels are never fuzzy-matched.
4. A column name by similarity (`difflib`, cutoff 0.85). It needs at least 3 letters and the same number of words as the column name.

Stopwords are skipped. All other words are unknown.

### Keywords

| Meaning | English | Spanish | French |
|---|---|---|---|
| count | how many, count, number of | cuántos, cuántas, número de | combien, nombre de |
| sum | sum, total | suma, total | somme |
| mean | average, mean, avg | promedio, media | moyenne, moyen |
| median | median | mediana | médiane |
| min | minimum, min, lowest | mínimo | minimum, minimal |
| max | maximum, max, highest | máximo | maximum, maximal |
| distinct | distinct, unique, different | distintos, únicos | distincts, uniques |
| group | by, per | por | par |
| time grain (after a group word) | day, month, year | día, mes, año | jour, mois, année |
| top (largest first) | top, best | mejores | meilleurs |
| bottom (smallest first) | bottom, worst | peores | pires |
| > | greater than, more than, over, above, `>` | mayor que, más de | supérieur à, plus de |
| < | less than, under, below, `<` | menor que, menos de | inférieur à, moins de |
| >= / <= | at least, `>=` / at most, `<=` | al menos / como máximo | au moins / au plus |
| between | between X and Y | entre X y Y | entre X et Y |
| not | not, except | sin, excepto | sauf |
| filter words | in, where, for, with | en, donde, con, para | dans, où, avec, pour |
| rows | rows, records, responses, respondents, entries, people | filas, registros, respuestas, personas | lignes, enregistrements, réponses, personnes |

Stopwords: `the, a, an, of, is, are, what, show, me, and, or` / `el, la, los, las, de, del, que, cual, muestra, y, o` / `le, les, des, du, de, quel, quelle, montre, moi, et`.

The language is the one with the most keyword hits. A tie goes to English, then Spanish.

### From words to a query

- The aggregation is the first aggregation keyword. Two different aggregations are never guessed.
- The measure is the first free numeric column after the aggregation word. If there is none, the parser uses the nearest one before it (`nps moyen`).
- A group word followed by a column groups by it. A group word followed by a time word groups by the first date column at that grain.
- Other named category or date columns are grouped too, as in `top 5 countries by average nps`.
- A label is an `eq` filter on its column. After a "not" word it is `ne`. Two labels of the same column become `in`.
- A comparison or `between` filters the nearest column before it that fits the value: a numeric column for numbers, a date column for dates. A date with no date column named uses the first date column. A whole number from 1000 to 2999 right after a year column is a year (`where year > 1990`).
- `top N` or `N meilleurs` sets `sort` and `limit`.
- A rows word with a group and no aggregation means `count`.

### Confidence

`confidence = recognised words / (recognised + unknown words)`. Stopwords do not count. It is 0 when nothing names a column, a rows word or a count.

A question is answered only when all of these are true:

- the confidence is at least **0.6**;
- the draft is a complete, valid query;
- none of these happened:
  - an unknown word follows a filter, group or "not" word (`average nps in Narnia`);
  - an unknown word starts with a capital letter and is not the first word, so it is probably a value that is not in the file;
  - a number or a date was not used;
  - a label belongs to two columns;
  - a second numeric column was left over.

Otherwise the answer is `needs_builder`.

## Safety

- The question is never executed. No `eval`, no `DataFrame.query`, no SQL.
- Columns are matched only against the file's own column names (a whitelist). A column named `__import__('os')` is only text.
- A number appears only when `status` is `answered`. The interpretation sentence says exactly what was computed.
- The usual limits apply: upload size, rows, columns, rate limit, security headers and error format.

## Examples

| Question | Interpretation |
|---|---|
| average satisfaction by country | Average of satisfaction by country, top 10 |
| how many respondents in Colombia | Number of rows where country is Colombia |
| sum of monthly spend per month | Sum of monthly_spend per month of submitted_at |
| top 5 countries by average nps | Average of nps by country, top 5 |
| promedio de satisfacción por country | Average of satisfaction by country, top 10 |
| cuántas respuestas por channel en Colombia | Number of rows by channel where country is Colombia, top 10 |
| moyenne de nps par country | Average of nps by country, top 10 |
| les 3 meilleurs country par somme de monthly spend | Sum of monthly_spend by country, top 3 |

## Later

The query format does not depend on the parser. An LLM could produce the same JSON later and send it as `query`. The same rules would check it, and Python would still compute every number.
