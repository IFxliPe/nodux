"use client";

import { useEffect, useId, useState } from "react";

import { ApiError, validateDataset } from "@/lib/api/client";
import type { ColumnMapping, DatasetValidationResponse } from "@/lib/api/types";
import { errorText, fill } from "@/lib/i18n/app";
import { fieldText } from "@/lib/i18n/app/backendText";
import { useAppText } from "@/lib/i18n/app/useAppText";

import { Dashboard } from "@/components/dashboard/Dashboard";

import { ValidationReport } from "./ValidationReport";

/** One validation request: a new object each time the user asks for a check. */
type Request = { mapping?: ColumnMapping };

type State = {
  request: Request | null;
  report: DatasetValidationResponse | null;
  /** ApiError, or null for an unexpected failure; translated at render time. */
  error: ApiError | null | undefined;
};

/**
 * The sales template: validate the file against the sales fields, let the
 * user fix the column mapping, then build the sales dashboard. Moved from
 * UploadWorkspace when the upload became generic (M11b).
 */
export function SalesWorkspace({ file }: { file: File }) {
  const { t } = useAppText();
  // No mapping on the first check: the backend detects the same mapping that
  // made this file a sales template.
  const [request, setRequest] = useState<Request>({});
  const [state, setState] = useState<State>({ request: null, report: null, error: undefined });
  const [draft, setDraft] = useState<ColumnMapping>({});
  const [showDashboard, setShowDashboard] = useState(false);
  const inputId = useId();

  useEffect(() => {
    const controller = new AbortController();
    validateDataset(file, request.mapping, controller.signal)
      .then((report) => {
        setDraft(report.mapping);
        setState({ request, report, error: undefined });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setState({ request, report: null, error: error instanceof ApiError ? error : null });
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
        {loading && <p className="text-fg-soft">{fill(t.validation.checking, { name: file.name })}</p>}
        {!loading && state.error !== undefined && (
          <div role="alert" className="border border-warn/60 px-4 py-3">
            <p className="font-medium text-warn">{fill(t.upload.notAccepted, { name: file.name })}</p>
            <p className="mt-1 text-fg-soft">
              {state.error ? errorText(t, state.error.code, state.error.message) : t.validation.checkFailed}
            </p>
          </div>
        )}
      </div>

      {report && (
        <>
          <section aria-labelledby="mapping-title" className="mt-10">
            <h2 id="mapping-title" className="text-xl font-semibold">
              {t.validation.mappingTitle}
            </h2>
            <p className="mt-2 text-small text-fg-mute">
              {report.mapping_source === "detected"
                ? t.validation.mappingDetected
                : t.validation.mappingYours}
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
                        {fieldText(t, field)}{" "}
                        {field.required ? t.validation.required : t.validation.optional}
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
                        <option value="">{t.validation.notMapped}</option>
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
                {t.validation.checkAgain}
              </button>
            </form>
          </section>
          <section aria-labelledby="dashboard-title" className="mt-12">
            <h2 id="dashboard-title" className="text-xl font-semibold">
              {t.validation.dashboardTitle}
            </h2>
            {!canAnalyze ? (
              <p className="mt-2 text-small text-fg-mute">
                {t.validation.needsFields}
              </p>
            ) : showDashboard && !mappingChanged ? (
              <Dashboard file={file} mapping={report.mapping} />
            ) : (
              <>
                <p className="mt-2 text-small text-fg-mute">
                  {mappingChanged
                    ? t.validation.checkFirst
                    : report.status === "has_errors"
                      ? t.validation.errorsLeftOut
                      : t.validation.figuresNote}
                </p>
                <button
                  type="button"
                  className="btn-primary mt-4 disabled:cursor-not-allowed disabled:opacity-50"
                  disabled={mappingChanged}
                  onClick={() => setShowDashboard(true)}
                >
                  {t.validation.build}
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
