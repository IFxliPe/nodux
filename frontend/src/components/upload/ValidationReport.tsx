"use client";

import type { DatasetValidationResponse } from "@/lib/api/types";
import { formatCount } from "@/lib/format";
import { fill } from "@/lib/i18n/app";
import { fieldText, issueText } from "@/lib/i18n/app/backendText";
import { useAppText } from "@/lib/i18n/app/useAppText";
import type { Locale } from "@/lib/i18n/locale";

const STATUS_TONE: Record<DatasetValidationResponse["status"], string> = {
  valid: "text-accent",
  has_errors: "text-warn",
  needs_mapping: "text-warn",
};

const DELIMITER_KEY = { ",": "comma", ";": "semicolon", "\t": "tab" } as const;

function formatBytes(bytes: number, locale: Locale): string {
  const oneDecimal = (n: number) => (locale === "en" ? n.toFixed(1) : n.toFixed(1).replace(".", ","));
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${oneDecimal(bytes / 1024)} KB`;
  return `${oneDecimal(bytes / (1024 * 1024))} MB`;
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="border border-line px-4 py-3">
      <dt className="text-small text-fg-mute">{label}</dt>
      <dd className="mt-1 font-display text-2xl font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

/** Read-only view of the backend's validation report. Every number comes from the backend. */
export function ValidationReport({ report }: { report: DatasetValidationResponse }) {
  const { quality, file } = report;
  const { t, locale } = useAppText();
  const v = t.validation;
  const fieldLabel = new Map(report.fields.map((f) => [f.name, fieldText(t, f)]));
  const fmt = (n: number | null) => (n === null ? "—" : formatCount(n, locale));

  return (
    <div className="mt-12 space-y-12">
      <section aria-labelledby="summary-title">
        <h2 id="summary-title" className="text-xl font-semibold">
          {v.summaryTitle}
        </h2>
        <p className={`mt-2 font-medium ${STATUS_TONE[report.status]}`} role="status">
          {v.status[report.status]}
        </p>
        <p className="mt-1 text-small text-fg-mute">
          {fill(v.fileLine, {
            name: file.name,
            size: formatBytes(file.size_bytes, locale),
            encoding: file.encoding.toUpperCase(),
            delimiter: v.delimiter[DELIMITER_KEY[file.delimiter]],
          })}
        </p>
        <dl className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label={v.rowsInFile} value={fmt(quality.total_rows)} />
          <Stat label={v.validRows} value={fmt(quality.valid_rows)} />
          <Stat label={v.rowsWithErrors} value={fmt(quality.invalid_rows)} />
          <Stat label={v.warningsStat} value={fmt(quality.warning_count)} />
        </dl>
        {quality.valid_rows === null && (
          <p className="mt-3 text-small text-fg-mute">
            {v.countsLater}
          </p>
        )}
        {report.notices.length > 0 && (
          <ul className="mt-6 list-disc space-y-1 pl-5 text-small text-fg-soft">
            {report.notices.map((notice) => (
              <li key={notice}>{notice}</li>
            ))}
          </ul>
        )}
      </section>

      {report.issues.length > 0 && (
        <section aria-labelledby="issues-title">
          <h2 id="issues-title" className="text-xl font-semibold">
            {v.issuesTitle}
          </h2>
          <p className="mt-2 text-small text-fg-mute">
            {fill(v.issuesCount, { errors: fmt(quality.error_count), warnings: fmt(quality.warning_count) })}
            {report.issues_truncated && ` ${fill(v.showingFirst, { n: fmt(report.issues.length) })}`} {v.rowsNote}
          </p>
          <ul className="mt-4 max-h-96 divide-y divide-line overflow-y-auto border border-line text-small">
            {report.issues.map((issue, index) => (
              <li key={index} className="flex flex-wrap gap-x-3 gap-y-1 px-4 py-2">
                <span className={issue.severity === "error" ? "text-warn" : "text-fg-mute"}>
                  {issue.severity === "error" ? v.error : v.warning}
                </span>
                <span className="tabular-nums text-fg-mute">
                  {fill(v.rowLine, { row: issue.row, line: issue.line })}
                  {issue.column !== null && ` · ${issue.column}`}
                </span>
                <span className="min-w-0 break-words text-fg">{issueText(t, locale, issue)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="preview-title">
        <h2 id="preview-title" className="text-xl font-semibold">
          {v.previewTitle}
        </h2>
        <p className="mt-2 text-small text-fg-mute">
          {fill(v.previewNote, { n: fmt(report.preview.length), total: fmt(quality.total_rows) })}
        </p>
        <div className="mt-4 overflow-x-auto border border-line" tabIndex={0} aria-label={v.previewAria}>
          <table className="w-full text-left text-small">
            <thead className="bg-surface text-fg-soft">
              <tr>
                {report.columns.map((column) => (
                  <th key={column} scope="col" className="whitespace-nowrap px-3 py-2 font-medium">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {report.preview.map((row, r) => (
                <tr key={r}>
                  {report.columns.map((column, c) => (
                    <td key={column} className="max-w-64 truncate whitespace-nowrap px-3 py-1.5" title={row[c]}>
                      {row[c] ?? ""}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="quality-title">
        <h2 id="quality-title" className="text-xl font-semibold">
          {v.qualityTitle}
        </h2>
        <div className="mt-4 overflow-x-auto border border-line" tabIndex={0} aria-label={v.qualityAria}>
          <table className="w-full text-left text-small">
            <thead className="bg-surface text-fg-soft">
              <tr>
                {[v.qColumn, v.qMapped, v.qLooks, v.qFilled, v.qEmpty, v.qDistinct].map((h) => (
                  <th key={h} scope="col" className="whitespace-nowrap px-3 py-2 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line tabular-nums">
              {quality.columns.map((col) => (
                <tr key={col.name}>
                  <td className="px-3 py-1.5">{col.name}</td>
                  <td className="px-3 py-1.5 text-fg-soft">
                    {col.mapped_field ? fieldLabel.get(col.mapped_field) : "—"}
                  </td>
                  <td className="px-3 py-1.5 text-fg-soft">
                    {Object.hasOwn(v.types, col.inferred_type)
                      ? v.types[col.inferred_type as keyof typeof v.types]
                      : col.inferred_type}
                  </td>
                  <td className="px-3 py-1.5">{fmt(col.non_empty)}</td>
                  <td className={`px-3 py-1.5 ${col.missing > 0 ? "text-warn" : ""}`}>{fmt(col.missing)}</td>
                  <td className="px-3 py-1.5">{fmt(col.distinct)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-small text-fg-mute">
          {fill(v.duplicates, { n: fmt(quality.duplicate_rows) })}
          {quality.distinct_order_ids !== null &&
            ` · ${fill(v.orderIds, { n: fmt(quality.distinct_order_ids) })}`}
          .
        </p>
      </section>
    </div>
  );
}
