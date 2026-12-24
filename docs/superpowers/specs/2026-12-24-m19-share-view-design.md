# M19 — Share a Dashboard view by link (design)

Date: 2026-12-24. Decided by Claude under the owner rule (2026-12-14: decide, record the calls, report after). Status: approved by that rule.

## Why

A visitor can now filter the Dashboard, choose its dimensions, add notes and pin answers, but the result lives in one browser. There is no way to say "look at this". The owner decided on 2026-12-10 that there are no accounts and no server storage, so the view has to travel by itself.

A link that carries the view answers that. For the owner, a CV or a README can point straight at a finding with a note on it. For a student, a classmate with the same file opens the same Dashboard.

Candidates considered for M19:

| Candidate | Verdict |
|---|---|
| **Share a view by link** | Chosen. Serves the project's visitors directly, web app only, no Render deploy. |
| Calculated columns (`quantity * unit_price`) | Good M20 candidate. Needs a formula parser, typing, cache and fingerprint work. |
| Choose the measures | Smaller gain than M18's dimensions: the 6 automatic measures usually cover a file. |
| Faster first `/profile` | Targets already met (5.8 s messy, 4.1 s ADEME, live). |

M19 also closes the three minors left by M18 and two stale statements in the docs.

## Goals

1. **Share** button in the Dashboard toolbar, and "Share this view…" in Ctrl+K. A dialog shows the link, a **Copy link** button and an **Include my notes** checkbox (on by default, shown only when there are notes).
2. A link to a sample opens that sample on the shared view with no other step.
3. A link to the visitor's own file asks the recipient for that same file, checks that it is the same one, then opens the shared view.
4. The recipient's own saved dashboard is never changed by opening a link. A banner offers **Keep as my dashboard** and **Open my own dashboard**.
5. M18 minors:
   - an edit made less than 300 ms before leaving the Dashboard is saved;
   - the page behind a dialog is `inert`;
   - a share block's tooltip counts the same groups as its text (missing values have no rank).
6. Docs: `CASE_STUDY.md` no longer says "no joins between files yet", the README status line no longer says v0.12.0, and the README tour gets a shared link.

## Non-goals

- Links to joined tables. The Share dialog says that a joined table cannot be shared yet. Follow-up if wanted: the link would carry the join recipe for sample + sample.
- Short links, or any storage on a server.
- Sharing explorer pages, explorer filters, the Ask page or the sales dashboard.
- Theme and language: the recipient keeps their own.
- Live collaboration.

## Anti-goals

- A link holding rows of the file, or the app claiming that it holds nothing: it does hold column names, filters, questions and notes, and the dialog says so.
- Opening a link silently overwriting the recipient's saved layout.
- A damaged, cut or hostile link giving an error page or a frozen tab.
- A view applied to a different file: value codes would point at the wrong groups.

## Approaches

- **A. View in the URL fragment (chosen).** `#view=1.<base64url(deflate-raw(JSON))>`. The browser never sends the fragment to a server, so notes do not reach Vercel or Render logs. Measured on the retail and survey packs: about 400 characters without notes, 1,800 with 20 notes, 3,700 with 50.
- **B. A downloadable view file (`.json`).** No length limit, but the recipient has two files to handle and a CV cannot link to it. Rejected.
- **C. A server-side short link.** Best-looking URL, but it is storage. `docs/SECURITY.md` requires authentication, retention and delete to ship with any storage. Rejected.

## The link

- Sample: `/upload?sample=<id>#view=<token>`. Own file: `/upload#view=<token>`. With an unreadable token a sample link still opens the sample.
- Token: `1.` + base64url without padding of the deflate-raw JSON. `1` is the format version; any other version is unreadable.
- Payload:

| Field | Content |
|---|---|
| `f` | fingerprint of the table (`pack.facts.fingerprint`) |
| `n` | file name, for the recipient's message (at most 200 characters) |
| `s` | resolved sheet (`pack.facts.sheet`) or null |
| `o` | column type overrides (not part of the fingerprint) |
| `d` | the `DashboardState` fields that `saveState` writes; `notes` is `[]` when notes are left out |

