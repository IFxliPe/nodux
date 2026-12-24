# M18 Choose the Dashboard's Dimensions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The visitor chooses which columns the Dashboard compares (e.g. `region` after a join); Python rebuilds the pack for those keys; the choice is remembered per file. Join errors show their details.

**Architecture:** `select_keys` gains an optional chosen list; `build_pack(..., keys=None)` uses it, and the pack carries `key_options` + `keys_source`. `/datasets/dashboard` reads a `keys` form field. The frontend stores `keys` in dashboard state v3, refetches the pack with them, and offers a Dimensions dialog plus palette commands. `ApiError` gains `details`.

**Tech Stack:** FastAPI, pandas, pytest; Next.js 16, React 19, Vitest, Playwright + axe.

**Spec:** `docs/superpowers/specs/2026-12-24-m18-choose-dimensions-design.md`

**Branch:** `feat/m18-dimensions`. Sessions: S1 = Tasks 1-2 (backend), S2 = Tasks 3-5 (frontend), S3 = Task 6 (E2E, docs, merge), STOP for the owner's Render deploy, Task 7 (live checks). Native execution (owner rule). Ledger: `.superpowers/sdd/2026-12-24-m18-choose-dimensions/progress.md`.

## Global Constraints

- `keys` = JSON array of column names, 1..room, room = 4 − (1 if a time key exists). Each in `key_options`; duplicates, unknown, time column, too many, not a JSON array of strings → `422 invalid_keys` (details: field `column`, message = the offending name, or field `keys` for a shape error). `[]` or missing = automatic.
- Chosen order kept (cube dimension order after time).
- Without `keys` the pack equals v0.13.0 except the two new fields `key_options` and `keys_source` (`"auto"`).
- `key_options` item: `{column: str, kind: "category"|"boolean"|"scale", in_use: bool, weak: bool}`, in `select_keys` ranking order.
- Fingerprint unchanged (table + sheet). Sample memo used only without `keys`.
- Time column and measures stay automatic. Undo/redo does not include key changes.
- `app_version` 0.14.0. New copy in en/es/fr. Docs in English. Python computes every number.
- Commands: backend `backend\.venv\Scripts\python.exe -m pytest` from `backend/`; vitest from PowerShell `npm.cmd test -- --run`; `npx.cmd --no-install tsc --noEmit` from `frontend/`; E2E `npm.cmd run test:e2e -- --workers=2` after a build with `NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:8100`.

## Review Focus

1. Stored keys no longer valid (an override turned `region` into text, or `region` is gone) → the reload falls back to automatic with a one-time note, never an error page. Test: Task 4 `stale stored keys fall back to automatic`.
2. Keys chosen with dashboard filters active on a column that stays a key → the filter survives; on a column that leaves → it is dropped (pack validation). Test: Task 4 `keeps filters on kept keys`.
3. A sample (`sample=survey`) with `keys` → computed, never the memoised default pack. Test: Task 2 `test_sample_with_keys_not_memoised`.
4. Same keys as the automatic pick sent explicitly → identical cube/layout, `keys_source="user"`. Test: Task 1 `test_explicit_auto_keys_same_pack`.
5. A scale column chosen together with category columns (survey `satisfaction`) → works, kind `scale` in the cube. Test: Task 1 `test_scale_key_allowed`.

---

### Task 1: Engine: chosen keys and key options

**Files:**
- Modify: `backend/app/services/dashboard_candidates.py`, `backend/app/services/dashboard_pack.py`, `backend/app/schemas/dashboard.py`
- Test: `backend/tests/test_dashboard_candidates.py`, `backend/tests/test_dashboard_pack.py`

**Interfaces:**
- Produces:
  - `schemas.dashboard.KeyOption(BaseModel)`: `column: str`, `kind: Literal["category","boolean","scale"]`, `in_use: bool`, `weak: bool`.
  - `DashboardPack.key_options: list[KeyOption] = []`, `DashboardPack.keys_source: Literal["auto","user"] = "auto"`.
  - `dashboard_candidates.key_options(typed, scorer=None) -> list[tuple[str, str, bool]]` (column, kind, weak) in ranking order (the `ranked` list `select_keys` builds today).
  - `dashboard_candidates.select_keys(typed, scorer=None, chosen: list[str] | None = None) -> KeyColumns`; with `chosen` it validates and returns those dimensions in order; raises `AppError(422, "invalid_keys", ...)` with `ErrorDetail(field="column"|"keys", message=...)`.
  - `dashboard_pack.build_pack(loaded, filename, raw, sheet, overrides, typed=None, keys: list[str] | None = None) -> DashboardPack`.
