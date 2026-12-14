"use client";

import { useEffect, useRef, useState } from "react";

import { ApiError, exportSummary } from "@/lib/api/client";
import type { AnalysisFilters, ColumnMapping } from "@/lib/api/types";
import { errorText } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";

/**
 * Downloads the figures on screen as a CSV report built by the backend.
 * `filters` must be the filters of the data shown (the analysis answer's
 * own `filters`), so the file always matches what the user is looking at.
 */
export function ExportButton({
  file,
  mapping,
  filters,
  disabled,
}: {
  file: File;
  mapping: ColumnMapping;
  filters: AnalysisFilters;
  disabled: boolean;
}) {
  const { t } = useAppText();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  async function download() {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setBusy(true);
    setError(null);
    try {
      const { blob, filename } = await exportSummary(file, { mapping, filters }, current.signal);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      link.click();
      // Give the browser a moment to start the download before freeing the file.
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      if (current.signal.aborted) return;
      setError(cause instanceof ApiError ? errorText(t, cause.code, cause.message) : t.sales.exportFailed);
    } finally {
      if (!current.signal.aborted) setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <button
        type="button"
        className="btn-primary disabled:cursor-not-allowed disabled:opacity-50"
        disabled={disabled || busy}
        onClick={download}
      >
        {busy ? t.sales.preparing : t.sales.download}
      </button>
      <p aria-live="polite" className="text-small text-fg-mute">
        {error ? (
          <span role="alert" className="text-warn">
            {error}
          </span>
        ) : (
          t.sales.exportNote
        )}
      </p>
    </div>
  );
}
