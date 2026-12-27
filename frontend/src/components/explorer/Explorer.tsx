"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { ApiError, exploreDataset } from "@/lib/api/client";
import type { ExploreResponse, FilterClause, KindOverrides } from "@/lib/api/exploreTypes";
import { describeFilter, removeFilter, toggleEq } from "@/lib/explore/filters";
import { formatCount } from "@/lib/format";
import { errorText, fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";
import type { SharedView } from "@/lib/share/link";

import { DashboardPage } from "../dashboard/DashboardPage";
import { AskPage, type AskAnswer } from "./pages/AskPage";
import { ColumnsPage } from "./pages/ColumnsPage";
import { RelationshipsPage } from "./pages/RelationshipsPage";
import { ExportExploreButton } from "./ExportExploreButton";
import { TrendsPage } from "./pages/TrendsPage";
import "./explorer.css";

type Page = "dashboard" | "columns" | "relationships" | "trends" | "ask";

/** One explore request: a new object for each filter change or retry. */
type Request = { filters: FilterClause[] };

type State = {
  request: Request | null;
  data: ExploreResponse | null;
  /** The failed request: the API error, or a null code for any other failure. */
  error: { code: string | null; message: string } | null;
};

type Props = {
  file: File;
  sheet: string | null;
  overrides: KindOverrides;
  /** Of the table, from its profile; null on a backend older than v0.15.0. */
  fingerprint: string | null;
  totalRows: number;
  /** Fixes made while reading the file (header found, totals row dropped, ...). */
  cleanedCount?: number;
  onBack(): void;
  /** The view of the link this table was opened with (M19). */
  shared: SharedView | null;
  /** Something to say about that link or the calculated columns, above the page. */
  notice: string | null;
  onLeaveShared(kept: boolean): void;
  /** Opens the form for a calculated column; missing when there is none. */
  onAddColumn?: () => void;
  /** It opened by itself: the focus goes to the page title. */
  focusOnOpen?: boolean;
};

/**
 * The generic explorer. Every figure comes from /explore; a filter change
 * sends the file again with the new filters and the backend recomputes.
 */
export function Explorer({
  file,
  sheet,
  overrides,
  fingerprint,
  totalRows,
  cleanedCount = 0,
  onBack,
  shared,
  notice,
  onLeaveShared,
  onAddColumn,
  focusOnOpen = false,
}: Props) {
  const { t, locale } = useAppText();
  const e = t.explorer;
  const [request, setRequest] = useState<Request>({ filters: [] });
  const [state, setState] = useState<State>({ request: null, data: null, error: null });
  const [page, setPage] = useState<Page>("dashboard");
  const heading = useRef<HTMLHeadingElement>(null);
  // The last Ask answer and what it was computed on. It is shown again after a
  // page switch, and dropped as soon as the file, sheet, types or filters change.
  const [askState, setAskState] = useState<{
    answer: AskAnswer;
    file: File;
    sheet: string | null;
    overrides: KindOverrides;
  } | null>(null);
  useEffect(() => {
    if (focusOnOpen) heading.current?.focus();
  }, [focusOnOpen]);
  const filters = request.filters;
  // The server has one worker, so on the Dashboard its pack goes first: this
  // request leaves when the pack is here or has failed, or as soon as another
  // page is opened. Once started for a table, it stays started.
  const table = useMemo(() => ({ file, sheet, overrides }), [file, sheet, overrides]);
  const [startedFor, setStartedFor] = useState<object | null>(null);
  const start = useCallback(() => setStartedFor(table), [table]);
  const mayStart = startedFor === table || page !== "dashboard";
  const openPage = (next: Page) => {
    if (next !== "dashboard") start();
    setPage(next);
  };
  const askAnswer =
    askState &&
    askState.file === file &&
    askState.sheet === sheet &&
    askState.overrides === overrides &&
    askState.answer.filters === filters
      ? askState.answer
      : null;

  useEffect(() => {
    if (!mayStart) return;
    // Aborting on cleanup means a late answer never overwrites a newer one.
    const controller = new AbortController();
    exploreDataset(file, { sheet, overrides, filters: request.filters }, controller.signal)
      .then((data) => setState({ request, data, error: null }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const failure =
          error instanceof ApiError ? { code: error.code, message: error.message } : { code: null, message: "" };
        setState((previous) => ({ request, data: previous.data, error: failure }));
      });
    return () => controller.abort();
  }, [file, sheet, overrides, request, mayStart]);

  const loading = state.request !== request;
  const failure = loading ? null : state.error;
  const error = failure
    ? failure.code === null
      ? e.buildFailed
      : errorText(t, failure.code, failure.message)
    : null;
  const data = state.data;

  function setFilters(next: FilterClause[]) {
    if (next !== filters) setRequest({ filters: next });
  }
  const onPick = (column: string, value: string) => setFilters(toggleEq(filters, column, value));
  const onClear = () => setFilters([]);

  const pages: Page[] = data?.time
    ? ["dashboard", "columns", "relationships", "trends", "ask"]
    : ["dashboard", "columns", "relationships", "ask"];
  // A filter can remove the time series: fall back to the dashboard.
  const current: Page = pages.includes(page) ? page : "dashboard";
  // The dashboard has its own filters (Other and missing codes have no
  // /explore clause), so the explorer chips, row line and export hide there.
  const onDashboard = current === "dashboard";

  return (
    <div className="ex-shell">
      <button type="button" className="link-quiet" onClick={onBack}>
        {t.upload.back}
      </button>
      <div className="mt-4 lg:grid lg:grid-cols-[11rem_minmax(0,1fr)] lg:gap-10">
        <nav aria-label={e.nav} className="ex-nav">
          <ul className="flex lg:flex-col lg:gap-1">
            {pages.map((p) => (
              <li key={p} className="flex-1">
                <button
                  type="button"
                  aria-current={current === p ? "page" : undefined}
                  onClick={() => openPage(p)}
                  className="ex-nav__item"
                >
                  {e.pages[p]}
                </button>
              </li>
            ))}
          </ul>
        </nav>

        <div className="min-w-0">
          <h2 ref={heading} tabIndex={-1} className="text-xl font-semibold outline-none">
            {e.pages[current]}
            <span className="sr-only">{e.srExplorer}</span>
          </h2>
          <p className="mt-1 text-small text-fg-mute">
            {file.name}
            {sheet ? ` · ${sheet}` : ""}
          </p>
          {cleanedCount > 0 && (
            <p className="mt-1 text-small text-fg-soft" data-testid="cleaned-line">
              {fill(e.cleaned, { count: formatCount(cleanedCount, locale) })}{" "}
              <button type="button" className="link-quiet" onClick={onBack}>
                {e.seeColumns}
              </button>
            </p>
          )}
          {notice && (
            <p role="status" className="mt-3 border border-line px-4 py-3 text-fg-soft">
              {notice}
            </p>
          )}
          {!onDashboard && (
            <div className="mt-3">
              {/* data.filters: the file matches the figures on screen, not a filter still loading. */}
              <ExportExploreButton
                file={file}
                options={{ sheet, overrides, filters: data?.filters ?? filters }}
                disabled={!data || loading}
              />
            </div>
          )}

          {!onDashboard && filters.length > 0 && (
            <div className="mt-4 flex flex-wrap items-center gap-2">
              {filters.map((clause, index) => {
                const text = describeFilter(clause);
                return (
                  <button
                    key={`${clause.column}-${index}`}
                    type="button"
                    aria-label={fill(e.removeFilter, { filter: text })}
                    onClick={() => setFilters(removeFilter(filters, index))}
                    className="ex-chip"
                  >
                    {text}
                    <span aria-hidden="true" className="ml-1.5">×</span>
                  </button>
                );
              })}
              <button type="button" className="link-quiet text-small" onClick={onClear}>
                {e.clearFilters}
              </button>
            </div>
          )}

          <div aria-live="polite" className="mt-3 min-h-5 text-small text-fg-soft tabular-nums">
            {!onDashboard && data && filters.length > 0 && !loading && (
              <p>
                {fill(e.rowsOf, { rows: formatCount(data.overview.rows, locale), total: formatCount(totalRows, locale) })}
              </p>
            )}
            {loading && !onDashboard && <p>{data ? e.updating : e.building}</p>}
          </div>

          {error && (
            <div role="alert" className="mt-3 border border-warn/60 px-4 py-3">
              <p className="font-medium text-warn">{e.updateFailed}</p>
              <p className="mt-1 text-fg-soft">{error}</p>
              <button
                type="button"
                className="btn-secondary mt-3"
                onClick={() => setRequest({ filters })}
              >
                {t.common.retry}
              </button>
            </div>
          )}

          {onDashboard && (
            <div className="ex-page mt-2">
              <DashboardPage
                file={file}
                sheet={sheet}
                overrides={overrides}
                fingerprint={fingerprint}
                onSettled={start}
                explore={data && !loading ? data : null}
                onPickExplore={onPick}
                onClearExploreFilters={onClear}
                onOpenAsk={() => openPage("ask")}
                shared={shared}
                onAddColumn={onAddColumn}
                onLeaveShared={(kept) => {
                  onLeaveShared(kept);
                  // the button that was pressed goes away with the banner
                  heading.current?.focus();
                }}
              />
            </div>
          )}

          {data && !onDashboard && (
            <div
              key={current}
              aria-busy={loading}
              className={`ex-page mt-4 transition-opacity ${loading ? "opacity-60" : ""}`}
            >
              {current === "columns" && <ColumnsPage data={data} filters={filters} onPick={onPick} />}
              {current === "relationships" && (
                <RelationshipsPage data={data} filters={filters} onPick={onPick} />
              )}
              {current === "trends" && <TrendsPage data={data} filters={filters} onPick={onPick} />}
              {current === "ask" && (
                <AskPage
                  file={file}
                  sheet={sheet}
                  overrides={overrides}
                  filters={filters}
                  columns={data.profile.columns}
                  answer={askAnswer}
                  onAnswer={(answer) => setAskState({ answer, file, sheet, overrides })}
                />
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