- [ ] **Step 1: Write failing tests** on the survey sample typed table: `test_key_options_rank_order` (first three options = auto keys `subscribed, gender, country`, scales after, `in_use` true only for those), `test_chosen_keys_order_kept` (`["country","channel"]` → cube dimensions after time = `country, channel`), `test_explicit_auto_keys_same_pack` (cube, layout, headline equal to the auto pack; `keys_source == "user"`), `test_scale_key_allowed` (`["satisfaction","country"]` → cube dim kind `scale`), `test_invalid_keys` parametrised: unknown `"nope"`, duplicate `["country","country"]`, time column `"submitted_at"`, too many (4 on survey, room 3), measure `"monthly_spend"` → `AppError` 422 `invalid_keys`; `test_auto_pack_unchanged` (pack without keys, minus the 2 new fields, equals `packs.json` survey case pack).
- [ ] **Step 2: Run** `pytest tests/test_dashboard_candidates.py tests/test_dashboard_pack.py -q` → FAIL.
- [ ] **Step 3: Implement.** `select_keys` builds `ranked` once (move it to `key_options`); with `chosen`, check each against the ranked option names, keep its kind. An empty `chosen` means automatic.
- [ ] **Step 4: Run** the two files, then the whole suite → PASS. Regenerate `frontend/src/lib/pack/__fixtures__/packs.json` with `backend/scripts/make_pack_fixtures.py`; check with a one-off script that the only difference is the two new fields per pack; run vitest pack tests → PASS.
- [ ] **Step 5: Commit** `feat(dashboard): chosen key dimensions and key options`.

### Task 2: API `keys` field, v0.14.0

**Files:**
- Modify: `backend/app/api/datasets.py` (`FORM_FIELDS` + `"keys"`, `_dashboard`, `dashboard_upload`), `backend/app/core/config.py` (`app_version` 0.14.0)
- Test: `backend/tests/test_dashboard_api.py`

**Interfaces:**
- Consumes: Task 1 `build_pack(..., keys=)`.
- Produces: `POST /api/v1/datasets/dashboard` form field `keys` (JSON array string). `_parse_keys(value: str | None) -> list[str] | None` (`None`/`""`/`"[]"` → None; not a JSON array of strings → 422 `invalid_keys` field `keys`).
- [ ] **Step 1: Write failing tests:** `test_dashboard_keys_field` (survey file + `keys=["country","channel"]` → 200, dims `submitted_at, country, channel`, `keys_source=="user"`), `test_dashboard_keys_with_token` (profile → token → dashboard with keys), `test_sample_with_keys_not_memoised` (`sample=survey` + keys twice → user pack; then without keys → auto pack equal to the memoised default), `test_dashboard_keys_on_joined_table` (join survey+countries → token → `keys=["region","gender"]` → 200, a cube dim `region` with values `Europe, Latin America`), `test_dashboard_bad_keys_shape` (`keys="{}"`, `keys='[1]'`, `keys="x"` → 422 `invalid_keys`), health version `0.14.0`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** `_default_sample(...)` memo branch only when `keys is None`.
- [ ] **Step 4: Run** full pytest with coverage (floor 90) + `uvx pip-audit@2.10.1 -r requirements.txt` → PASS / clean.
- [ ] **Step 5: Commit** `feat(api): dashboard keys field, v0.14.0`; push branch; update CLAUDE.md (S1 done).

### Task 3: Client, types, error details

**Files:**
- Modify: `frontend/src/lib/api/dashboardTypes.ts` (`KeyOption`, `key_options?`, `keys_source?`), `frontend/src/lib/api/client.ts` (`ApiError.details`, `dashboardPack` options `keys?: string[] | null`)
- Test: `frontend/src/lib/api/client.test.ts`

**Interfaces:**
- Produces:
  - `class ApiError { code; message; status; details: { field: string; message: string }[] | null }` (4th constructor arg, default null; filled from `body.error.details` when it is an array of `{field, message}` strings).
  - `dashboardPack(file, { sheet, overrides, keys? }, signal)`: sends `keys` as `JSON.stringify(keys)` only when `keys` is a non-empty array.
  - `export interface KeyOption { column: string; kind: "category" | "boolean" | "scale"; in_use: boolean; weak: boolean }`; `DashboardPack.key_options?: KeyOption[]`; `keys_source?: "auto" | "user"`.
