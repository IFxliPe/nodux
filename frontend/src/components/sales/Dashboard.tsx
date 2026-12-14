"use client";

import { useEffect, useId, useState } from "react";

import { ApiError, analyzeDataset } from "@/lib/api/client";
import type {
  AnalysisFilters,
  ColumnMapping,
  DatasetAnalysisResponse,
  GroupMetrics,
} from "@/lib/api/types";
import { formatCount, formatDate, formatMonth, toPlotNumber } from "@/lib/format";
import { errorText, fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";

import { BarList } from "./BarList";
import { ExportButton } from "./ExportButton";
import { GroupTable } from "./GroupTable";
import { InsightList } from "./InsightList";
import { KpiGrid } from "./KpiGrid";
import { TrendChart } from "./TrendChart";

const NO_FILTERS: AnalysisFilters = { date_from: null, date_to: null, categories: [] };

/**
 * The last answer. `request` is the filter object it answers; while it differs
 * from the applied filters, a new request is in flight. `data` keeps the last
 * successful figures so a failed or pending request does not blank the page.
 */
interface State {
  request: AnalysisFilters | null;
  data: DatasetAnalysisResponse | null;
  /** The failed request: the API error, or null code for any other failure. */
  error: { code: string | null; message: string } | null;
}

/** Highest margin first; groups without a margin go last. Display order only. */
function byMargin(groups: GroupMetrics[]): GroupMetrics[] {
  return [...groups].sort((a, b) => {
    if (a.gross_margin === null) return b.gross_margin === null ? 0 : 1;
    if (b.gross_margin === null) return -1;
    return toPlotNumber(b.gross_margin) - toPlotNumber(a.gross_margin);
  });
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="border border-line px-4 py-5 sm:px-6">
      <h3 id={id} className="font-semibold">
        {title}
      </h3>
      <div className="mt-5">{children}</div>
    </section>
  );
}

/**
 * The dashboard for one uploaded file. Every figure comes from the backend
 * analyze endpoint; filters are sent to the backend, which recomputes.
 */
