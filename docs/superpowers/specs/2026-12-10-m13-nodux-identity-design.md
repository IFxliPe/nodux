# M13 — New identity: Nodux Studio — design

Date: 2026-12-10. Status: approved by the owner in conversation (name, suffix, logo A,
scope, and authorisation to push, deploy and rename the GitHub repo and Vercel project).

## Intent

"NEXUS BI" is a crowded name, also used by other data products. The owner wants an
original name in the same spirit (short, Latin root, strong), a real logo instead of a
letter in a square, and the whole product renamed before the next milestone (M14, the
creative dashboard), so that the dashboard is born with the new identity.

## Decisions (owner)

- **Name: Nodux Studio.** *Nodux* is coined from Latin *nodus* (knot, node: the point
  where data is tied together) plus the X of the former name. No software product with
  that exact name was found (closest: "Nodiux", a small Bluesky network tool). This is a
  web search, not a trademark check.
- **Suffix "Studio"**: a place where you create, not only look; fits the coming
  dashboards. "BI" is dropped because the app is no longer only business sales.
- **Wordmark**: NODUX in capitals where the word is drawn large (landing cut-out);
  "Nodux Studio" in running text, the header and metadata.
- **Logo A, "Eslabón"**: two interlocked rings (over/under), purple gradient. Chosen
  from four concepts (A link, B node graph N, C ring crossed by X, D layers).
- **Scope**: rename everything associated with the old name, plus logo, favicon, app
  icon and share image. Push, production deploy, GitHub repo rename and Vercel rename
  authorised for this milestone.

## Goals

1. Every user-visible "NEXUS"/"NEXUS BI" becomes Nodux / NODUX / Nodux Studio
   (landing, header, footer, page titles, metadata, en/es/fr dictionaries, CSV report
   titles, sample and download file names).
2. Logo A as a reusable component, legible at 16 px, in both themes and over photos.
3. Favicon, Apple touch icon and Open Graph image from the logo.
4. Stored browser preferences survive: old `nexus-theme` / `nexus-locale` keys are read
   once and migrated to `nodux-*`.
5. GitHub repo renamed to `nodux`, Vercel project renamed and a `nodux` subdomain added
   if free; README, footer link and uptime workflow follow.
6. All suites green, Lighthouse on the landing not worse than before (perf ≥ 95).

## Non-goals

- The dashboard (M14) and accounts (M15).
- New colours or a new type system: the purple gradient and fonts stay.
- Rewriting dated history: specs, plans, reviews and ledgers under `docs/superpowers/`,
  `docs/reviews/` and `.superpowers/` keep the old name, they record what was done.

## Anti-goals

- A broken live site, a broken API connection (CORS) or a lost user preference.
- A logo that disappears on a photo or in the light theme.
- Leaving a half-renamed product (old name visible anywhere a user can see it).

## Constraints

- Backend env prefix `NEXUS_*` and the Render service `nexus-bi-api` stay: internal,
  invisible to users, and changing them risks production. Claude has no Render access,
  so the backend redeploy (v0.7.0) is done by the owner; until then the live API still
  says "NEXUS BI API" in `/health` and in CSV report titles.
- Vercel: the old domain `nexus-bi-alpha.vercel.app` stays as an alias so old links
  work. A new origin needs to be added to `NEXUS_CORS_ORIGINS` on Render (owner) before
  the app is used from it; until then README keeps pointing to a URL whose API calls work.
- The local folder `01-NEXUS-BI` is not renamed (Claude's memory path depends on it).

## Approaches considered

1. **Rename only the visible strings** (header, titles). Cheap, but leaves the landing
   saying NEXUS and file names with the old name: a half-renamed product (anti-goal).
2. **Full rename of the living product + logo, history untouched** (chosen). Everything
   a user or a reader of the current docs sees changes; dated documents stay as records.
3. **Full rename including history and infra identifiers** (env prefix, Render service,
   folder). Most "complete", but rewrites history and risks production for no user
   benefit.

## Design

### Logo component
`frontend/src/components/brand/NoduxLogo.tsx`: inline SVG, viewBox 48×48, two rings
r=11 centred at (18,24) and (30,24), stroke 4.5, linear gradient #8b7bff → #5b3fd6.
The over/under crossings use SVG masks (not a background-coloured halo), so the logo
works over photos and in both themes. Unique ids per instance via `useId`. Props: size,
optional title (decorative by default, `aria-hidden`).

Header: the `<i>N</i>` square is replaced by the logo; text "Nodux Studio" with
"Studio" lighter.

### Static icons
- `src/app/icon.svg` (same drawing, fixed ids) for modern browsers.
- `src/app/favicon.ico` regenerated (16/32 px PNG frames) and `src/app/apple-icon.png`
  (180 px), rendered from the SVG with the repo's Playwright Chromium.
- `src/app/opengraph-image.png` (1200×630): logo + NODUX Studio + tagline on the dark
  background. `metadataBase` set to the production URL.

### Landing
`WORD = "NODUX"`. The zoom origin is the middle letter (index 2, "D": its stem is the
thickest stroke), generalised from the hard-coded "NE" prefix. Act id `act-nexus` →
`act-word`, `nexus-mask.ts` → `word-mask.ts`, CSS classes and timelines renamed.
`aria-label` of the act: "Nodux Studio".

### Copy
Tagline: en "where your data ties together", es "donde tus datos se anudan", fr "là où
vos données se nouent". Used in the description metadata and the share image. All
dictionary strings that said NEXUS / NEXUS BI say Nodux / Nodux Studio.

### Files and storage
- Samples: `nodux-retail-sample-synthetic.csv`, `nodux-survey-sample-synthetic.{csv,xlsx}`
  (generators updated). Download fallbacks `nodux-studio-summary.csv`,
  `nodux-explore.csv`.
- Storage keys `nodux-theme`, `nodux-locale`; the boot script and hooks read the new key
  first, then the old one, and write the new one.

### Backend (v0.7.0)
`app_name = "Nodux Studio API"`, report titles "Nodux Studio summary report" /
explorer report titles in en/es/fr, "Calculated by Nodux Studio backend…", logger
`nodux.errors`. Env prefix unchanged.

### Docs and infra
README, ARCHITECTURE, ROADMAP (M13 entry), docs/{DEPLOYMENT,SECURITY,QA,METRICS,
CASE_STUDY}.md, frontend/README, render.yaml comments, uptime workflow URLs.
GitHub: `gh repo rename nodux`, local remote updated. Vercel: project renamed `nodux`,
domain `nodux.vercel.app` added if available.

## Verification

pytest, Vitest, Playwright E2E (desktop + mobile, axe), lint, typecheck, build,
Lighthouse mobile on a local prod build; a visual check of the logo (header on photo,
light theme, favicon) and of the NODUX cut-out zoom. After push: CI green, live Vercel
check.

## Left to the builder

Exact gradient ids, icon rendering script location (scratch, not committed), wording of
small copy lines, whether `opengraph-image` also gets a `twitter-image` (same file).
