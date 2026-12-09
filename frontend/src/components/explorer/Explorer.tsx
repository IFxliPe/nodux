"use client";

import { useEffect, useState } from "react";

import { ApiError, exploreDataset } from "@/lib/api/client";
import type { ExploreResponse, FilterClause, KindOverrides } from "@/lib/api/exploreTypes";
import { describeFilter, removeFilter, toggleEq } from "@/lib/explore/filters";
import { formatCount } from "@/lib/format";

import { AskPage } from "./pages/AskPage";
import { ColumnsPage } from "./pages/ColumnsPage";
import { OverviewPage } from "./pages/OverviewPage";
import { RelationshipsPage } from "./pages/RelationshipsPage";
import { TrendsPage } from "./pages/TrendsPage";
import "./explorer.css";

type Page = "overview" | "columns" | "relationships" | "trends" | "ask";

const PAGE_LABEL: Record<Page, string> = {
  overview: "Overview",
  columns: "Columns",
  relationships: "Relationships",
  trends: "Trends",
  ask: "Ask",
};

/** One explore request: a new object for each filter change or retry. */
type Request = { filters: FilterClause[] };

type State = {
  request: Request | null;
  data: ExploreResponse | null;
  error: string | null;
};

type Props = {
  file: File;
  sheet: string | null;
  overrides: KindOverrides;
  totalRows: number;
  onBack(): void;
};

/**
 * The generic explorer. Every figure comes from /explore; a filter change
 * sends the file again with the new filters and the backend recomputes.
 */
export function Explorer({ file, sheet, overrides, totalRows, onBack }: Props) {
  const [request, setRequest] = useState<Request>({ filters: [] });
  const [state, setState] = useState<State>({ request: null, data: null, error: null });
  const [page, setPage] = useState<Page>("overview");
  const filters = request.filters;

  useEffect(() => {
    // Aborting on cleanup means a late answer never overwrites a newer one.
    const controller = new AbortController();
    exploreDataset(file, { sheet, overrides, filters: request.filters }, controller.signal)
      .then((data) => setState({ request, data, error: null }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const message =
          error instanceof ApiError ? error.message : "The explorer could not be built.";
        setState((previous) => ({ request, data: previous.data, error: message }));
      });
    return () => controller.abort();
  }, [file, sheet, overrides, request]);

  const loading = state.request !== request;
  const error = loading ? null : state.error;
  const data = state.data;

  function setFilters(next: FilterClause[]) {
    if (next !== filters) setRequest({ filters: next });
  }
  const onPick = (column: string, value: string) => setFilters(toggleEq(filters, column, value));
  const onClear = () => setFilters([]);

  const pages: Page[] = data?.time
    ? ["overview", "columns", "relationships", "trends", "ask"]
    : ["overview", "columns", "relationships", "ask"];
  // A filter can remove the time series: fall back to the overview.
  const current: Page = pages.includes(page) ? page : "overview";

  return (
    <div className="ex-shell">
      <button type="button" className="link-quiet" onClick={onBack}>
        ← Back to columns
      </button>
      <div className="mt-4 lg:grid lg:grid-cols-[11rem_minmax(0,1fr)] lg:gap-10">
        <nav aria-label="Explorer pages" className="ex-nav">
          <ul className="flex lg:flex-col lg:gap-1">
            {pages.map((p) => (
              <li key={p} className="flex-1">
                <button
                  type="button"
                  aria-current={current === p ? "page" : undefined}
                  onClick={() => setPage(p)}
                  className="ex-nav__item"
                >
                  {PAGE_LABEL[p]}
                </button>
              </li>
            ))}
          </ul>
        </nav>

        <div className="min-w-0">
          <h2 className="text-xl font-semibold">
            {PAGE_LABEL[current]}
            <span className="sr-only"> · explorer</span>
          </h2>
          <p className="mt-1 text-small text-fg-mute">
            {file.name}
            {sheet ? ` · ${sheet}` : ""}
          </p>

          {filters.length > 0 && (
            <div className="mt-4 flex flex-wrap items-center gap-2">
              {filters.map((clause, index) => {
                const text = describeFilter(clause);
                return (
                  <button
                    key={`${clause.column}-${index}`}
                    type="button"
                    aria-label={`Remove filter ${text}`}
                    onClick={() => setFilters(removeFilter(filters, index))}
                    className="ex-chip"
                  >
                    {text}
                    <span aria-hidden="true" className="ml-1.5">×</span>
                  </button>
                );
              })}
              <button type="button" className="link-quiet text-small" onClick={onClear}>
                Clear filters
              </button>
            </div>
          )}

          <div aria-live="polite" className="mt-3 min-h-5 text-small text-fg-soft tabular-nums">
            {data && filters.length > 0 && !loading && (
              <p>
                {formatCount(data.overview.rows)} of {formatCount(totalRows)} rows
              </p>
            )}
            {loading && <p>{data ? "Updating…" : "Building the explorer…"}</p>}
          </div>

          {error && (
            <div role="alert" className="mt-3 border border-warn/60 px-4 py-3">
              <p className="font-medium text-warn">The explorer could not be updated</p>
              <p className="mt-1 text-fg-soft">{error}</p>
              <button
                type="button"
                className="btn-secondary mt-3"
                onClick={() => setRequest({ filters })}
              >
                Try again
              </button>
            </div>
          )}

          {data && (
            <div
              key={current}
              aria-busy={loading}
              className={`ex-page mt-4 transition-opacity ${loading ? "opacity-60" : ""}`}
            >
              {current === "overview" && (
                <OverviewPage data={data} filters={filters} onPick={onPick} onClear={onClear} />
              )}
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
                />
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