export function Dashboard({ file, mapping }: { file: File; mapping: ColumnMapping }) {
  const { t, locale } = useAppText();
  const s = t.sales;
  const [state, setState] = useState<State>({ request: null, data: null, error: null });
  const [applied, setApplied] = useState<AnalysisFilters>(NO_FILTERS);
  const [draft, setDraft] = useState<AnalysisFilters>(NO_FILTERS);
  // Filter bounds and options come from the first, unfiltered answer.
  const [base, setBase] = useState<DatasetAnalysisResponse | null>(null);
  const formId = useId();

  useEffect(() => {
    const controller = new AbortController();
    analyzeDataset(file, { mapping, filters: applied }, controller.signal)
      .then((data) => {
        setBase((current) => current ?? data);
        setState({ request: applied, data, error: null });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const failure =
          error instanceof ApiError ? { code: error.code, message: error.message } : { code: null, message: "" };
        setState((previous) => ({ request: applied, data: previous.data, error: failure }));
      });
    return () => controller.abort();
  }, [file, mapping, applied]);

  const data = state.data;
  const loading = state.request !== applied;
  const failure = loading ? null : state.error;
  const error = failure
    ? failure.code === null
      ? s.analysisFailed
      : errorText(t, failure.code, failure.message)
    : null;
  const rangeInvalid =
    draft.date_from !== null && draft.date_to !== null && draft.date_from > draft.date_to;
  const changed = JSON.stringify(draft) !== JSON.stringify(applied);
  const filtered = JSON.stringify(applied) !== JSON.stringify(NO_FILTERS);

  function toggleCategory(category: string) {
    const has = draft.categories.includes(category);
    const categories = has
      ? draft.categories.filter((c) => c !== category)
      : [...draft.categories, category].sort();
    setDraft({ ...draft, categories });
  }

  if (!data) {
    return (
      <div aria-live="polite" className="mt-6">
        {error ? (
          <div role="alert" className="border border-warn/60 px-4 py-3">
            <p className="font-medium text-warn">{s.failedTitle}</p>
            <p className="mt-1 text-fg-soft">{error}</p>
            <button type="button" className="btn-primary mt-4" onClick={() => setApplied({ ...applied })}>
              {t.common.retry}
            </button>
          </div>
        ) : (
          <div className="space-y-3" aria-busy="true">
            <p className="text-fg-soft">{fill(s.calculating, { name: file.name })}</p>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {Array.from({ length: 4 }, (_, i) => (
                <div key={i} className="h-24 animate-pulse border border-line bg-surface motion-reduce:animate-none" />
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  const period = base?.period ?? null;
  const empty = data.rows.used === 0;

  return (
    <div className="mt-6 space-y-8">
      <form
        aria-labelledby={`${formId}-title`}
        className="border border-line px-4 py-5 sm:px-6"
        onSubmit={(event) => {
          event.preventDefault();
          // A new object always triggers a request, so this also retries after an error.
          if (!rangeInvalid) setApplied({ ...draft, categories: [...draft.categories] });
        }}
      >
        <h3 id={`${formId}-title`} className="font-semibold">
          {s.filters}
        </h3>
        <div className="mt-4 flex flex-wrap items-end gap-4">
          <label className="block text-small text-fg-soft">
            {s.from}
            <input
              type="date"
              value={draft.date_from ?? ""}
              min={period?.first_date}
              max={period?.last_date}
              onChange={(e) => setDraft({ ...draft, date_from: e.target.value || null })}
              className="mt-1 block min-h-11 border border-line bg-surface px-3 text-fg [color-scheme:dark]"
            />
          </label>
          <label className="block text-small text-fg-soft">
            {s.to}
            <input
              type="date"
              value={draft.date_to ?? ""}
              min={period?.first_date}
              max={period?.last_date}
              onChange={(e) => setDraft({ ...draft, date_to: e.target.value || null })}
              aria-invalid={rangeInvalid}
              className={`mt-1 block min-h-11 border bg-surface px-3 text-fg [color-scheme:dark] ${
                rangeInvalid ? "border-warn" : "border-line"
              }`}
            />
          </label>
        </div>
        {rangeInvalid && (
          <p className="mt-2 text-small text-warn">{s.rangeInvalid}</p>
        )}
        {base && base.categories.length > 0 && (
          <fieldset className="mt-5">
            <legend className="text-small text-fg-soft">
              {s.categories}{" "}
              <span className="text-fg-mute">
                ({draft.categories.length === 0 ? s.allSelected : fill(s.selected, { n: draft.categories.length })})
              </span>
            </legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {base.categories.map((category) => {
                const on = draft.categories.includes(category);
                return (
                  <label
                    key={category}
                    className={`inline-flex min-h-11 cursor-pointer items-center gap-2 border px-3 text-small transition-colors has-[:focus-visible]:ring-1 has-[:focus-visible]:ring-accent ${
                      on ? "border-accent text-fg" : "border-line text-fg-soft"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() => toggleCategory(category)}
                      className="accent-[#9fe8ff]"
                    />
                    {category}
                  </label>
                );
              })}
            </div>
          </fieldset>
        )}
        <div className="mt-5 flex flex-wrap items-center gap-4">
          <button
            type="submit"
            className="btn-primary disabled:cursor-not-allowed disabled:opacity-50"
            disabled={(!changed && !error) || rangeInvalid || loading}
          >
            {error && !changed ? t.common.retry : s.apply}
          </button>
          <button
            type="button"
            className="link-quiet text-small disabled:opacity-50"
            disabled={!filtered && !changed}
            onClick={() => {
              setDraft(NO_FILTERS);
              setApplied(NO_FILTERS);
            }}
          >
            {s.clear}
          </button>
        </div>
      </form>

      <div aria-live="polite">
        {loading && <p className="text-small text-fg-soft">{s.recalculating}</p>}
        {error && (
          <div role="alert" className="border border-warn/60 px-4 py-3">
            <p className="font-medium text-warn">{s.filtersFailed}</p>
            <p className="mt-1 text-fg-soft">
              {fill(s.previousFigures, { error })}
            </p>
          </div>
        )}
      </div>

      <div className={`space-y-8 transition-opacity ${loading ? "opacity-50" : ""}`}>
        <div className="text-small text-fg-mute">
          <p>
            {fill(s.usingRows, {
              used: formatCount(data.rows.used, locale),
              valid: formatCount(data.rows.valid, locale),
            })}
            {data.rows.excluded > 0 && fill(s.excludedRows, { n: formatCount(data.rows.excluded, locale) })}
            {data.period &&
              fill(s.periodRange, {
                from: formatDate(data.period.first_date, locale),
                to: formatDate(data.period.last_date, locale),
              })}
          </p>
          <p className="mt-1">{s.currencyNote}</p>
        </div>

        <ExportButton file={file} mapping={mapping} filters={data.filters} disabled={loading} />

        {data.notices.length > 0 && (
          <ul className="list-disc space-y-1 pl-5 text-small text-fg-soft">
            {data.notices.map((notice) => (
              <li key={notice}>{notice}</li>
            ))}
          </ul>
        )}

        {empty ? (
          <div className="border border-line px-4 py-8 text-center">
            <p className="font-medium">{s.noMatch}</p>
            <p className="mt-1 text-small text-fg-mute">
              {s.noMatchHint}
            </p>
          </div>
        ) : (
          <>
            <KpiGrid summary={data.summary} />
            <InsightList insights={data.insights} filters={data.filters} />
            <Panel title={s.revenueByMonth}>
              <TrendChart months={data.by_month} />
              <GroupTable caption={s.figuresByMonth} keyLabel={s.month} groups={data.by_month} formatKey={(key) => formatMonth(key, locale)} />
            </Panel>
            <div className="grid gap-8 lg:grid-cols-2">
              <Panel title={s.revenueByCategory}>
                <BarList groups={data.by_category} metric="revenue" />
                <GroupTable caption={s.figuresByCategory} keyLabel={s.category} groups={data.by_category} />
              </Panel>
              <Panel title={s.marginByCategory}>
                <BarList groups={byMargin(data.by_category)} metric="gross_margin" />
                <GroupTable caption={s.figuresByMargin} keyLabel={s.category} groups={byMargin(data.by_category)} />
              </Panel>
            </div>
            {data.by_region.length > 0 && (
              <Panel title={s.revenueByRegion}>
                <BarList groups={data.by_region} metric="revenue" />
                <GroupTable caption={s.figuresByRegion} keyLabel={s.region} groups={data.by_region} />
              </Panel>
            )}
          </>
        )}
      </div>
    </div>
  );
}