- [ ] **Step 1: Failing tests:** `dashboardPack sends keys as JSON`, `dashboardPack leaves keys out when empty or null`, `ApiError keeps the error details`, `ApiError details null for a malformed list`.
- [ ] **Step 2: Run** `npm.cmd test -- --run src/lib/api` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** vitest + tsc → PASS/clean.
- [ ] **Step 5: Commit** `feat(web): dashboard keys in the client, API error details`.

### Task 4: State v3 and the keys flow

**Files:**
- Modify: `frontend/src/lib/dashboard/state.ts` (`version: 3`, `keys: string[] | null`, action `{ type: "setKeys"; keys: string[] | null }` that resets history), `frontend/src/lib/dashboard/storage.ts` (load v1/v2/v3; v1/v2 → `keys: null`), `frontend/src/components/dashboard/DashboardPage.tsx` (fetch with keys)
- Create: `frontend/src/lib/dashboard/keys.ts` (pure helpers) + `keys.test.ts`
- Test: `frontend/src/lib/dashboard/state.test.ts`, `storage.test.ts`, `keys.test.ts`

**Interfaces:**
- Consumes: Task 3.
- Produces (`keys.ts`):
  - `packKeys(pack): string[]` — cube dimension columns except the time column.
  - `keysToFetch(stored: string[] | null, pack: DashboardPack): string[] | null` — the stored keys when they differ from `packKeys(pack)` and every one is in `pack.key_options`; else null.
  - `staleKeys(stored: string[] | null, pack): string[]` — stored names missing from `key_options` (for the one-time note).
  - `roomFor(pack): number` — 4 − (1 if `pack.facts.time_column`).
  - `sameKeys(a: string[], b: string[]): boolean` (order-sensitive).
- DashboardPage flow: first pack with the keys remembered for this `File` in a `WeakMap<File, string[]>` (session) else automatic; after load, `loadState` → if `keysToFetch(...)` gives keys, fetch once more with them; if `staleKeys` non-empty, set keys null, save, show note `d.keysReset` with the names; a key change from the dialog calls the same fetch, keeps the old Dashboard visible with `aria-busy` until the new pack arrives, then `dispatch({type:"setKeys"})` and the existing validation drops blocks/filters that no longer exist.
- [ ] **Step 1: Failing tests:** `keysToFetch` (null stored → null; same as pack → null; differs and valid → keys; one unknown → null), `staleKeys`, `roomFor` (survey 3, a file without time 4), storage `loads v2 as keys null`, `round-trips v3 keys`, reducer `setKeys clears undo history`, `stale stored keys fall back to automatic` (helpers: stored `["region"]` on a pack whose options lack it → `keysToFetch` null, `staleKeys` `["region"]`), `keeps filters on kept keys` (state with `where.country` and `where.gender`, new pack keys `country, region` → validated state keeps `country`, drops `gender`).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** vitest + tsc + lint → clean.
- [ ] **Step 5: Commit** `feat(web): remembered dashboard keys (state v3)`.

### Task 5: Dimensions dialog, palette, join hint, i18n

**Files:**
- Create: `frontend/src/components/dashboard/DimensionsDialog.tsx`
- Modify: `DashboardPage.tsx` (toolbar button "Dimensions" next to "Present"; palette items `a:dims` "Choose dimensions…" and up to 10 `k:<column>` "Use <column> as a dimension" for options not in use, which replace the lowest-ranked in-use key, i.e. the last one), `frontend/src/components/upload/JoinSection.tsx` (duplicate keys line from `error.details`), `frontend/src/lib/i18n/app/{en,es,fr}.ts` (dashboard: `dimensions`, `dimensionsTitle`, `dimensionsIntro` "Choose up to {n} columns to compare.", `dimensionsApply`, `dimensionsAuto` "Back to automatic", `dimensionsCancel`, `dimensionsWeak` "(many missing or near-unique values)", `dimensionsFull` "Unselect one to pick another.", `kindCategory`/`kindBoolean`/`kindScale`, `keysReset` "Back to automatic: {columns} is no longer available.", `joinHint` "Columns from the join can be compared here.", `joinHintAction` "Choose dimensions", `useAsDimension` "Use {column} as a dimension", `chooseDimensions` "Choose dimensions…"; join: `duplicates` "Repeated: {examples}"; errors: `invalid_keys`)
- Test: `frontend/src/lib/dashboard/keys.test.ts` (+ `replaceLast(keys, column): string[]`), i18n key-parity test (existing)

