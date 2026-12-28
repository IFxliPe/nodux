# Security and data handling

Status: Milestone 8, 2026-12-05; short-lived processing cache added in M15a, 2026-12-10; shared links added in M19, 2026-12-25. Designs: `docs/superpowers/specs/2026-12-05-m8-persistence-security-design.md`, `docs/superpowers/specs/2026-12-10-m15-cv-ready-design.md` (Part 1).

## Decision: no persistence (yet)

Nodux Studio stores nothing. No database, no accounts, no saved files. The only exception is a working-memory cache of parsed tables (RAM only, minutes; see "Short-lived processing cache").

- No feature needs stored data: every answer is computed from the file sent with the request, or from its parsed copy in the short-lived cache.
- Storing uploaded business data would create a privacy liability with no benefit to the user.
- PostgreSQL plus login would need an external service and credentials, which the project only adds with the owner's approval.

**Rule:** before any feature keeps user data beyond the working-memory cache below (saved analyses, sharing, history, anything on disk or kept longer), the same change must add authentication, per-user authorisation, a retention period and a working delete. Persistence never ships alone. The one allowed form of sharing is a link that carries the view itself, with nothing kept on a server ("Shared links" below).

## What happens to an uploaded file

1. The browser sends the file in the request body (`multipart/form-data`): CSV to the sales endpoints `/api/v1/datasets/{validate,analyze,export}`, CSV or XLSX to the generic ones `/api/v1/datasets/{profile,explore,dashboard,query,explore/export}`.
2. The API reads at most `NODUX_UPLOAD_MAX_BYTES` (default 5 MB). Starlette keeps a file part up to 1 MB in memory and spills larger ones to a temporary file, which is closed and deleted when the request ends.
3. The file is parsed and computed in memory. The answer is sent with `Cache-Control: no-store`. Sales endpoints then drop everything. Generic endpoints keep the raw bytes and the parsed table in the processing cache (next section) and answer with a `table_token`.
4. Nothing is written to a database, a log or a permanent file. Logs record only unexpected errors (type and stack trace), never file content, rows or tokens.

The browser keeps the chosen file in page memory only; closing or reloading the tab drops it.

**Retention:** sales endpoints none; generic endpoints at most 15 minutes idle and 2 hours in all, in RAM. **Deletion:** automatic at expiry, on a new file, on leaving the page, or on restart.

## Short-lived processing cache

Added in M15a so a visitor does not upload and parse the same file on every click (a large Excel file took ~30 s per call on the free server).

