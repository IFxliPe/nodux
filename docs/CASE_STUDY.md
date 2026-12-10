# Case study: Nodux Studio

Live: <https://nexus-bi-alpha.vercel.app> · API: <https://nexus-bi-api.onrender.com/api/v1/health> · Code: <https://github.com/IFxliPe/nodux>

## The problem

Small teams keep their sales in spreadsheets. To see revenue, margin and trends they either build pivot tables by hand or pay for a BI tool that needs setup. Nodux Studio takes one CSV file and, in a few seconds, returns checked numbers, a dashboard and plain-language findings, without an account and without keeping the file.

## What it does

1. **Upload and validate.** The user drops a CSV and maps their columns to the expected fields (order id, date, category, quantity, unit price, unit cost; product and region are optional). The backend reports every problem by row and column: bad dates, negative prices, duplicates, missing values.
2. **Compute.** Python computes revenue, cost, gross profit and gross margin, in total and by month, category and region. Invalid rows are excluded and counted, never silently fixed.
3. **Explore.** A dashboard shows KPI cards, a monthly trend and breakdowns, with date and category filters. Every chart has a table view.
4. **Explain.** Rule-based insights (month-over-month change, concentration, lowest margin, loss-making categories, excluded rows, short history) each come with the evidence behind them and their limitations.
5. **Export.** A summary of what is on screen downloads as CSV.

## Key decisions

| Decision | Why |
|---|---|
| All business numbers come from Python with `Decimal` and half-up rounding, sent as strings | Floating-point errors in money are not acceptable. The frontend only formats; it never recalculates. |
| Insights are fixed rules, not a language model | A model can invent a figure. Each rule has a documented threshold (`docs/METRICS.md`) and shows its evidence. |
| No storage | Files are processed in memory and dropped. Storing data would need accounts, retention and deletion first (`docs/SECURITY.md`). |
| Hand-made SVG charts, no chart library | Smaller bundle and full control over accessibility (table views, labels). |
| Own WebGL2 scene on the landing page | The first design used a third-party video whose licence did not cover reuse. The scene was written from scratch, with a still image fallback for slow or software GPUs. |
| Separate landing for touch devices | Scroll-linked JavaScript lagged behind the finger on phones. Touch devices get CSS scroll-driven animations instead, which run off the main thread. |

## Security

- Narrow CORS, security headers and a Content-Security-Policy on both apps.
- Rate limit of 30 requests per minute per client on the data endpoints. The client IP is read from the proxy chain at a fixed position, so a forged `X-Forwarded-For` header does not bypass it (checked on the live API).
- Upload size limit enforced while reading the body, including chunked uploads.
- Exported CSV cells are escaped against spreadsheet formula injection.
- `pip-audit` and `npm audit` run in CI.

## Quality

| Check | Result |
|---|---|
| Backend tests (pytest) | 154, coverage 97 % (CI floor 90 %) |
| Frontend unit tests (Vitest) | 59 |
| End-to-end + accessibility (Playwright + axe, 1440 and 390 px, both themes) | 23 pass, 1 skipped by design |
| Lighthouse mobile on the live URL, 3 runs | Performance 96 to 100; accessibility, best practices, SEO 100; LCP 1.3 to 1.7 s; CLS 0 |

The end-to-end test cross-checks the dashboard revenue against an independent sum of the sample file.

## What went wrong and what changed

- **First live Lighthouse: performance 64, CLS 1.** Phones first painted the desktop layout, then switched after React loaded. A small script now picks the layout before the first paint. A 450 KB image used as a text fill was replaced by the optimized one already on the page.
- **Rate limit never fired in production.** Render sits behind Cloudflare, so the header holds three addresses, not one. The proxy chain was measured on the live service and the setting changed from 1 to 3.
- **The video licence.** Found before launch by reading the provider's terms. The video was replaced, not kept.

## Limits

- Only retail sales CSV files with the expected fields. Other kinds of data are the next milestone.
- CSV only (no Excel input), 5 MB and 50,000 rows at most.
- The upload page and insights are in English only; the landing page has four languages.
- Free hosting: the API can take up to a minute to wake up if the uptime ping was late.
- The sample data is synthetic and labelled as such.

## Stack

Next.js 16, React 19, TypeScript, Tailwind CSS 4 · Python, FastAPI, Pydantic · Vitest, pytest, Playwright, axe · GitHub Actions · Vercel and Render.
