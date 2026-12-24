"use client";

import { useEffect, useId, useRef, useState } from "react";

import { ApiError, forgetJoinSides, forgetTable, profileDataset } from "@/lib/api/client";
import type { KindOverrides, ProfileResponse } from "@/lib/api/exploreTypes";
import type { JoinRecipe, JoinResponse, JoinSummary } from "@/lib/api/joinTypes";
import { rememberSample } from "@/lib/api/tableTokens";
import { SAMPLES, loadSample, sampleFromSearch, type SampleId } from "@/lib/explore/samples";
import { errorText, fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";
import { useDelayedFlag } from "@/lib/useDelayedFlag";

import { Explorer } from "@/components/explorer/Explorer";

import { JoinBanner } from "./JoinBanner";
import { JoinSection } from "./JoinSection";
import { ProfileView } from "./ProfileView";
import { SalesWorkspace } from "./SalesWorkspace";

type View = "profile" | "explore" | "sales";

type Status =
  | { kind: "idle" }
  | { kind: "loading"; name: string }
  | { kind: "error"; name: string; message: string };

/** What the current profile was built from: restored when a re-profile fails. */
type ProfileInput = { sheet: string | null; overrides: KindOverrides };

/**
 * An active join (M17): the joined File is on screen; the main File, its
 * sheet and type changes are kept for "Undo join".
 */
type ActiveJoin = {
  joined: File;
  main: File;
  mainSheet: string | null;
  mainOverrides: KindOverrides;
  recipe: JoinRecipe;
  summary: JoinSummary;
};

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

  useEffect(() => () => requestRef.current?.abort(), []);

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

  async function runProfile(
    next: File,
    nextSheet: string | null,
    nextOverrides: KindOverrides,
    keepProfile: boolean,
  ): Promise<boolean> {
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
    if (!keepProfile) setProfile(null);
    setStatus({ kind: "loading", name: next.name });
    try {
      const result = await profileDataset(
        next,
        { sheet: nextSheet, overrides: nextOverrides },
        controller.signal,
      );
      setProfile(result);
      setSheet(result.sheet);
      lastGoodRef.current = { sheet: result.sheet, overrides: nextOverrides };
      setProfileKey((k) => k + 1);
      setStatus({ kind: "idle" });
      return true;
    } catch (error: unknown) {
      if (controller.signal.aborted) return false;
      const message =
        error instanceof ApiError ? errorText(t, error.code, error.message) : t.upload.readFailed;
      if (keepProfile) {
        // The profile on screen still matches the last good request: go back
        // to it, and remount the column table so its selects show it too.
        setSheet(lastGoodRef.current.sheet);
        setOverrides(lastGoodRef.current.overrides);
        setProfileKey((k) => k + 1);
      }
      setStatus({ kind: "error", name: next.name, message });
      return false;
    }
  }

  /** A join finished: the joined table replaces the main one on screen. */
  function joined(next: File, result: JoinResponse, recipe: JoinRecipe) {
    if (!file) return;
    requestRef.current?.abort();
    setActiveJoin({
      joined: next,
      main: file,
      mainSheet: sheet,
      mainOverrides: lastGoodRef.current.overrides,
      recipe,
      summary: result.join,
    });
    // The main table stays on the server for "Undo join": not forgotten here.
    fileRef.current = next;
    setFile(next);
    setSheet(null);
    setOverrides({});
    setProfile(result);
    lastGoodRef.current = { sheet: null, overrides: {} };
    setProfileKey((k) => k + 1);
    setStatus({ kind: "idle" });
    setView("profile");
  }

  /** Back to the main table, as it was before the join. */
  function undoJoin() {
    const active = joinRef.current;
    if (!active) return;
    setActiveJoin(null);
    forgetJoinSides(active.recipe);
    void runProfile(active.main, active.mainSheet, active.mainOverrides, false);
  }

  function pick(files: FileList | null) {
    const next = files?.[0];
    if (next) void runProfile(next, null, {}, false);
  }

  /**
   * A public sample: the file is fetched (the sales flow and the download
   * need it), but the server is sent its id, and it opens on the Dashboard.
   */
  async function trySample(id: SampleId, url: string) {
    // Busy from the download on: no second pick can start while this one runs.
    setStatus({ kind: "loading", name: url.split("/").pop() ?? url });
    try {
      const sample = await loadSample(url);
      rememberSample(sample, id);
      if (await runProfile(sample, null, {}, false)) setView("explore");
    } catch {
      setStatus({ kind: "error", name: url.split("/").pop() ?? url, message: t.upload.sampleFailed });
    }
  }

  // Deep link /upload?sample=<id> (landing): open that sample once. The
  // parameter is removed when the sample starts, so a reload shows the plain
  // upload page. Started from a timer, not inside the effect: a Strict Mode
  // re-run clears the first timer and schedules the only one that runs.
  useEffect(() => {
    const id = sampleFromSearch(window.location.search);
    const sample = SAMPLES.find((s) => s.id === id);
    if (!sample) return;
    const timer = window.setTimeout(() => {
      const url = new URL(window.location.href);
      url.searchParams.delete("sample");
      window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
      void trySample(sample.id, sample.url);
    }, 0);
    return () => window.clearTimeout(timer);
    // trySample only uses state setters and refs; this runs on mount only.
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
        totalRows={profile.rows}
        cleanedCount={profile.notices.length}
        onBack={() => setView("profile")}
      />
    );
  }

  return (
    <div>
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
                  onClick={() => void trySample(sample.id, sample.url)}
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
          accept=".csv,.xlsx"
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

      <div aria-live="polite" className="mt-6 min-h-6">
        {status.kind === "loading" && (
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

      {file && profile && join && join.joined === file && (
        <JoinBanner summary={join.summary} busy={busy} onUndo={undoJoin} />
      )}

      {file && profile && (
        <ProfileView
          key={profileKey}
          profile={profile}
          busy={busy}
          salesAllowed={join === null}
          onSheet={(next) => void runProfile(file, next, {}, true)}
          onOverrides={(next) => void runProfile(file, sheet, next, true)}
          onExplore={() => setView("explore")}
          onSales={() => setView("sales")}
        >
          {join === null && (
            <JoinSection
              key={profileKey}
              main={file}
              mainSheet={sheet}
              mainProfile={profile}
              busy={busy}
              onJoined={joined}
            />
          )}
        </ProfileView>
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