- **What:** the uploaded bytes and the parsed table (per sheet) of the generic endpoints. Never results, never anything from the sales endpoints. `/explore/export` uses a token but never creates an entry.
- **Typed tables (M15b):** the same entry also keeps up to 4 typed copies of a sheet (one per set of type overrides, least recently used dropped first), so later calls skip type detection. They hold the same rows as the parsed table, are counted in the entry's bytes, share its limits and expiry, and go when the entry goes.
- **Where:** the API process RAM only (`backend/app/services/table_cache.py`). Never disk. One worker, so nothing is shared between processes; a restart empties it.
- **How long:** dropped after `NODUX_TABLE_CACHE_IDLE_SECONDS` without use (default 900 = 15 min) or `NODUX_TABLE_CACHE_MAX_AGE_SECONDS` after the upload (default 7200 = 2 h), whichever comes first.
- **How much:** `NODUX_TABLE_CACHE_MAX_MB` (default 150; `0` turns the cache off) and `NODUX_TABLE_CACHE_MAX_ENTRIES` (default 8). When full, the least recently used entry goes first. Measured with `backend/scripts/measure_cache_rss.py`: a full cache keeps the process near 280 MB on Windows (Render free plan: 512 MB).
- **Who can read it:** only the holder of the token: `secrets.token_urlsafe(16)`, 128 random bits, not a hash of the content (a content hash would let anyone with the same file address another visitor's entry) and not tied to the IP (mobile networks change IP). The token travels only in the form body, never in a URL, so access logs never see it. An unknown, expired or malformed token answers `410 table_expired`; the web app then sends the file again once.
- **Early delete:** the web app calls `POST /api/v1/datasets/table/forget` when another file replaces the current one and on `pagehide` (fetch with `keepalive`). The route answers 204 whatever it gets, so it never tells whether a token existed.
- Cached calls count for the rate limit like any other.
- **Joined tables (M17):** `POST /datasets/join` stores the joined table as a new entry with its own random token, under the same limits and expiry. It is built only from tables the caller already holds a token for (or public samples), never from an uploaded file, so it gives no access to another visitor's entry. Its `raw` is a seed (hashes of both sources plus sheets and keys), not the bytes, and a joined entry is never parsed again. "Undo join" and the forget calls drop it like any other entry.
- **Public samples (M15c):** the three synthetic sample files (`backend/app/samples/`, copies of `frontend/public/samples/`) are parsed and typed once and held in RAM for the life of the process, with their default answers (profile, explore without filters, dashboard pack), built in the startup thread (v0.11.1). They contain no visitor data. A visitor sends `sample=<id>` (`sales`, `survey`, `messy`) instead of the file and gets a normal random token whose entry shares the pinned table (counted as 4 KB; extra sheets or overrides count as usual). Samples are chosen by id only, never by file name or content: an upload named like a sample is parsed from its own bytes. Measured with the samples warm and the cache full: ~250 MB RSS on Windows.

## Shared links

Added in M19 so a visitor can say "look at this" without accounts or storage.

- **The link is the storage.** "Share" writes the Dashboard view into the part of the address after `#` (`#view=1.<token>`). Browsers do not send that part in requests or in the referrer, so it reaches neither the Vercel nor the Render logs. No server ever holds the view.
- **What is in it:** the file name, the sheet name, a SHA-256 fingerprint of the file (128 bits), changed column types, calculated columns (names and formulas), layout, filters, chosen dimensions and measures, added blocks, pinned questions and, if the author leaves the box ticked, the notes. Filters are stored as codes, not values. **Never in it:** rows, figures or answers.
- **Who can read it:** anyone who has the link. It is compressed, not encrypted. The dialog says so before the link is copied.
- **It cannot be revoked** and it does not expire. A chat app or mail provider keeps the links people send.
- **It gives no access to a file.** For a visitor's own file the recipient must choose the same file. The browser checks the fingerprint first, and a different file is refused before any request.
- **A link is untrusted input:** at most 8,000 characters, unpacking stops at 200,000 bytes, any other format version is refused, and the state goes through the same checks as a stored one (`readState`): unknown blocks, columns, codes, notes and pins are dropped. Text is rendered by React as text. A bad link gives a notice, never an error page.
- **Opening a link writes nothing** to the recipient's browser storage until they press "Keep". The banner says that the notes come from whoever made the link.
- Joined tables cannot be shared this way.
- **Formulas in a link (M20)** are checked for shape in the browser and read by the same server parser as any other. The recipient's own calculated columns stay saved until "Keep", and the button says "replace" when there are any.
- Code: `frontend/src/lib/share/`.

## Threat model

| Asset | Threat | Control |
|---|---|---|
| The API process (availability) | Huge or endless uploads | Size limit checked on `Content-Length` and on bytes received (also chunked bodies, `BodySizeLimitMiddleware`), row/column/field limits, 1 file and a fixed list of small text fields per form |
| The API process | A crafted formula in `calculated` (code, very long or deep, costly products) | Hand-written parser with a closed grammar: no `eval`, `pandas.eval` or `numexpr`, no functions or attribute access. At most 10 columns, 300 characters, 50 operations and 20 levels of parentheses each; decimals of at most 100 digits; results of 1e15 or more are blank |
| The API process | A workbook with macros (`.xlsm`), or a small file that unpacks to millions of cells | Macros are never run: only cell values are read. The declared size and the cell count are checked before reading. `.ods` is refused because one of its cells can declare a million repeats, which that check does not see |
| The API process | Request floods | Per-IP limit on `/datasets/*` (`NODUX_RATE_LIMIT_PER_MINUTE`, default 30, answers 429 with `Retry-After`) |
| User's spreadsheet | Formula injection from the exported CSV | Text cells from the upload are escaped (`docs/METRICS.md`, "Export") |
| User's browser | Script injection, framing, sniffing | React escapes output; web app CSP, `X-Frame-Options: DENY`, `nosniff`; API answers carry `default-src 'none'` CSP |
| User's browser | A crafted shared link (script in a note, a small token that unpacks to megabytes, a view for another file) | Text rendered as text, length and unpacking limits, state validation, fingerprint check ("Shared links") |
| Other sites | Calling the API from a user's browser | CORS allow-list of exact origins, no credentials, no `*`; production refuses non-`https://` origins at startup |
| Internals | Error details leaking | Standard error format, no stack traces or exception messages in answers; `/docs` and `/openapi.json` off in production |

## Controls

Backend (`backend/app/core/security.py`, `config.py`, `main.py`):

- Security headers on every answer, including errors and 500s: `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`; `Cache-Control: no-store` on `/datasets/*`.
- Middleware order, outermost first: security headers, CORS, rate limit, body size limit. CORS wraps the limits so the browser can read 429 and 413 answers.
- `NODUX_ENVIRONMENT=production` fails at startup if any CORS origin is not `https://`.

Frontend (`frontend/src/lib/securityHeaders.ts`, wired in `next.config.ts`):

- CSP: `default-src 'self'`, `script-src 'self' 'unsafe-inline'` (plus `'unsafe-eval'` in development only), `connect-src 'self'` plus the API origin from `NEXT_PUBLIC_API_BASE_URL`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`.
- `X-Content-Type-Options`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, `Permissions-Policy` (camera, microphone, geolocation off). No `X-Powered-By`.

## Known limits

- **Rate limit is per process.** Several workers each count separately, so production runs one worker (`render.yaml`).
- **Client IP behind a proxy** comes from `NODUX_TRUSTED_PROXY_HOPS` (M10): with `N`, the `X-Forwarded-For` entry N places from the right, the one the outermost trusted proxy writes. On Render it is `3` (client, Cloudflare edge, Render internal; measured, see docs/DEPLOYMENT.md). Entries to its left are client-sent and ignored, so a forged header cannot dodge the limit. uvicorn's `--proxy-headers --forwarded-allow-ips='*'` is not used: it trusts the leftmost, forgeable entry. Check the hop count after the first deploy (docs/DEPLOYMENT.md).
- **CSP allows inline scripts.** The theme boot script and Next.js inline payloads need it; nonces would make every page dynamic. Revisit if the app ever renders user HTML.
- **HTTPS and HSTS** are the host's job (Vercel and Render serve HTTPS with HSTS); not set here because the app runs on `http://localhost` in development.
- **Third-party media removed (M10).** The landing slabs are our own WebGL2 scene (`components/landing/slabs-gl/`) with a poster rendered from it; the CSP allows no external host for images or media.

## Review log

2026-12-05 (M8, focused review of `backend/app` and the frontend upload path):

- `pip-audit -r backend/requirements.txt`: no known vulnerabilities.
- `npm audit --omit=dev`: 0. Dev-only `minimatch` (low) fixed with `npm audit fix`.
- Fixed: a chunked upload (no `Content-Length`) was written to a temporary file with no size cap before the route's size check ran. Now cut at the limit with 413.
- Checked, no issue: export file name (`report_filename` strips unsafe characters), CSV decoding and limits, error answers, the only `dangerouslySetInnerHTML` (a constant theme script).
