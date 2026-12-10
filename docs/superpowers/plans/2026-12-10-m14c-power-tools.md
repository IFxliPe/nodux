# M14c: Power tools (plan)

Date: 2026-12-10. Spec: `docs/superpowers/specs/2026-12-10-m14-creative-dashboard-design.md`, sections 5-9 and the "M14c" split. Branch `feat/m14c-power-tools`. Native execution (no subagents). The owner said (2026-12-10) not to wait for approval: plan and execution run in the same session.

Ledger with rulings: `.superpowers/sdd/2026-12-10-m14c-power-tools/progress.md`.

## Scope

Ctrl+K command palette, notes, zoom, PNG export per block, PDF export of the dashboard, what-if simulator, presentation mode, Ask dock with pinned answers, custom blocks ("Add block: X by Y"). Then final review, merge, push, Render deploy (v0.8.0) and live check.

Out of scope: anything in the spec's non-goals; server rendering of exports.

## Rulings made while planning

1. **State v2.** `DashboardState` gains `notes`, `custom` (ids of blocks added by the person) and `pins` (fixed Ask answers). Storage reads v1 entries (no notes, no custom, no pins) and writes v2. Bad entries still fall back to the automatic layout.
2. **Custom blocks** use the candidate id format (`rank_bars:measure:dimension:-`, `share:-:dimension:-`, `trend:measure|-:time:-`). A custom id is valid when its columns exist in the cube; it does not need to be a Python candidate, because every figure still comes from the cube. "Restore automatic layout" drops custom blocks and pins (undoable).
3. **Pinned Ask answers.** If the parsed query has no filters of its own and maps to a cube block (count by a cube dimension → share; sum or mean of a cube measure by a cube dimension → rank bars with that agg; any of these by the time column at the pack grain → trend), pinning adds that custom block, which follows the dashboard filters. Otherwise the pin stores the question, the query and the filter clauses it was asked under, and re-runs `/query` when shown. Results are never stored, so storage still holds no data.
4. **The Ask dock** asks under the dashboard filters when `toClauses` can express them; otherwise it asks on all rows and says so.
5. **The simulator is not saved and not in undo history.** A saved simulation could later be mistaken for a real figure. It lives in component state, shows a "Simulation" label while open, and closes with the panel.
6. **Simulator maths** (`lib/pack/simulate.ts`, exact BigInt): average mode `(S − S_g + v·n_g) / N` with v a decimal with at most 2 places; size mode with k % `(100·S + k·S_g) / (100·N + k·n_g)`, both over the block slice. Python parity cases are added to `make_pack_fixtures.py`.
7. **Notes** anchor to `{blockId, column, code}` (code null = whole block). They are listed under their block (accessible list, edit, delete) and marked on the bar or trend point. A note whose block or code no longer exists is listed under "Loose notes". Max 280 characters, max 200 notes.
8. **Zoom** is in-place: the block gets a fixed full-screen class (View Transitions when supported and motion is allowed), focus is trapped in it, Esc closes and returns focus.
9. **PNG** via `html-to-image` (exact version, MIT), loaded with dynamic `import()` only on click. Background = the theme's page colour; menu and handle are filtered out.
10. **PDF** = print stylesheet + `window.print()`. Prints headline, summary, KPIs and visible blocks with their notes; hides site header, nav, tools, dock and the explorer chrome.
11. **Presentation** = full-screen overlay (Fullscreen API when allowed, fixed overlay otherwise). Slide 1 = headline + summary + KPIs; one slide per visible block and per pin, with its notes. Keys ← → Space PageUp PageDown Home End Esc; a click on empty slide space advances.
12. **Palette**: one pure module `lib/dashboard/palette.ts` (accent-folded subsequence fuzzy score), groups: actions, blocks, filter values, add block, ask. ARIA combobox + listbox, focus trap, Esc returns focus to the opener.

## Tasks

1. **State v2 + storage** (`lib/dashboard/state.ts`, `storage.ts`, tests): notes/custom/pins, actions `addBlock`, `removeBlock`, `addNote`, `editNote`, `deleteNote`, `addPin`; `describeChange` kinds `add`, `remove`, `note`, `pin`; `lib/dashboard/customBlocks.ts` (`customId`, `validCustom`, `queryToBlock`).
2. **Simulator maths + parity** (`lib/pack/simulate.ts`, fixture script cases, vitest).
3. **Palette** (`palette.ts` + `CommandPalette.tsx`, Ctrl+K, toolbar button).
4. **Notes UI** (bar menu "Add note", block menu "Add note", `NoteEditor`, `BlockNotes`, markers, loose notes).
5. **Zoom, PNG, PDF** (block menu items, `useZoom`, `exportPng.ts`, print CSS, toolbar "Export PDF").
6. **Simulator UI** (`Simulator.tsx` in rank blocks, ghost bar, palette entry).
7. **Ask dock + pins** (`AskDock.tsx`, `PinBlock.tsx`, open-Ask-page link for builder answers).
8. **Presentation** (`Presentation.tsx`).
9. **i18n check, E2E (`e2e/power.spec.ts`), docs (METRICS "Dashboard UI", QA, README, ROADMAP), Lighthouse, final self-review, merge, push, Render deploy, live check.**

Every task: en/es/fr strings, keyboard path, reduced motion, both themes, typecheck + lint + vitest before the commit.
