# Ask — questions about any file

Ask turns a question typed in English, Spanish or French into a structured
query. Python runs the query on the uploaded file. There is no LLM, no paid
service and nothing is saved.

When the question is not fully understood, no number is shown. The answer is
`needs_builder`, and the guided builder opens with what was understood.

## Endpoint

`POST /api/v1/datasets/query` (multipart form)

| Field | Required | Meaning |
|---|---|---|
| `file` | one of | The file (same limits as `/explore`), or `table_token` from an earlier answer, or `sample` with the id of a public sample. |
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
| `confidence` | 0 to 1: the share of words that were understood. 1.0 when a `query` was sent. It decides nothing (see "When a question is answered"). |
| `language` | `en`, `es` or `fr` for a question; `null` for a `query`. |
| `recognised`, `unknown` | Words that were understood or not. |
| `read_as` | What the question left open and Ask assumed (see "What the answer says"). `[]` for a `query`. Missing from a backend older than v0.18.0. |
| `result` | `{columns, rows, rows_used, rows_missing, compared}`. `compared` is `null` except for a comparison ("Comparisons"). `null` for `needs_builder`. |
| `chart_hint` | `number`, `bar`, `line` or `table`. |

## Query format

```
{measure: {agg: count|sum|mean|median|min|max|distinct, column?},
 group_by: [col]?, time_grain?, filters: [{column, op: eq|ne|gt|gte|lt|lte|between|in, value}],
 sort?: asc|desc, limit?: 1..50, share?: {part: [filter]},
 compare?: {side: [filter], base: [filter]}}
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

### Percentages

`share` turns a count, a sum or a count of different values into a percentage (v0.19.0).

- **With a part** (`{part: [filter, ...]}`, at most 5): the rows that match the part, out of the rows of each group, or out of all rows without a group. "Percentage of women by country" is women out of the people of each country.
- **Without a part** (`{part: []}`): each group out of all the groups together, also those the limit leaves out. It needs exactly one group.
- The query filters and the explorer filters make the whole smaller; the part is counted inside it.
- `result.columns` ends in `part`, `whole` and `percentage`. The percentage is the last column, as the value of every answer. Sort and limit work on it.
- **Missing cells.** A row with no value in a column of the part or of a group is in neither number. `rows_used` counts the rows of the 100 %, `rows_missing` the rows left out. The share block of the Dashboard shows missing rows as a group of their own instead, so the two differ when cells are missing.
- An empty whole gives `null`, never 0 %. A period with no rows has part 0, whole 0 and no percentage.
- A sum needs values of zero or more: with a negative one among the rows used, the answer is 422 `invalid_share`.
- Refused with `invalid_query`: a percentage of an average, median, minimum or maximum; no part and no group, or two groups; no part with `distinct` (an order with two categories would count twice); a part on a column that is also a group.

### Comparisons

`compare` runs the aggregation twice, over the rows of each side, and subtracts (v0.20.0): **difference = side − base**.

- Each side has 1 to 5 filters, all on one column. The query filters and the explorer filters apply to both sides.
- `result.columns` ends in `value`, `base`, `percent` and `difference`. The difference is the last column, as the value of every answer.
- **Percent** is 100 × difference / base, only for `count`, `sum` and `distinct`, and only over a base above zero. An average grows in points: it has no percent.
- **With one group**, both sides are computed for each group, largest difference first (`sort: asc` for the largest drop). A group that only one side has counts as 0 on the other for `count`, `sum` and `distinct`; for the rest it has no value there, no difference and the last place.
- **A side with no rows** gives no difference and no percent, never −100 %.
- `result.compared` is `{side_rows, base_rows, partial}`. `rows_used` counts the rows in either side; a row in both counts once.
- **Partial periods.** `partial` lists each side whose period is only partly in the file: at least a tenth of its days are before the first date of the column or after the last one. `{which: side|base, first, last}` gives those two dates, from the whole file, not from the filtered rows. A label, a list of periods, a period with an open end and a column of years or months are never partial.
- Differences, percents and the order use the figures before rounding.
- Chart hint: `number` without a group, `table` with one.
- Refused with `invalid_query`: `share` next to it, two groups, a `time_grain`, an empty side, two equal sides, conditions on two columns, and a compared column that is also a group or a filter.

## Parser

The text is folded (lower case, no accents) and split into words. Dates (`YYYY-MM-DD`, `YYYY-MM`) and numbers stay one word. Every word must be read as something. At each position the longest span (up to 6 words) is tried in this order:

1. A column name, exact. `_` and `-` count as spaces. A plural also matches (`countries` matches `country`).
2. A keyword (tables below).
3. A label of a category or boolean column, exact. Labels are never fuzzy-matched.
4. A period in words (`May 2026`, `Q1 2025`, `1952`), when it is longer than the keyword found or nothing was found.
5. A column name by similarity (`difflib`, cutoff 0.85). It needs at least 3 letters, the same number of words as the column name and the same first letter in each word: "unsubscribed" is not a typing error of `subscribed`.
6. A country or a gender in another language, when one label of the file fits.
7. A column by part of its name or in another language ("Names" below). Two words or more of a name go before a shorter keyword: "gasto mensual" is `monthly_spend`, not "per month".

A label that is also one of the newer keywords (a category `Without`) has two readings, so the builder opens.

### Keywords

Every gender and number of a word counts (`totale`, `medias`, `cuántas`). The exact lists are in `backend/app/services/ask_words.py`.

| Meaning | English | Spanish | French |
|---|---|---|---|
| count | how many, count, number of, total number of | cuántos, número de, número total de | combien, nombre de, nombre total de |
| sum | sum, total | suma, total | somme, total |
| mean | average, mean, avg | promedio, media, medio | moyenne, moyen |
| median | median | mediana | médiane |
| min | minimum, min | mínimo | minimum, minimal |
| max | maximum, max | máximo | maximum, maximal |
| distinct | distinct, unique, different | distintos, únicos, diferentes | distincts, uniques, différents |
| group | by, per, each, every, for each | por, cada, por cada, para cada, según | par, chaque, par chaque, pour chaque, selon |
| time grain | day, month, year | día, mes, año | jour, mois, année |
| every period | daily, monthly, yearly, annual | diario, mensual, anual | quotidien, mensuel, annuel |
| largest first, with a number | top, best | mejor, mejores | meilleur, meilleurs |
| smallest first, with a number | bottom, worst | peor, peores | pire, pires |
| highest | highest, largest, biggest, greatest | mayor, más alto, más grande | plus haut, plus élevé, plus grand |
| lowest | lowest, smallest | menor, más bajo, más pequeño | plus bas, plus faible, plus petit |
| most, fewest | most / fewest, least | más / menos | plus de / moins de |
| most common | most common, most frequent | más común, más frecuente | plus fréquent, plus courant |
| > | greater than, more than, over, above, `>` | mayor que, más de | supérieur à, plus de |
| < | less than, under, below, `<` | menor que, menos de | inférieur à, moins de |
| >= / <= | at least, `>=` / at most, `<=` | al menos / como máximo | au moins / au plus |
| between | between X and Y | entre X y Y | entre X et Y |
| age | older than, younger than, aged | mayores de, menores de | (`de plus de 40 ans`) |
| exclude | not, except, without, excluding, other than, outside, not in, not from | sin, excepto, excluyendo, fuera de, salvo, menos | sauf, sans, hors, excluant, en dehors de |
| in a period | in, during, on | en, durante | en, pendant |
| from its first day | since, starting, from | desde, a partir de | depuis, à partir de |
| after its last day | after | después de, tras | après |
| before its first day | before, prior to | antes de | avant |
| to its last day | until, till, up to | hasta | jusqu'à |
| filter words | in, where, for, with, from, among | en, donde, con, para | dans, où, avec, pour, chez |
| or | or | o, u | ou |
| percentage | percentage, percent, pct, proportion, share, fraction, `%` | porcentaje, por ciento, proporción | pourcentage, pour cent, proportion, part |
| rate of a yes/no column | rate | tasa | taux |
| split into groups | breakdown, distribution, split | desglose, distribución, reparto | répartition, ventilation, distribution |
| between two sides | vs, versus, against, compared with, compared to | vs, versus, frente a, contra, comparado con | vs, versus, contre, par rapport à, comparé à |
| compare | compare | compara, comparar | comparer, compare |
| change | change, variation, evolution, difference | cambio, variación, evolución, diferencia | changement, variation, évolution, différence |
| change upwards | growth, grow, grew, increase, increased | crecimiento, creció, aumento, subió | croissance, augmentation, augmenté, hausse |
| change downwards | decrease, decreased, fall, fell, drop, dropped | bajó, cayó, caída | baisse |
| before a change | how much, by how much | cuánto | de combien |
| verbs, before a condition | who, come, came, live, lived, use, used | vive, viene, usa, está | vit, habite, vient, utilise |
| rows | rows, records, responses, respondents, entries, people | filas, registros, respuestas, personas, encuestados | lignes, enregistrements, réponses, personnes, répondants |

Fillers change nothing and are the only words that may stay unused, with the rows words:

- `the, a, an, of, is, are, what, show, me, and, which, has, have, had, do, does, did, there, that, this, it, its, their, be, was, were, all, give, tell, answered, responded, please, there are, there is, are there, is there`
- `el, la, los, las, de, del, que, cual, cuales, muestra, muestrame, dame, y, es, son, fue, hay, tiene, tienen, un, una, lo, su, sus, ni, respondieron, por favor, que hay`
- `le, les, des, du, de, quel, quelle, quels, quelles, montre, moi, et, est, sont, ont, il, y a, l, d, un, une, qui, donne, ni, ont repondu, s il vous plait`

The language is the one with the most keyword hits. A tie goes to English, then Spanish.

### Names

- **Part of a name.** `price` is `unit_price` and `satisfaction` is `Satisfaction (1-10)` when exactly one column has the word. Digits, code words, fillers and keywords of the name do not count. All the words of a name go before a part of it. When two columns fit equally, the builder opens.
- **An identifier** answers to its name without the code word: "orders" is `order_id`, "customers" is `CustomerID`.
- **Another language.** The words below mean the same concept, so "gasto" is `monthly_spend` and "country" is `Pays`. The list is fixed: it is not a dictionary.
- **Labels.** 35 countries and the words for women and men are known in the three languages ("mujeres" is `female`). The label as written in the file goes first.

| Concept | Words (accents do not matter) |
|---|---|
| country | country, pais, pays |
| city | city, town, ciudad, ville |
| state | state, province, estado, provincia, etat |
| region | region |
| continent | continent, continente |
| age | age, edad |
| gender | gender, sex, genero, sexo, genre, sexe |
| price | price, precio, prix, tarifa, tarif |
| cost | cost, costo, coste, cout |
| quantity | quantity, qty, units, cantidad, unidades, quantite, unites |
| sales | sale, sales, venta, ventas, vente, ventes |
| revenue | revenue, turnover, ingresos, facturacion |
| income | income, salary, wage, ingreso, salario, sueldo, revenu, salaire |
| amount | amount, importe, monto, montant |
| budget | budget, presupuesto |
| spend | spend, spending, expense, expenditure, gasto, depense |
| profit | profit, ganancia, beneficio, benefice |
| discount | discount, descuento, remise, rebaja |
| product | product, item, article, producto, articulo, produit |
| category | category, categoria, categorie |
| channel | channel, canal, canaux |
| customer | customer, client, cliente |
| order | order, pedido, commande |
| invoice | invoice, factura, facture |
| store | store, shop, tienda, magasin, boutique |
| satisfaction | satisfaction, satisfaccion |
| rating | rating, score, grade, nota, puntuacion, calificacion, note |
| department | department, departamento, departement |
| weight | weight, peso, poids |
| height | height, altura, hauteur |
| duration | duration, duracion, duree |
| distance | distance, distancia |
| language | language, idioma, langue |
| type | type, tipo |
| status | status, estado, statut, etat |
| population | population, poblacion |
| date | date, fecha |
| subscription | subscribed, subscriber, subscription, suscrito, suscrita, suscriptor, suscripcion, abonne, abonnee, abonnement |
| service | service, servicio |
| quality | quality, calidad, qualite |
| delivery | delivery, entrega, livraison |
| payment | payment, pago, paiement |
| comment | comment, comentario, commentaire |
| visit | visit, visita, visite |
| monthly | monthly, mensual, mensuel, mensuelle |
| annual | annual, yearly, anual, annuel, annuelle |

### From words to a query

**The measure and its aggregation**

- The aggregation is the aggregation word. Two different ones open the builder.
- The measure is the first free number column after the aggregation word, else the nearest one before it (`nps moyen`). A second free number column opens the builder.
- With no aggregation word, a measure is **added up** when its name has a word for quantity, sales, revenue, amount or profit and none for a price, a rate or an average. Otherwise it is **averaged**. The answer says so.
- `Top 5 products by quantity`: a number column after "by" is the measure.

**Counting**

- A rows word with a group or a filter and no aggregation is a count. `People with nps` opens the builder: how many gave one, or their average?
- One row after "in" or "en" is a set phrase (`en ligne`, `in response`), not the rows: the builder opens.
- "How many" right before a category or an identifier counts its **different values**: `how many countries`, `how many orders`. Before a yes/no column it counts the rows with yes. Before a quantity (`how many units`) it is the total. Before any other number column the builder opens. Labels may stand between them: `how many Electronics orders`.
- The average or median per order or per customer, asked by that short name, opens the builder: the average of the rows is not the average of the orders.

**Groups and ranks**

- A group word followed by a column groups by it; followed by a time word, by the first date column with that period. Other named category or date columns are grouped too.
- `Daily`, `monthly` and `yearly` group by that period. `Average daily quantity` opens the builder: the average of the rows, or of the days?
- `Which country has the highest satisfaction`: a dimension without "by" and a highest or lowest word **ranks the groups** by the average or the total, the winner first.
- `Highest unit price by product` is the maximum. `Lowest total quantity by product` is only the order.
- `Most` and `fewest` rank by the count when a rows word or an identifier follows, and by the total for a measure that is added up. `Most common channel` ranks by rows.
- `Top N` or `N meilleurs` sets the order and the limit. A rank together with a time line opens the builder.

**Filters**

- A label keeps its rows. Several labels of one column keep all of them. "Or" is understood only between labels of one column.
- An excluding word holds for the whole list after it: `except Canada and Mexico`. With no label after it, or with labels of the same column that are kept, the builder opens. Before a yes/no column it means no; yes and no of the same column open the builder.
- `Between Germany and France` keeps both and groups by the column.
- A comparison or `between` filters the nearest number column before it. A whole number from 1000 to 2999 right after a year column is a year.
- `!=`, `≠` and `<>` mean "not"; `≥` and `≤` are read as `>=` and `<=`. A sign Ask can't use opens the builder: a minus (`> -3`), `!Germany`, `~Germany`, or `%` outside a number when no column name has one.
- A number with letters stuck to it (`the 1990s`, `10k`) is not that number: the builder opens. So does `1.000`, which is one or one thousand.
- After a rows word or a gender, or with "years" after it, the number is an age: `women over 40`. The file needs exactly one age column, and ages end at 120.

**Dates in words**

- A period is a day (`2026-06-01`), a month (`2025-07`, `May 2026`, `mayo de 2026`), a quarter (`Q1 2025`, `primer trimestre de 2025`) or a year. A bare number is a year only after a time word, "in", "of" or "for".
- `From A to B` and `between A and B` include both. A takes the year of B when it has none.
- A month without a year is accepted when the file has that month in one year only. The answer says which.
- The column is a date column named right before, else the first date column with such periods. Without one, the builder opens.

**Percentages**

- What is counted follows the percentage word: rows (`respondents`, or nothing), the sum of a column that can be added up (`units`, `sales`, a spend, a budget), or different values of an identifier (`orders`). Prices, unit costs, rates, ratings and ages open the builder.
- **A verb splits the question**: before it is the whole, after it is the part. `What percentage of women are in Germany` is the Germans among the women. Verbs are also `is, was, have, that` and the like in the three languages.
- **Without a verb**, `women in Germany` is the women among the people of Germany. The whole needs `in`, `where`, `among`, `for`, a period or an excluding word. `Women from Germany`, `women over 40`, `women between 20 and 30` and `women with nps over 8` have two readings, so the builder opens.
- `Percentage of respondents from Germany`: the condition is the part.
- A period is the whole when another condition is the part: `percentage of women in June 2026`.
- `In Germany, what percentage are women`, `women percentage by country`: what is before the percentage word.
- **With a group**, a part gives the percentage inside each group; no part gives the split of the whole. A condition after the group is the whole (`by channel in Germany`); before it (`respondents from Germany by channel`) the builder opens.
- `Breakdown of women by country` is where the women are: its conditions are the whole.
- `Which country has the highest share of women` and `top 3 countries by percentage of women` order the groups by the percentage. With `highest share of units in Electronics` the builder opens: the units of each product in Electronics, or the Electronics units of each product?
- `Percentage of spend over 50` opens the builder: a share of the rows, or of the money?
- The part is always one column. `Average rate` and `average share` look for a column with that word (`interest_rate`).
- Outside a percentage the verbs change nothing: `how many people live in Germany`. With no condition after it, a verb is an unknown word.

**Comparisons**

- A comparison needs a word of the four rows "between two sides", "compare" and "change" above, something to measure, and two sides.
- **The sides** are two periods of one size (days, months, quarters, years), two labels of one column, or a yes/no column and its opposite. With periods the later one is always the side, in whatever order they are written. With labels it is the first one named: `Germany vs France` is Germany − France.
- Both periods must be in the dates of the file. A month without a year takes the year of the other side.
- **A range is its two ends** next to a word of change or `compare`: `growth from January to December 2025` is December against January. With `vs` alone a range is a filter: `women vs men between May and June 2026`. `Compare quantity by category between January and March` opens the builder: the range, or its two ends?
- **One period with a word of change** is compared with the one right before it: `how much did quantity grow in December 2025`. The answer says so. `Difference`, `compare` and `vs` need both sides.
- Growth and the other words of change are about time. With two labels only `difference`, `vs` and `compare` are read: `quantity growth Electronics vs Home` opens the builder.
- **Other conditions** filter both sides when they come before or after both. Between them they have two readings: `women in Germany vs men` opens the builder. So do two pairs (`women vs men in Germany vs France`).
- **Ranks**: `which category grew the most in quantity`, `the biggest drop`, `top 3 products by quantity growth`. A fall ranks the smallest difference first. `Changed the most` opens the builder: up or down?
- `Maximum drop`, `average growth of quantity`, `median change` ask for one figure of many changes: the builder opens. `Change in average quantity` is the change of the average.
- `Compare Germany, France and Spain` groups by the column. `Compare` with no side changes nothing: `compare satisfaction by country`. With one side and no group (`compare satisfaction in Germany`) the builder opens.
- `Percentage change` and `growth rate` are a change. For an average they open the builder.
- `Quantity and orders by category` asks for two figures: the builder opens.

### When a question is answered

A question is answered only when:

- **every word was used**, names rows or is a filler. A word Ask does not know may change the question ("almost", "correlation"), so it is never skipped;
- no word has two readings;
- the draft is a complete, valid query.

Otherwise the answer is `needs_builder`: no number, and the builder is filled in with what was understood.

`confidence = recognised words / (recognised + unknown words)`. Fillers do not count. It is 0 when nothing names a column, a rows word or a count. It only describes the question.

### What the answer says

`read_as` lists each thing the question left open: `{code, words, value}`.

| Code | When | Example |
|---|---|---|
| `column` | a column named by part of its name or in another language | `gasto`, `monthly_spend` |
| `label` | a translated label | `women`, `female` |
| `agg` | no average or total was named; `words` is empty | `mean` or `sum` |
| `month` | the year was not written | `march`, `2025-03` |
| `age` | the age column was not named | `over 40`, `age` |
| `previous` | a change in one period; `words` is that period, `value` the one it is compared with | `2025-12`, `2025-11` |

### Checks

`backend/tests/fixtures/ask_questions.tsv` holds 133 questions in the three languages with the sentence each one must give, or `builder`. `ask_questions_heldout.tsv` holds 60 more, written before the parser of v0.18.0 and first run when it was finished. No line of either may give another sentence. `ask_shares.tsv` (106) and `ask_shares_heldout.tsv` (46) do the same for percentages (v0.19.0), and `ask_compare.tsv` (92) and `ask_compare_heldout.tsv` (46) for comparisons (v0.20.0). A second test adds an unknown word to every answered question and expects the builder.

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
| average nps without Germany | Average of nps where country is not Germany |
| how many women in Germany | Number of rows where gender is female and country is Germany |
| which country has the highest satisfaction | Average of satisfaction by country, top 10 |
| how many countries | Distinct values of country |
| average nps in May 2026 | Average of nps where submitted_at is 2026-05 |
| satisfacción promedio por país | Average of satisfaction by country, top 10 |
| gasto mensual de las mujeres mayores de 40 | Average of monthly_spend where gender is female and age > 40 |
| nps moyen hors Canada et Mexique | Average of nps where country is not Canada and country is not Mexico |
| what share of respondents use the app | Percentage of rows where channel is app |
| percentage of women in Germany | Percentage of rows where gender is female, among rows where country is Germany |
| what percentage of women are in Germany | Percentage of rows where country is Germany, among rows where gender is female |
| tasa de suscripción por país | Percentage of rows where subscribed is true, by country, top 10 |
| répartition des réponses par pays | Percentage of rows, by country, top 10 |
| nps of women vs men | Average of nps: gender is female compared with gender is male |
| satisfacción en junio de 2026 frente a mayo de 2026 | Average of satisfaction: submitted_at is 2026-06 compared with submitted_at is 2026-05 |
| évolution de satisfaction entre mai et juin 2026 par pays | Average of satisfaction by country: submitted_at is 2026-06 compared with submitted_at is 2026-05, top 10 |
| which country grew the most in respondents in June 2026 | Number of rows by country: submitted_at is 2026-06 compared with submitted_at is 2026-05, top 10 |
| average satisfaction growth by country | The builder opens |

## Later

The query format does not depend on the parser. An LLM could produce the same JSON later and send it as `query`. The same rules would check it, and Python would still compute every number.
