# Security and data handling

Status: Milestone 8, 2026-12-05. Design: `docs/superpowers/specs/2026-12-05-m8-persistence-security-design.md`.

## Decision: no persistence (yet)

Nodux Studio stores nothing. No database, no accounts, no saved files.

- No feature needs stored data: validation, analysis and export are computed from the file sent with each request.
- Storing uploaded business data would create a privacy liability with no benefit to the user.
- PostgreSQL plus login would need an external service and credentials, which the project only adds with the owner's approval.

**Rule:** before any feature stores user data (saved analyses, sharing, history), the same change must add authentication, per-user authorisation, a retention period and a working delete. Persistence never ships alone.

## What happens to an uploaded file

1. The browser sends the CSV in the request body (`multipart/form-data`) to `/api/v1/datasets/{validate,analyze,export}`.
2. The API reads at most `NEXUS_UPLOAD_MAX_BYTES` (default 5 MB). Starlette keeps a file part up to 1 MB in memory and spills larger ones to a temporary file, which is closed and deleted when the request ends.
3. The file is parsed and computed in memory. The answer is sent with `Cache-Control: no-store`.
4. Nothing is written to a database, a log or a permanent file. Logs record only unexpected errors (type and stack trace), never file content or rows.

The browser keeps the chosen file in page memory only; closing or reloading the tab drops it.

**Retention:** none. **Deletion:** nothing to delete, since nothing is kept.

## Threat model

| Asset | Threat | Control |
|---|---|---|
| The API process (availability) | Huge or endless uploads | Size limit checked on `Content-Length` and on bytes received (also chunked bodies, `BodySizeLimitMiddleware`), row/column/field limits, 1 file and 4 text fields per form |
| The API process | Request floods | Per-IP limit on `/datasets/*` (`NEXUS_RATE_LIMIT_PER_MINUTE`, default 30, answers 429 with `Retry-After`) |
| User's spreadsheet | Formula injection from the exported CSV | Text cells from the upload are escaped (`docs/METRICS.md`, "Export") |
| User's browser | Script injection, framing, sniffing | React escapes output; web app CSP, `X-Frame-Options: DENY`, `nosniff`; API answers carry `default-src 'none'` CSP |
| Other sites | Calling the API from a user's browser | CORS allow-list of exact origins, no credentials, no `*`; production refuses non-`https://` origins at startup |
| Internals | Error details leaking | Standard error format, no stack traces or exception messages in answers; `/docs` and `/openapi.json` off in production |

## Controls

Backend (`backend/app/core/security.py`, `config.py`, `main.py`):

- Security headers on every answer, including errors and 500s: `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`; `Cache-Control: no-store` on `/datasets/*`.
- Middleware order, outermost first: security headers, CORS, rate limit, body size limit. CORS wraps the limits so the browser can read 429 and 413 answers.
- `NEXUS_ENVIRONMENT=production` fails at startup if any CORS origin is not `https://`.

Frontend (`frontend/src/lib/securityHeaders.ts`, wired in `next.config.ts`):

- CSP: `default-src 'self'`, `script-src 'self' 'unsafe-inline'` (plus `'unsafe-eval'` in development only), `connect-src 'self'` plus the API origin from `NEXT_PUBLIC_API_BASE_URL`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`.
- `X-Content-Type-Options`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, `Permissions-Policy` (camera, microphone, geolocation off). No `X-Powered-By`.

## Known limits

- **Rate limit is per process.** Several workers each count separately, so production runs one worker (`render.yaml`).
- **Client IP behind a proxy** comes from `NEXUS_TRUSTED_PROXY_HOPS` (M10): with `N`, the `X-Forwarded-For` entry N places from the right, the one the outermost trusted proxy writes. On Render it is `3` (client, Cloudflare edge, Render internal; measured, see docs/DEPLOYMENT.md). Entries to its left are client-sent and ignored, so a forged header cannot dodge the limit. uvicorn's `--proxy-headers --forwarded-allow-ips='*'` is not used: it trusts the leftmost, forgeable entry. Check the hop count after the first deploy (docs/DEPLOYMENT.md).
- **CSP allows inline scripts.** The theme boot script and Next.js inline payloads need it; nonces would make every page dynamic. Revisit if the app ever renders user HTML.
- **HTTPS and HSTS** are the host's job (Vercel and Render serve HTTPS with HSTS); not set here because the app runs on `http://localhost` in development.
- **Third-party media removed (M10).** The landing slabs are our own WebGL2 scene (`components/landing/slabs-gl/`) with a poster rendered from it; the CSP allows no external host for images or media.

## Review log

2026-12-05 (M8, focused review of `backend/app` and the frontend upload path):

- `pip-audit -r backend/requirements.txt`: no known vulnerabilities.
- `npm audit --omit=dev`: 0. Dev-only `minimatch` (low) fixed with `npm audit fix`.
- Fixed: a chunked upload (no `Content-Length`) was written to a temporary file with no size cap before the route's size check ran. Now cut at the limit with 413.
- Checked, no issue: export file name (`report_filename` strips unsafe characters), CSV decoding and limits, error answers, the only `dangerouslySetInnerHTML` (a constant theme script).
