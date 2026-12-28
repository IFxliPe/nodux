"use client";

import { useEffect, useId, useRef, useState } from "react";

import { ApiError, forgetJoinSides, forgetTable, profileDataset } from "@/lib/api/client";
import type { KindOverrides, ProfileResponse } from "@/lib/api/exploreTypes";
import type { JoinRecipe, JoinResponse, JoinSummary } from "@/lib/api/joinTypes";
import { rememberCalculated, rememberSample } from "@/lib/api/tableTokens";
import { canCalculate, mergeLists, profileWithSaved, type FetchProfile } from "@/lib/calculated/flow";
import { loadCalculated, saveCalculated } from "@/lib/calculated/storage";
import { calculatedError } from "@/lib/calculated/text";
import type { Calculated } from "@/lib/calculated/types";
import { automaticOf } from "@/lib/dashboard/keys";
import { admitMeasure, rememberChoice } from "@/lib/dashboard/loadPack";
import { askNewLayout, forgetColumn } from "@/lib/dashboard/storage";
import { dropDraft } from "@/lib/dashboard/useDashboardState";
import { ACCEPTED_FILES } from "@/lib/explore/files";
import { SAMPLES, loadSample, sampleFromSearch, type SampleId } from "@/lib/explore/samples";
import { errorText, fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";
import { tableFingerprint } from "@/lib/share/fingerprint";
import { decodeView, tokenFromHash, type SharedView } from "@/lib/share/link";
import { useDelayedFlag } from "@/lib/useDelayedFlag";

import { Explorer } from "@/components/explorer/Explorer";

import { CalculatedSection } from "./CalculatedSection";
import { JoinBanner } from "./JoinBanner";
import { JoinSection } from "./JoinSection";
import { ProfileView } from "./ProfileView";
import { SalesWorkspace } from "./SalesWorkspace";
import { SharedCard } from "./SharedCard";

type View = "profile" | "explore" | "sales";

type Status =
  | { kind: "idle" }
  /** `quiet`: the form that asked shows the progress and the error itself. */
  | { kind: "loading"; name: string; quiet?: boolean }
  | { kind: "error"; name: string; message: string };

/** The calculated columns in the profile; `borrowed`: a shared link brought
 * them, and the visitor's own list is still the saved one. */
type Columns = { list: Calculated[]; borrowed: boolean };

const NO_COLUMNS: Columns = { list: [], borrowed: false };

/** What the current profile was built from: restored when a re-profile fails. */
type ProfileInput = { sheet: string | null; overrides: KindOverrides };

/** Exactly this list, or a look-up by fingerprint: those columns when the
 * backend accepts them, else none and a sentence that says so. */
type AskedColumns = Calculated[] | ((fingerprint: string) => Calculated[]);

type ProfileOptions = {
  /** Keep the profile on screen while the next one loads, and when it fails. */
  keepProfile?: boolean;
  /** The list comes from a shared link. */
  borrowed?: boolean;
  /** A column is added or removed: the caller shows what happens. */
  quiet?: boolean;
};

/** A message to show, or null when another request took over. */
type ProfileOutcome = { profile: ProfileResponse } | { error: string | null };

/**
 * An active join (M17): the joined File is on screen; the main File, its
 * sheet and type changes are kept for "Undo join".
 */
type ActiveJoin = {
  joined: File;
  main: File;
  mainSheet: string | null;
  mainOverrides: KindOverrides;
  mainCalculated: Calculated[];
  recipe: JoinRecipe;
  summary: JoinSummary;
};

/**
 * A link to a Dashboard view (M19): waiting for the file it was made from,
 * open on it, or only a sentence about a link that could not be used.
 */
type LinkState =
  | null
  | { kind: "waiting"; view: SharedView; refused: string | null }
  | { kind: "open"; view: SharedView }
  | { kind: "notice"; text: "unreadable" | "changed" };

/** Take `?sample` and a `#view=` link out of the address, so a reload shows the plain upload page. */
function plainAddress() {
  const url = new URL(window.location.href);
  url.searchParams.delete("sample");
  const hash = tokenFromHash(url.hash) === null ? url.hash : "";
  window.history.replaceState(window.history.state, "", url.pathname + url.search + hash);
}

/** Is this the very file (and sheet) the view was made from? */
async function isFileOf(view: SharedView, file: File): Promise<boolean> {
  return (await tableFingerprint(await file.arrayBuffer(), view.sheet)) === view.fingerprint;
}

/**
 * Upload any table (CSV or XLSX). The backend profiles every column; the
 * user can change column types, then open the explorer or, for sales files,
 * the sales dashboard. The server keeps the parsed table in memory for a
 * while and later calls send its token instead of the file (lib/api); the
 * browser keeps the file to send it again when the server no longer has it.
 */
export function UploadWorkspace() {
  const { t } = useAppText();
  const [file, setFile] = useState<File | null>(null);
  const [sheet, setSheet] = useState<string | null>(null);
  const [overrides, setOverrides] = useState<KindOverrides>({});
  const [profile, setProfile] = useState<ProfileResponse | null>(null);
  const lastGoodRef = useRef<ProfileInput>({ sheet: null, overrides: {} });
  const [columns, setColumns] = useState<Columns>(NO_COLUMNS);
  // Saved columns that do not fit this table any more.
  const [refused, setRefused] = useState(false);
  // The form for a calculated column is open, and where it was opened from.
  const [adding, setAdding] = useState<"profile" | "dashboard" | null>(null);
  // The explorer opens again without its button being pressed: it takes the focus.
  const [returned, setReturned] = useState<{ note: string | null } | null>(null);
  // Bumped on every new profile so the column table drops its draft.
  const [profileKey, setProfileKey] = useState(0);
  const [view, setView] = useState<View>("profile");
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [dragging, setDragging] = useState(false);
  const requestRef = useRef<AbortController | null>(null);
  // The file the server may hold a table for: forgotten when replaced or when the page is left.
  const fileRef = useRef<File | null>(null);
  const [join, setJoin] = useState<ActiveJoin | null>(null);
  const joinRef = useRef<ActiveJoin | null>(null);
  const [link, setLink] = useState<LinkState>(null);
  const inputId = useId();

  function setActiveJoin(next: ActiveJoin | null) {
    joinRef.current = next;
    setJoin(next);
  }

  /** Forget the tables a join keeps alive (main and lookup). */
  function dropJoin() {
    const active = joinRef.current;
    if (!active) return;
    forgetJoinSides(active.recipe);
    forgetTable(active.main);
    setActiveJoin(null);
  }

  /** Leave the shared link: another table comes, or its view was kept or left. */
  function clearLink() {
    if (fileRef.current) dropDraft(fileRef.current);
    setLink(null);
    plainAddress();
  }

  useEffect(() => () => requestRef.current?.abort(), []);

  // Another shared link pasted in this tab changes only the fragment, which loads nothing by itself.
  useEffect(() => {
    const onHashChange = () => {
      if (tokenFromHash(window.location.hash) !== null) window.location.reload();
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  useEffect(() => {
    const onPageHide = () => {
      if (fileRef.current) forgetTable(fileRef.current);
      const active = joinRef.current;
      if (active) {
        forgetJoinSides(active.recipe);
        forgetTable(active.main);
      }
    };
    window.addEventListener("pagehide", onPageHide);
    return () => window.removeEventListener("pagehide", onPageHide);
  }, []);

  /** The visitor's own columns: a shared link leaves the saved list alone. */
  function ownColumns(): Calculated[] {
    if (!columns.borrowed) return columns.list;
    return profile?.fingerprint ? loadCalculated(profile.fingerprint) : [];
  }

  async function runProfile(
    next: File,
    nextSheet: string | null,
    nextOverrides: KindOverrides,
    asked: AskedColumns,
    { keepProfile = false, borrowed = false, quiet = false }: ProfileOptions = {},
  ): Promise<ProfileOutcome> {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    const active = joinRef.current;
    if (active && next !== active.joined && next !== active.main) dropJoin();
    if (fileRef.current && fileRef.current !== next) forgetTable(fileRef.current);
    fileRef.current = next;
    setFile(next);
    setSheet(nextSheet);
    setOverrides(nextOverrides);
    setView("profile");
    setReturned(null);
    if (!quiet) setRefused(false);
    if (!keepProfile || nextSheet !== sheet) setAdding(null);
    if (!keepProfile) setProfile(null);
    setStatus({ kind: "loading", name: next.name, quiet });
    const fetchProfile: FetchProfile = (calculated) =>
      profileDataset(next, { sheet: nextSheet, overrides: nextOverrides, calculated }, controller.signal);
    try {
      const answer =
        typeof asked === "function"
          ? await profileWithSaved(fetchProfile, asked)
          : { profile: await fetchProfile(asked), calculated: asked, refused: false };
      const result = answer.profile;
      // a backend older than v0.15.0 ignores the list without a word
      const list = typeof result.fingerprint === "string" ? answer.calculated : [];
      rememberCalculated(next, list);
      setColumns({ list, borrowed });
      setRefused(answer.refused);
      setProfile(result);
      setSheet(result.sheet);
      lastGoodRef.current = { sheet: result.sheet, overrides: nextOverrides };
      if (!quiet) setProfileKey((k) => k + 1);
      setStatus({ kind: "idle" });
      return { profile: result };
    } catch (error: unknown) {
      if (controller.signal.aborted) return { error: null };
      const message =
        error instanceof ApiError
          ? (calculatedError(t, error.details) ?? errorText(t, error.code, error.message))
          : t.upload.readFailed;
      if (keepProfile) {
        // The profile on screen still matches the last good request: go back
        // to it, and remount the column table so its selects show it too.
        setSheet(lastGoodRef.current.sheet);
        setOverrides(lastGoodRef.current.overrides);
        if (!quiet) setProfileKey((k) => k + 1);
      }
      setStatus(quiet ? { kind: "idle" } : { kind: "error", name: next.name, message });
      return { error: message };
    }
  }

  /** A join finished: the joined table replaces the main one on screen. */
  function joined(next: File, result: JoinResponse, recipe: JoinRecipe) {
    if (!file) return;
    const mainCalculated = ownColumns();
    clearLink();
    requestRef.current?.abort();
    setActiveJoin({
      joined: next,
      main: file,
      mainSheet: sheet,
      mainOverrides: lastGoodRef.current.overrides,
      mainCalculated,
      recipe,
      summary: result.join,
    });
    // The main table stays on the server for "Undo join": not forgotten here.
    fileRef.current = next;
    setFile(next);
    setSheet(null);
    setOverrides({});
    setProfile(result);
    setColumns(NO_COLUMNS);
    setRefused(false);
    setAdding(null);
    lastGoodRef.current = { sheet: null, overrides: {} };
    setProfileKey((k) => k + 1);
    setStatus({ kind: "idle" });
    setView("profile");
    // The join reads the file's own columns: ask for the calculated ones on the joined table.
    const list = mergeLists(mainCalculated, result.fingerprint ? loadCalculated(result.fingerprint) : []);
    if (list.length > 0) void runProfile(next, null, {}, () => list, { keepProfile: true });
  }

  /** Back to the main table, as it was before the join. */
  function undoJoin() {
    const active = joinRef.current;
    if (!active) return;
    setActiveJoin(null);
    forgetJoinSides(active.recipe);
    void runProfile(active.main, active.mainSheet, active.mainOverrides, active.mainCalculated);
  }

  /** Ask for the table with this list; when it works, it is the visitor's own. */
  async function changeColumns(list: Calculated[], change: { added: string } | { removed: string }): Promise<string | null> {
    if (!file) return "";
    const outcome = await runProfile(file, sheet, lastGoodRef.current.overrides, list, { keepProfile: true, quiet: true });
    if ("error" in outcome) return outcome.error ?? "";
    clearLink();
    const { fingerprint } = outcome.profile;
    if (!fingerprint) return null;
    saveCalculated(fingerprint, list);
    if ("removed" in change) {
      forgetColumn(fingerprint, change.removed);
      rememberChoice(file, sheet, null);
    } else {
      const { columns } = outcome.profile;
      const kind = columns.find((column) => column.name === change.added)?.kind;
      if (kind === "number" || kind === "integer") {
        const before = columns.filter((column) => column.name !== change.added);
        const automatic = automaticOf(before, list.map((item) => item.name));
        admitMeasure(file, fingerprint, change.added, automatic);
      }
    }
    askNewLayout(fingerprint);
    return null;
  }

  async function addColumn(item: Calculated): Promise<string | null> {
    const problem = await changeColumns([...ownColumns(), item], { added: item.name });
    if (problem === null) closeForm(fill(t.calculated.added, { name: item.name }));
    return problem;
  }

  const removeColumn = (name: string) =>
    changeColumns(
      ownColumns().filter((item) => item.name !== name),
      { removed: name },
    );

  /** Back to where the form was opened from. */
  function closeForm(note: string | null) {
    if (adding === "dashboard") openExplorer(note);
    setAdding(null);
  }

  function openExplorer(note: string | null) {
    setReturned({ note });
    setView("explore");
  }

  /** The Dashboard of a link was kept as the visitor's own, or left. */
  function leaveShared(kept: boolean) {
    const own = ownColumns();
    clearLink();
    if (!file || !columns.borrowed) return;
    if (kept || JSON.stringify(own) === JSON.stringify(columns.list)) {
      if (kept && profile?.fingerprint) saveCalculated(profile.fingerprint, columns.list);
      setColumns({ list: columns.list, borrowed: false });
      return;
    }
    void (async () => {
      const outcome = await runProfile(file, sheet, overrides, loadCalculated, { keepProfile: true });
      if ("profile" in outcome) openExplorer(null);
    })();
  }

  function pick(files: FileList | null) {
    const next = files?.[0];
    if (!next) return;
    if (link?.kind === "waiting") {
      // a drop is not blocked by the disabled inputs: one check at a time
      if (!busy) void openShared(link.view, next);
      return;
    }
    clearLink();
    void runProfile(next, null, {}, loadCalculated);
  }

  /** The file for a shared view: checked here, sent only when it is the one. */
  async function openShared(view: SharedView, next: File) {
    setStatus({ kind: "loading", name: next.name });
    setLink({ kind: "waiting", view, refused: null });
    let same: boolean;
    try {
      same = await isFileOf(view, next);
    } catch {
      setStatus({ kind: "error", name: next.name, message: t.upload.readFailed });
      return;
    }
    if (!same) {
      setStatus({ kind: "idle" });
      setLink({ kind: "waiting", view, refused: next.name });
      return;
    }
    const outcome = await runProfile(next, view.sheet, view.overrides, view.calculated, { borrowed: true });
    if ("profile" in outcome) {
      setLink({ kind: "open", view });
      setView("explore");
    }
  }

  /**
   * A public sample: the file is fetched (the sales flow and the download
   * need it), but the server is sent its id, and it opens on the Dashboard,
   * with the view of a shared link when there is one.
   */
  async function trySample(id: SampleId, url: string, linked: SharedView | null = null) {
    // Busy from the download on: no second pick can start while this one runs.
    setStatus({ kind: "loading", name: url.split("/").pop() ?? url });
    try {
      const sample = await loadSample(url, linked ? "no-cache" : undefined);
      rememberSample(sample, id);
      const view = linked && (await isFileOf(linked, sample)) ? linked : null;
      if (linked && !view) {
        setLink({ kind: "notice", text: "changed" });
        plainAddress();
      }
      const outcome = view
        ? await runProfile(sample, view.sheet, view.overrides, view.calculated, { borrowed: true })
        : await runProfile(sample, null, {}, loadCalculated);
      if (!("profile" in outcome)) return;
      if (view) setLink({ kind: "open", view });
      setView("explore");
    } catch {
      setStatus({ kind: "error", name: url.split("/").pop() ?? url, message: t.upload.sampleFailed });
    }
  }

  /** What the address asks for: a sample, a shared view, or a view of a sample. */
  async function openAddress(sample: (typeof SAMPLES)[number] | undefined, token: string | null) {
    const view = token === null ? null : await decodeView(token);
    // the address keeps a link that works, so a reload opens it again
    if (!view) plainAddress();
    if (token !== null && !view) setLink({ kind: "notice", text: "unreadable" });
    if (sample) void trySample(sample.id, sample.url, view);
    else if (view) setLink({ kind: "waiting", view, refused: null });
  }

  // Deep link /upload?sample=<id> (landing) and shared views `#view=<token>`:
  // opened once. A sample alone leaves the address when it starts, so a reload
  // shows the plain upload page. Started from a timer, not inside the effect: a
  // Strict Mode re-run clears the first timer and schedules the only one that runs.
  useEffect(() => {
    const id = sampleFromSearch(window.location.search);
    const sample = SAMPLES.find((s) => s.id === id);
    const token = tokenFromHash(window.location.hash);
    if (!sample && token === null) return;
    const timer = window.setTimeout(() => void openAddress(sample, token), 0);
    return () => window.clearTimeout(timer);
    // openAddress only uses state setters and refs; this runs on mount only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const busy = status.kind === "loading";
  const slow = useDelayedFlag(busy, 4000);

  if (file && profile && view === "sales") {
    return (
      <div>
        <BackButton label={t.upload.back} onBack={() => setView("profile")} />
        <div className="mt-6">
          <SalesWorkspace file={file} />
        </div>
      </div>
    );
  }

  if (file && profile && view === "explore") {
    return (
      <Explorer
        file={file}
        sheet={sheet}
        overrides={overrides}
        fingerprint={profile.fingerprint ?? null}
        totalRows={profile.rows}
        cleanedCount={profile.notices.length}
        onBack={() => {
          setReturned(null);
          setView("profile");
        }}
        shared={link?.kind === "open" ? link.view : null}
        notice={
          returned?.note ??
          (link?.kind === "notice" ? t.share[link.text] : refused ? t.calculated.savedRefused : null)
        }
        focusOnOpen={returned !== null}
        onLeaveShared={leaveShared}
        onAddColumn={
          canCalculate(profile)
            ? () => {
                setAdding("dashboard");
                setView("profile");
              }
            : undefined
        }
      />
    );
  }

  const waiting = link?.kind === "waiting" ? link : null;
  const messages = (
    <div aria-live="polite" className={waiting ? "mt-3" : "mt-6 min-h-6"}>
      {status.kind === "loading" && !status.quiet && (
        <>
          <p className="text-fg-soft">{fill(t.upload.reading, { name: status.name })}</p>
          {slow && <p className="mt-1 text-small text-fg-mute">{t.upload.slowHint}</p>}
        </>
      )}
      {status.kind === "error" && (
        <div role="alert" className="border border-warn/60 px-4 py-3">
          <p className="font-medium text-warn">{fill(t.upload.notAccepted, { name: status.name })}</p>
          <p className="mt-1 text-fg-soft">{status.message}</p>
        </div>
      )}
    </div>
  );

  return (
    <div>
      {link?.kind === "notice" && (
        <p role="status" className="mb-8 border border-warn/60 px-4 py-3">
          {t.share[link.text]}
        </p>
      )}
      {waiting && (
        <SharedCard view={waiting.view} refused={waiting.refused} busy={busy} onPick={pick} onIgnore={clearLink}>
          {messages}
        </SharedCard>
      )}
      <section id="sample" aria-labelledby={`${inputId}-samples`}>
        <h2 id={`${inputId}-samples`} className="text-lg font-semibold">
          {t.upload.samplesTitle}
        </h2>
        <ul className="mt-3 grid gap-3 md:grid-cols-3">
          {SAMPLES.map((sample) => (
            <li key={sample.id} className="flex flex-col gap-3 border border-line px-4 py-4">
              <p className="font-medium">{t.upload.samples[sample.id]}</p>
              <p className="flex-1 text-small text-fg-soft">{t.upload.sampleLines[sample.id]}</p>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <button
                  type="button"
                  className="btn-secondary disabled:cursor-not-allowed disabled:opacity-50"
                  disabled={busy}
                  onClick={() => {
                    clearLink();
                    void trySample(sample.id, sample.url);
                  }}
                >
                  {fill(t.upload.trySample, { label: t.upload.samples[sample.id] })}
                </button>
                <a href={sample.url} download className="link-quiet text-small">
                  {t.upload.download}
                  <span className="sr-only"> {fill(t.upload.downloadSr, { label: t.upload.samples[sample.id] })}</span>
                </a>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <h2 className="mt-8 text-lg font-semibold">{t.upload.ownFile}</h2>
      <div
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          pick(event.dataTransfer.files);
        }}
        className={`mt-3 flex flex-col items-center gap-4 border border-dashed px-6 py-12 text-center transition-colors ${
          dragging ? "border-accent bg-surface" : "border-line"
        }`}
      >
        <p className="text-fg-soft">{t.upload.dropHere}</p>
        <label htmlFor={inputId} className="btn-primary cursor-pointer">
          {t.upload.choose}
        </label>
        <input
          id={inputId}
          type="file"
          accept={ACCEPTED_FILES}
          className="sr-only"
          disabled={busy}
          onChange={(event) => {
            pick(event.target.files);
            // Allow choosing the same file again after editing it.
            event.target.value = "";
          }}
        />
        <p className="text-small text-fg-mute">
          {t.upload.limits}
        </p>
      </div>

      {!waiting && messages}

      {file && profile && join && join.joined === file && (
        <JoinBanner summary={join.summary} busy={busy} onUndo={undoJoin} />
      )}

      {file && profile && (
        <ProfileView
          key={profileKey}
          profile={profile}
          busy={busy}
          salesAllowed={join === null}
          onSheet={(next) => {
            clearLink();
            void runProfile(file, next, {}, loadCalculated, { keepProfile: true });
          }}
          onOverrides={(next) => {
            clearLink();
            void runProfile(file, sheet, next, columns.borrowed || refused ? loadCalculated : columns.list, { keepProfile: true });
          }}
          onExplore={() => setView("explore")}
          onSales={() => setView("sales")}
          calculated={columns.list}
        />
      )}

      {file && profile && refused && (
        <p role="status" className="mt-10 max-w-2xl border border-warn/60 px-4 py-3">
          {t.calculated.savedRefused}
        </p>
      )}

      {file && profile && canCalculate(profile) && (
        <CalculatedSection
          key={profile.fingerprint}
          profile={profile}
          list={columns.list}
          borrowed={columns.borrowed}
          busy={busy}
          open={adding !== null}
          onOpenChange={(open) => (open ? setAdding("profile") : closeForm(null))}
          onAdd={addColumn}
          onRemove={removeColumn}
        />
      )}

      {file && profile && join === null && (
        <JoinSection
          // the counter alone is also the key of the column table above
          key={`join-${profileKey}`}
          main={file}
          mainSheet={sheet}
          // a join reads the file's own columns
          mainProfile={{
            ...profile,
            columns: profile.columns.filter((column) => !columns.list.some((item) => item.name === column.name)),
          }}
          busy={busy}
          onJoined={joined}
        />
      )}
    </div>
  );
}

function BackButton({ label, onBack }: { label: string; onBack(): void }) {
  return (
    <button type="button" className="link-quiet" onClick={onBack}>
      {label}
    </button>
  );
}
