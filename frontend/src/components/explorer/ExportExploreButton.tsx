"use client";

import { useEffect, useRef, useState } from "react";

import { ApiError, exportExplore, type TableOptions } from "@/lib/api/client";
import { errorText } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";

/**
 * Downloads the explorer view as a CSV report built by the backend, with
 * headers in the page language. `options.filters` must be the filters of
 * the data on screen, so the file matches what the user is looking at.
 */
export function ExportExploreButton({
  file,
  options,
  disabled,
}: {
  file: File;
  options: TableOptions;
  disabled: boolean;
}) {
  const { t, locale } = useAppText();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ code: string | null; message: string } | null>(null);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  async function download() {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setBusy(true);
    setError(null);
    try {
      const { blob, filename } = await exportExplore(file, options, locale, current.signal);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      link.click();
      // Give the browser a moment to start the download before freeing the file.
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      if (current.signal.aborted) return;
      setError(
        cause instanceof ApiError ? { code: cause.code, message: cause.message } : { code: null, message: "" },
      );
    } finally {
      if (!current.signal.aborted) setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <button
        type="button"
        className="btn-secondary disabled:cursor-not-allowed disabled:opacity-50"
        disabled={disabled || busy}
        onClick={download}
      >
        {busy ? t.explorer.exporting : t.explorer.exportCsv}
      </button>
      {error && (
        <p role="alert" className="text-small text-warn">
          {error.code ? errorText(t, error.code, error.message) : t.explorer.exportFailed}
        </p>
      )}
    </div>
  );
}