**Interfaces:**
- Consumes: Task 4 (`roomFor`, `packKeys`, `sameKeys`), Task 3 (`ApiError.details`).
- Produces: `<DimensionsDialog pack busy onApply(keys: string[] | null) onClose />` — role="dialog" aria-modal, labelled by its title, focus on the first checkbox, Tab trapped, Escape closes and returns focus to the toolbar button; checkboxes in `key_options` order, unchecked ones disabled when `room` reached (with `dimensionsFull` shown); Apply disabled when `sameKeys(selection, packKeys(pack))` or selection empty; "Back to automatic" shown only when `keys_source === "user"`, calls `onApply(null)`.
- Join hint: shown above the KPIs when `joinFor(file)` and `pack.keys_source !== "user"`, with a button opening the dialog and a close (×) button; closing is remembered for that File (WeakSet).
- [ ] **Step 1: Failing tests:** `replaceLast` (`["a","b","c"]`, `"d"` → `["a","b","d"]`; already in → unchanged), i18n parity (all locales have the new keys).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** vitest, tsc, lint → clean. Browser check (node + `@playwright/test`, prod build + API :8100): survey sample → Dimensions → pick `channel` instead of `subscribed` → Dashboard shows a channel block, reload keeps it, Back to automatic restores; join countries → hint → choose `region` → region bars, filter Europe → Rows KPI 383; 1440 dark + 390 light; 0 console errors.
- [ ] **Step 5: Commit** `feat(web): choose the dashboard dimensions`; push; update CLAUDE.md (S2 done).

### Task 6: E2E, docs, release

**Files:**
- Create: `frontend/e2e/dimensions.spec.ts`
- Modify: `frontend/e2e/join.spec.ts` (Europe filter on the Dashboard after choosing `region`, replacing the Columns-page workaround), `docs/METRICS.md` ("Dashboard pack" → "Chosen keys"), `docs/DEPLOYMENT.md` ("M18 release checks", unchecked), `docs/QA.md`, `README.md`, `ROADMAP.md`, `ARCHITECTURE.md` (route field)
- [ ] **Step 1: Write** `dimensions.spec.ts`: (a) survey sample → Dimensions dialog (axe in both themes) → uncheck `subscribed`, check `channel` → Apply → a block titled with `channel` visible, Rows KPI 600; reload → still `channel`; Back to automatic → `subscribed` blocks back; (b) Ctrl+K "use channel" → same result; (c) es: dialog title and buttons in Spanish; (d) join + hint → `region` → Europe bar click → Rows KPI = 383 (counted by the test from both CSVs); (e) join duplicate fixture shows "Repeated:".
- [ ] **Step 2: Run** build + `npm.cmd run test:e2e -- --workers=2` → all pass (previous 134 + 2 skip, plus new).
- [ ] **Step 3: Write docs** above.
- [ ] **Step 4: Full verification:** pytest + cov, pip-audit, vitest, tsc, lint, build, `npm.cmd audit`, Lighthouse mobile local `/upload` with the backend running (perf ≥ 95). Self-review the whole branch against the spec; ledger rulings.
- [ ] **Step 5: Commit** `docs: M18 docs and release checks`; ff-merge into main, push, delete branch, CI green. Update CLAUDE.md. **STOP: owner deploys Render (`nexus-bi-api`), health must say 0.14.0.**

### Task 7: Live checks (after the owner's deploy)

- [ ] **Step 1:** health `0.14.0`.
- [ ] **Step 2:** live `/dashboard` with `sample=survey` + `keys=["country","channel"]` → dims as asked, Rows 600; joined table + `keys=["region","gender"]` → region values `Europe, Latin America`; cross-check region row counts (Europe 383, Latin America 176) with plain Python. Wait between batches (30 requests/min per IP).
- [ ] **Step 3:** browser on `https://nodux-studio.vercel.app/upload`: en + es dialog flow, join + region, reload keeps keys, footer API v0.14.0, 0 console errors; timings.
- [ ] **Step 4:** Lighthouse mobile live `/upload` (perf ≥ 95). Tick "M18 release checks", add "M18 timings", delete the ledger, ROADMAP "Done", CLAUDE.md "M18 DONE". Commit + push.
