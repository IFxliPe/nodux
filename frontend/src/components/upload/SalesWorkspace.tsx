"use client";

import { useEffect, useId, useState } from "react";

import { ApiError, validateDataset } from "@/lib/api/client";
import type { ColumnMapping, DatasetValidationResponse } from "@/lib/api/types";

import { Dashboard } from "@/components/dashboard/Dashboard";

import { ValidationReport } from "./ValidationReport";

/** One validation request: a new object each time the user asks for a check. */
type Request = { mapping?: ColumnMapping };

type State = {
  request: Request | null;
  report: DatasetValidationResponse | null;
  error: string | null;
};

/**
 * The sales template: validate the file against the sales fields, let the
 * user fix the column mapping, then build the sales dashboard. Moved from
 * UploadWorkspace when the upload became generic (M11b).
 */
export function SalesWorkspace({ file }: { file: File }) {
  // No mapping on the first check: the backend detects the same mapping that
  // made this file a sales template.
  const [request, setRequest] = useState<Request>({});
  const [state, setState] = useState<State>({ request: null, report: null, error: null });
  const [draft, setDraft] = useState<ColumnMapping>({});
  const [showDashboard, setShowDashboard] = useState(false);
  const inputId = useId();

  useEffect(() => {
    const controller = new AbortController();
    validateDataset(file, request.mapping, controller.signal)
      .then((report) => {
        setDraft(report.mapping);
        setState({ request, report, error: null });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const message =
          error instanceof ApiError ? error.message : "The file could not be checked.";
        setState({ request, report: null, error: message });
      });
    return () => controller.abort();
  }, [file, request]);

  function check(mapping: ColumnMapping) {
    setShowDashboard(false);
    setRequest({ mapping });
  }

  const loading = state.request !== request;
  const report = loading ? null : state.report;
  const usedColumns = new Set(Object.values(draft).filter((c): c is string => c !== null));
  const canAnalyze =
    report !== null &&
    report.missing_required.length === 0 &&
    (report.quality.valid_rows ?? 0) > 0;
  const mappingChanged =
    report !== null && report.fields.some((f) => (draft[f.name] ?? null) !== report.mapping[f.name]);

  return (
    <div>
      <div aria-live="polite" className="min-h-6">
        {loading && <p className="text-fg-soft">Checking {file.name}…</p>}
        {!loading && state.error !== null && (
          <div role="alert" className="border border-warn/60 px-4 py-3">
            <p className="font-medium text-warn">{file.name} was not accepted</p>
            <p className="mt-1 text-fg-soft">{state.error}</p>
          </div>
        )}
      </div>

      {report && (
        <>
          <section aria-labelledby="mapping-title" className="mt-10">
            <h2 id="mapping-title" className="text-xl font-semibold">
              Column mapping
            </h2>
            <p className="mt-2 text-small text-fg-mute">
              {report.mapping_source === "detected"
                ? "Detected from the column names. Change any field and check again."
                : "Your mapping. Change any field and check again."}
            </p>
            <form
              className="mt-6"
              onSubmit={(event) => {
                event.preventDefault();
                check(draft);
              }}
            >
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {report.fields.map((field) => {
                  const selectId = `${inputId}-${field.name}`;
                  const missing = field.required && !draft[field.name];
                  return (
                    <div key={field.name}>
                      <label htmlFor={selectId} className="block text-small text-fg-soft">
                        {field.label}
                        {field.required ? " (required)" : " (optional)"}
                      </label>
                      <select
                        id={selectId}
                        value={draft[field.name] ?? ""}
                        onChange={(event) =>
                          setDraft({ ...draft, [field.name]: event.target.value || null })
                        }
                        aria-invalid={missing}
                        className={`mt-1 min-h-11 w-full border bg-surface px-3 text-fg ${
                          missing ? "border-warn" : "border-line"
                        }`}
                      >
                        <option value="">Not mapped</option>
                        {report.columns.map((column) => (
                          <option
                            key={column}
                            value={column}
                            disabled={usedColumns.has(column) && draft[field.name] !== column}
                          >
                            {column}
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                })}
              </div>
              <button type="submit" className="btn-primary mt-6 disabled:cursor-not-allowed disabled:opacity-50" disabled={!mappingChanged}>
                Check again with this mapping
              </button>
            </form>
          </section>
          <section aria-labelledby="dashboard-title" className="mt-12">
            <h2 id="dashboard-title" className="text-xl font-semibold">
              Dashboard
            </h2>
            {!canAnalyze ? (
              <p className="mt-2 text-small text-fg-mute">
                The dashboard needs every required field mapped and at least one valid row.
              </p>
            ) : showDashboard && !mappingChanged ? (
              <Dashboard file={file} mapping={report.mapping} />
            ) : (
              <>
                <p className="mt-2 text-small text-fg-mute">
                  {mappingChanged
                    ? "Check the file again with the new mapping before building the dashboard."
                    : report.status === "has_errors"
                      ? "Rows with errors are left out of every figure. The count is shown on the dashboard."
                      : "Revenue, cost, profit and margin, calculated by the backend from the valid rows."}
                </p>
                <button
                  type="button"
                  className="btn-primary mt-4 disabled:cursor-not-allowed disabled:opacity-50"
                  disabled={mappingChanged}
                  onClick={() => setShowDashboard(true)}
                >
                  Build the dashboard
                </button>
              </>
            )}
          </section>
          <ValidationReport report={report} />
        </>
      )}
    </div>
  );
}
