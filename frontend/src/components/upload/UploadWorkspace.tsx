"use client";

import { useEffect, useId, useRef, useState } from "react";

import { ApiError, profileDataset } from "@/lib/api/client";
import type { KindOverrides, ProfileResponse } from "@/lib/api/exploreTypes";
import { SAMPLES, loadSample } from "@/lib/explore/samples";

import { Explorer } from "@/components/explorer/Explorer";

import { ProfileView } from "./ProfileView";
import { SalesWorkspace } from "./SalesWorkspace";

type View = "profile" | "explore" | "sales";

type Status =
  | { kind: "idle" }
  | { kind: "loading"; name: string }
  | { kind: "error"; name: string; message: string };

/**
 * Upload any table (CSV or XLSX). The backend profiles every column; the
 * user can change column types, then open the explorer or, for sales files,
 * the sales dashboard. The browser keeps the file and re-sends it on every
 * request: nothing is stored on the server.
 */
export function UploadWorkspace() {
  const [file, setFile] = useState<File | null>(null);
  const [sheet, setSheet] = useState<string | null>(null);
  const [overrides, setOverrides] = useState<KindOverrides>({});
  const [profile, setProfile] = useState<ProfileResponse | null>(null);
  // Bumped on every new profile so the column table drops its draft.
  const [profileKey, setProfileKey] = useState(0);
  const [view, setView] = useState<View>("profile");
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [dragging, setDragging] = useState(false);
  const requestRef = useRef<AbortController | null>(null);
  const inputId = useId();

  useEffect(() => () => requestRef.current?.abort(), []);

  async function runProfile(
    next: File,
    nextSheet: string | null,
    nextOverrides: KindOverrides,
    keepProfile: boolean,
  ) {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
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
      setProfileKey((k) => k + 1);
      setStatus({ kind: "idle" });
    } catch (error: unknown) {
      if (controller.signal.aborted) return;
      const message = error instanceof ApiError ? error.message : "The file could not be read.";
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
      setStatus({ kind: "error", name: url.split("/").pop() ?? url, message: "The sample could not be loaded." });
    }
  }

  const busy = status.kind === "loading";

  if (file && profile && view === "sales") {
    return (
      <div>
        <BackButton onBack={() => setView("profile")} />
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
        <p className="text-fg-soft">Drop a file here, or</p>
        <label htmlFor={inputId} className="btn-primary cursor-pointer">
          Choose a file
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
          CSV or Excel (.xlsx), up to 5 MB, 50,000 rows and 200 columns. The file is read and
          not stored.
        </p>
        <div id="sample" className="flex flex-col items-center gap-2">
          <p className="text-small text-fg-soft">Or try a sample (synthetic data):</p>
          <ul className="flex flex-wrap justify-center gap-x-6 gap-y-2">
            {SAMPLES.map((sample) => (
              <li key={sample.id} className="flex flex-wrap items-center justify-center gap-x-3">
                <button
                  type="button"
                  className="btn-secondary disabled:cursor-not-allowed disabled:opacity-50"
                  disabled={busy}
                  onClick={() => void trySample(sample.url)}
                >
                  Try {sample.label}
                </button>
                <a href={sample.url} download className="link-quiet text-small">
                  Download
                  <span className="sr-only"> {sample.label} sample</span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div aria-live="polite" className="mt-6 min-h-6">
        {status.kind === "loading" && <p className="text-fg-soft">Reading {status.name}…</p>}
        {status.kind === "error" && (
          <div role="alert" className="border border-warn/60 px-4 py-3">
            <p className="font-medium text-warn">{status.name} was not accepted</p>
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

function BackButton({ onBack }: { onBack(): void }) {
  return (
    <button type="button" className="link-quiet" onClick={onBack}>
      ← Back to columns
    </button>
  );
}