- Codes, not values, are stored for filters, drill steps and notes, as in localStorage. That is safe because the fingerprint pins the file, and codes depend on the column alone.
- Limits: the author gets no link above 8,000 token characters (the dialog says why and suggests leaving the notes out). The reader refuses a token above 8,000 characters and stops inflating at 200,000 bytes.

## Reading a link

The link is untrusted input. It goes through the same validation as a localStorage entry (`readState`, extracted from `loadState`): unknown blocks, columns, codes, pins and notes are dropped. All text is rendered as React text.

1. **Unreadable token:** notice "This shared link can't be read. It may have been cut off." With `?sample=` the sample opens normally below it; without, the plain upload page.
2. **Sample link:** the sample is fetched and fingerprinted in the browser. Same fingerprint: open the view. Different: open the automatic Dashboard with the notice "This sample has changed since the link was made, so you see its automatic dashboard."
3. **Own-file link:** the upload page shows a card on top: "Someone shared a view of `<file>`" (and the sheet), "The file is not in the link. Choose the same file to open the view.", a file button and **Ignore this link**. A different file is refused before any request, and the card stays: "`<file>` is not the file this view was made from." Drag and drop and the normal file button behave the same while the card is there. A sample button drops the link.
4. The fingerprint is checked in the browser with `crypto.subtle` (SHA-256 of the bytes, a zero byte and the sheet name, first 32 hex characters, as in `_fingerprint` in `dashboard_pack.py`). A test compares both sides through `packs.json`.
5. A matching file is profiled with the link's sheet and overrides and opens on the Dashboard with the link's key columns. If the server refuses the keys (`invalid_keys`), the automatic pack is used and what still fits of the view is kept.

## Shared mode

- Banner above the headline: "Shared view of `<file>`. Its notes come from whoever made the link. Your changes are not saved until you keep it."
- All editing works. Edits go to an in-memory draft for that `File`, so switching explorer page and back keeps them. Nothing is written to localStorage.
- **Keep as my dashboard**: saves the current state (keys included) under the fingerprint and leaves shared mode; undo history stays. When this browser already has a saved dashboard for the file, the label is **Keep and replace my saved dashboard**.
- **Open my own dashboard** (label **Open the automatic dashboard** when nothing is saved): discards the draft and loads as usual.
- The URL keeps the link during shared mode, so a reload opens the view again. It becomes plain `/upload` on Keep, on Open my own, on Ignore, and when another file or sample is picked.
- Pasting another link in the same tab changes only the fragment, which does not reload the page: a `hashchange` to a `#view=` fragment reloads it.
- Changing the column types, the sheet or joining a file from the profile page leaves shared mode, because the table is no longer the one in the link.
- Sharing from shared mode works and shares the current state.

## Minors, how

- **Save on leave:** the pending save runs at once when the Dashboard unmounts and on `pagehide`.
- **Inert background:** one hook, `useModal`, makes everything outside the dialog `inert` and gives the focus back after the page is active again. Used by the palette, Dimensions, Share and Presentation. A focus call on an element that is still inert does nothing, so the return of focus moves into the hook.
- **Share ranks:** in `shareFinding` the missing group gets rank 0 (the tooltip already hides rank 0) and the others are numbered among themselves.

## Privacy and security

- `docs/SECURITY.md` gets a "Shared links" section: the link is the storage, nothing is kept on a server, the fragment is not sent in requests, whoever has the link can read the column names, filters, questions and notes in it, and a link cannot be revoked.
- No change to the CSP, the API or its version (v0.14.0).

## Sessions

- **S1:** M18 minors, link format, reading and fingerprint (no visible Share yet).
- **S2:** shared mode, upload card, Share dialog, copy in en/es/fr.
- **S3:** E2E, docs, merge (Vercel deploys on push), live checks, README link. No owner step: Render is not touched.

## Left to the builder

Dialog layout and spacing, banner styling, final wording in es/fr, test names.
