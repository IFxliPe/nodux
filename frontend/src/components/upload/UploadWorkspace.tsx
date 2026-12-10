"use client";

import { useEffect, useId, useRef, useState } from "react";

import { ApiError, forgetTable, profileDataset } from "@/lib/api/client";
import type { KindOverrides, ProfileResponse } from "@/lib/api/exploreTypes";
import { SAMPLES, loadSample } from "@/lib/explore/samples";
import { errorText, fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";
import { useDelayedFlag } from "@/lib/useDelayedFlag";

import { Explorer } from "@/components/explorer/Explorer";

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
  const inputId = useId();

  useEffect(() => () => requestRef.current?.abort(), []);

  useEffect(() => {
    const onPageHide = () => {
      if (fileRef.current) forgetTable(fileRef.current);
    };
    window.addEventListener("pagehide", onPageHide);
    return () => window.removeEventListener("pagehide", onPageHide);
  }, []);

  async function runProfile(
    next: File,
    nextSheet: string | null,
    nextOverrides: KindOverrides,
    keepProfile: boolean,
  ) {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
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
    } catch (error: unknown) {
      if (controller.signal.aborted) return;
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
    }
  }

  function pick(files: FileList | null) {
    const next = files?.[0];
    if (next) void runProfile(next, null, {}, false);
  }

  async function trySample(url: string) {
    // Busy from the download on: no second pick can start while this one runs.
    setStatus({ kind: "loading", name: url.split("/").pop() ?? url });
    try {
      const sample = await loadSample(url);
      await runProfile(sample, null, {}, false);
    } catch {
      setStatus({ kind: "error", name: url.split("/").pop() ?? url, message: t.upload.sampleFailed });
    }
  }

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
        onBack={() => setView("profile")}
      />
    );
  }

  return (
    <div>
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
        className={`flex flex-col items-center gap-4 border border-dashed px-6 py-12 text-center transition-colors ${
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
        <div id="sample" className="flex flex-col items-center gap-2">
          <p className="text-small text-fg-soft">{t.upload.samplesIntro}</p>
          <ul className="flex flex-wrap justify-center gap-x-6 gap-y-2">
            {SAMPLES.map((sample) => (
              <li key={sample.id} className="flex flex-wrap items-center justify-center gap-x-3">
                <button
                  type="button"
                  className="btn-secondary disabled:cursor-not-allowed disabled:opacity-50"
                  disabled={busy}
                  onClick={() => void trySample(sample.url)}
                >
                  {fill(t.upload.trySample, { label: t.upload.samples[sample.id] })}
                </button>
                <a href={sample.url} download className="link-quiet text-small">
                  {t.upload.download}
                  <span className="sr-only"> {fill(t.upload.downloadSr, { label: t.upload.samples[sample.id] })}</span>
                </a>
              </li>
            ))}
          </ul>
        </div>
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

      {file && profile && (
        <ProfileView
          key={profileKey}
          profile={profile}
          busy={busy}
          onSheet={(next) => void runProfile(file, next, {}, true)}
          onOverrides={(next) => void runProfile(file, sheet, next, true)}
          onExplore={() => setView("explore")}
          onSales={() => setView("sales")}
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
