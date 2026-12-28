"use client";

import { useRef, type ReactNode } from "react";

import type { AskQuery, QueryResponse, QueryResult } from "@/lib/api/askTypes";
import type { FilterClause } from "@/lib/api/exploreTypes";
import { describeFilter } from "@/lib/explore/filters";
import { formatCount, formatNumber } from "@/lib/format";
import {
  answerHeaders,
  formatValue,
  interpretationText,
  isShare,
  rowsMissingText,
  shareOf,
  shareShort,
} from "@/lib/ask/describe";
import { fill } from "@/lib/i18n/app";
import type { Locale } from "@/lib/i18n/locale";
import { useAppText } from "@/lib/i18n/app/useAppText";

import { LineChart } from "../charts/LineChart";
import { TableView } from "../charts/TableView";
import { AnswerBars } from "./AnswerBars";
import { ReadAsList } from "./ReadAsList";

type Props = {
  response: QueryResponse & { status: "answered"; result: QueryResult; interpretation: string };
  explorerFilters: FilterClause[];
  onEdit(): void;
  /** Runs the query again with the average or the total Ask did not choose; no button without it. */
  onRun?(query: AskQuery): void;
  /** Unique heading id when several answers share a page (dashboard pins). */
  titleId?: string;
  /** Heading level: the dashboard nests answers under block titles. */
  heading?: "h3" | "h4";
  /** Extra buttons next to "Edit" (e.g. "Pin to dashboard"). */
  actions?: ReactNode;
};

function cellText(value: string | number | null, locale: Locale): string {
  if (value === null) return "—";
  return typeof value === "number" ? formatNumber(value, 2, locale) : value;
}

function asNumber(value: string | number | null): number | null {
  return typeof value === "number" ? value : null;
}

/** Groups first, then `numbers` columns on the right. */
function ResultTable({
  headers,
  rows,
  numbers,
  caption,
}: {
  headers: string[];
  rows: string[][];
  numbers: number;
  caption: string;
}) {
  const { t } = useAppText();
  const isNumber = (i: number) => i >= headers.length - numbers;
  return (
    <div className="max-h-96 overflow-auto" tabIndex={0} role="region" aria-label={fill(t.explorer.tableAria, { caption })}>
      <table className="w-full text-left text-small tabular-nums">
        <caption className="sr-only">{caption}</caption>
        <thead className="text-fg-mute">
          <tr className="border-b border-line">
            {headers.map((name, i) => (
              <th key={i} scope="col" className={`py-2 pr-3 last:pr-0 font-normal ${isNumber(i) ? "text-right" : ""}`}>
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            <tr key={r} className="border-b border-line/60">
              {row.map((cell, i) =>
                isNumber(i) ? (
                  <td key={i} className="py-2 pr-3 last:pr-0 text-right">
                    {cell}
                  </td>
                ) : (
                  <th key={i} scope="row" className="py-2 pr-3 last:pr-0 font-normal text-fg break-words">
                    {cell}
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
export function AnswerCard({
  response,
  explorerFilters,
  onEdit,
  onRun,
  titleId = "ask-answer-title",
  heading: Heading = "h3",
  actions,
}: Props) {
  const { t, locale } = useAppText();
  const title = useRef<HTMLHeadingElement>(null);
  const { result, query, chart_hint: hint } = response;
  const interpretation = interpretationText(response, t, locale);
  const headers = query ? answerHeaders(query, t) : result.columns;
  const share = isShare(query) ? query : null;
  const queryFilters = query?.filters ?? [];
  const partFilters = share?.share.part ?? [];
  const empty = result.rows.length === 0;
  const labels = result.rows.map((row) => String(row[0] ?? "—"));
  const values = result.rows.map((row) => asNumber(row[row.length - 1]));
  const format = (value: number | null) => formatValue(value, query, locale);
  const cells = result.rows.map((row) =>
    row.map((cell, i) => (i === row.length - 1 ? format(asNumber(cell)) : cellText(cell, locale))),
  );
  const notes = share
    ? result.rows.map((row) => ({ short: shareShort(row, share, locale) ?? "", full: shareOf(row, share, t, locale) }))
    : undefined;
  const leftOut = rowsMissingText(result.rows_missing, query, t, locale);

  return (
    <section aria-labelledby={titleId} className="border border-line bg-surface px-4 py-4 sm:px-5">
      <Heading id={titleId} ref={title} tabIndex={-1} className="font-semibold">
        {interpretation}
      </Heading>
      {(explorerFilters.length > 0 || partFilters.length > 0 || queryFilters.length > 0) && (
        <ul className="mt-2 flex flex-wrap gap-2 text-small">
          {explorerFilters.map((clause, i) => (
            <li key={`e-${i}`} className="border border-line px-2 py-0.5 text-fg-soft">
              {fill(t.ask.explorerFilter, { filter: describeFilter(clause) })}
            </li>
          ))}
          {partFilters.map((clause, i) => (
            <li key={`p-${i}`} className="border border-line px-2 py-0.5 text-fg-soft">
              {fill(t.ask.partFilter, { filter: describeFilter(clause) })}
            </li>
          ))}
          {queryFilters.map((clause, i) => (
            <li key={`q-${i}`} className="border border-line px-2 py-0.5 text-fg-soft">
              {fill(t.ask.questionFilter, { filter: describeFilter(clause) })}
            </li>
          ))}
        </ul>
      )}
      <ReadAsList
        response={response}
        onRun={
          onRun &&
          ((query) => {
            onRun(query);
            title.current?.focus(); // the button goes away with the new answer
          })
        }
      />
      {response.unknown.length > 0 && (
        <p className="mt-2 text-small text-fg-mute">
          {fill(t.ask.ignored, { words: response.unknown.join(", ") })}
        </p>
      )}

      <div className="mt-4">
        {empty ? (
          <p className="text-fg-soft">{t.ask.noRows}</p>
        ) : hint === "number" ? (
          <>
            <p className="text-4xl font-semibold tabular-nums" data-testid="ask-number">
              {format(values[0])}
            </p>
            {notes && (
              <p className="mt-1 text-fg-soft tabular-nums" data-testid="ask-share">
                {notes[0].full}
              </p>
            )}
          </>
        ) : hint === "bar" ? (
          <AnswerBars
            labels={labels}
            values={values}
            valueName={headers[headers.length - 1]}
            format={format}
            notes={notes}
          />
        ) : hint === "line" ? (
          <LineChart
            periods={labels}
            series={values}
            label={interpretation}
            format={format}
            notes={notes?.map((note) => note.full)}
            table={{ headers, rows: cells }}
          />
        ) : (
          <ResultTable headers={headers} rows={cells} numbers={share ? 3 : 1} caption={interpretation} />
        )}
      </div>

      {!empty && hint !== "table" && hint !== "line" && (
        <TableView
          caption={interpretation}
          headers={headers}
          rows={cells.map((row, r) => ({ key: String(r), cells: row }))}
        />
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-small text-fg-mute tabular-nums">
          {fill(t.ask.computedOn, { n: formatCount(result.rows_used, locale) })}
          {leftOut && <span className="block">{leftOut}</span>}
        </p>
        <div className="flex flex-wrap gap-2">
          {actions}
          <button type="button" className="btn-secondary" onClick={onEdit}>
            {t.ask.edit}
          </button>
        </div>
      </div>
    </section>
  );
}
