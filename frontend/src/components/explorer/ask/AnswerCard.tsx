"use client";

import type { QueryResponse, QueryResult } from "@/lib/api/askTypes";
import type { FilterClause } from "@/lib/api/exploreTypes";
import { describeFilter } from "@/lib/explore/filters";
import { formatCount, formatNumber } from "@/lib/format";
import { interpretationText } from "@/lib/ask/describe";
import { fill } from "@/lib/i18n/app";
import type { Locale } from "@/lib/i18n/locale";
import { useAppText } from "@/lib/i18n/app/useAppText";

import { LineChart } from "../charts/LineChart";
import { TableView } from "../charts/TableView";
import { AnswerBars } from "./AnswerBars";

type Props = {
  response: QueryResponse & { status: "answered"; result: QueryResult; interpretation: string };
  explorerFilters: FilterClause[];
  onEdit(): void;
};

function cellText(value: string | number | null, locale: Locale): string {
  if (value === null) return "—";
  return typeof value === "number" ? formatNumber(value, 2, locale) : value;
}

function asNumber(value: string | number | null): number | null {
  return typeof value === "number" ? value : null;
}

function ResultTable({ result, caption }: { result: QueryResult; caption: string }) {
  const { t, locale } = useAppText();
  return (
    <div className="max-h-96 overflow-auto" tabIndex={0} role="region" aria-label={fill(t.explorer.tableAria, { caption })}>
      <table className="w-full text-left text-small tabular-nums">
        <caption className="sr-only">{caption}</caption>
        <thead className="text-fg-mute">
          <tr className="border-b border-line">
            {result.columns.map((name, i) => (
              <th
                key={name}
                scope="col"
                className={`py-2 pr-4 font-normal ${i === result.columns.length - 1 ? "text-right" : ""}`}
              >
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {result.rows.map((row, r) => (
            <tr key={r} className="border-b border-line/60">
              {row.map((cell, i) =>
                i === row.length - 1 ? (
                  <td key={i} className="py-2 pr-4 text-right">
                    {cellText(cell, locale)}
                  </td>
                ) : (
                  <th key={i} scope="row" className="py-2 pr-4 font-normal text-fg break-all">
                    {cellText(cell, locale)}
                  </th>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** An answered question: what was computed, the figure or chart, and its table. */
export function AnswerCard({ response, explorerFilters, onEdit }: Props) {
  const { t, locale } = useAppText();
  const { result, chart_hint: hint } = response;
  const interpretation = interpretationText(response, t, locale);
  const valueName = result.columns[result.columns.length - 1];
  const queryFilters = response.query?.filters ?? [];
  const empty = result.rows.length === 0;
  const labels = result.rows.map((row) => String(row[0] ?? "—"));
  const values = result.rows.map((row) => asNumber(row[row.length - 1]));

  return (
    <section aria-labelledby="ask-answer-title" className="border border-line bg-surface px-4 py-4 sm:px-5">
      <h3 id="ask-answer-title" className="font-semibold">
        {interpretation}
      </h3>
      {(explorerFilters.length > 0 || queryFilters.length > 0) && (
        <ul className="mt-2 flex flex-wrap gap-2 text-small">
          {explorerFilters.map((clause, i) => (
            <li key={`e-${i}`} className="border border-line px-2 py-0.5 text-fg-soft">
              {fill(t.ask.explorerFilter, { filter: describeFilter(clause) })}
            </li>
          ))}
          {queryFilters.map((clause, i) => (
            <li key={`q-${i}`} className="border border-line px-2 py-0.5 text-fg-soft">
              {fill(t.ask.questionFilter, { filter: describeFilter(clause) })}
            </li>
          ))}
        </ul>
      )}
      {response.unknown.length > 0 && (
        <p className="mt-2 text-small text-fg-mute">
          {fill(t.ask.ignored, { words: response.unknown.join(", ") })}
        </p>
      )}

      <div className="mt-4">
        {empty ? (
          <p className="text-fg-soft">{t.ask.noRows}</p>
        ) : hint === "number" ? (
          <p className="text-4xl font-semibold tabular-nums" data-testid="ask-number">
            {cellText(result.rows[0][result.rows[0].length - 1], locale)}
          </p>
        ) : hint === "bar" ? (
          <AnswerBars labels={labels} values={values} valueName={valueName} />
        ) : hint === "line" ? (
          <LineChart periods={labels} series={values} label={interpretation} />
        ) : (
          <ResultTable result={result} caption={interpretation} />
        )}
      </div>

      {!empty && hint !== "table" && hint !== "line" && (
        <TableView
          caption={interpretation}
          headers={result.columns}
          rows={result.rows.map((row, r) => ({ key: String(r), cells: row.map((cell) => cellText(cell, locale)) }))}
        />
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-small text-fg-mute tabular-nums">
          {fill(t.ask.computedOn, { n: formatCount(result.rows_used, locale) })}
        </p>
        <button type="button" className="btn-secondary" onClick={onEdit}>
          {t.ask.edit}
        </button>
      </div>
    </section>
  );
}
