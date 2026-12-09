import { completenessText, describeExploreInsight, describeLimitation, kindLabel } from "@/lib/explore/text";
import { fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";
import type { ColumnKind } from "@/lib/api/exploreTypes";
import { formatCount } from "@/lib/format";

import type { PageProps } from "./types";

/** KPIs, kinds of columns, insights and limitations. */
export function OverviewPage({ data, onClear }: PageProps & { onClear(): void }) {
  const { t, locale } = useAppText();
  const e = t.explorer;
  const { overview, insights, limitations } = data;
  const kinds = Object.entries(overview.kinds).filter(([, n]) => n > 0);
  const empty = limitations.some((l) => l.code === "no_rows_after_filters");

  return (
    <div className="space-y-10">
      <dl className="grid grid-cols-2 gap-px border border-line bg-line sm:grid-cols-4">
        {[
          [e.rows, formatCount(overview.rows, locale)],
          [e.columns, formatCount(overview.columns, locale)],
          [e.completeness, completenessText(overview, locale)],
          [e.duplicates, formatCount(overview.duplicate_rows, locale)],
        ].map(([label, value]) => (
          <div key={label} className="bg-page px-4 py-4">
            <dt className="text-small text-fg-mute">{label}</dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>

      {limitations.length > 0 && (
        <section aria-labelledby="ex-limits">
          <h3 id="ex-limits" className="font-semibold">
            {e.limitations}
          </h3>
          <ul className="mt-3 space-y-2">
            {limitations.map((item, i) => (
              <li key={`${item.code}-${i}`} className="border-l-2 border-warn pl-3 text-fg-soft">
                {describeLimitation(item, t, locale)}
              </li>
            ))}
          </ul>
          {empty && (
            <button type="button" className="btn-primary mt-4" onClick={onClear}>
              {e.clearFilters}
            </button>
          )}
        </section>
      )}

      <section aria-labelledby="ex-insights">
        <h3 id="ex-insights" className="font-semibold">
          {e.standsOut}
        </h3>
        {insights.length === 0 ? (
          <p className="mt-3 text-small text-fg-mute">{e.nothingStandsOut}</p>
        ) : (
          <ul className="ex-focus mt-3 space-y-2">
            {insights.map((item, i) => (
              <li key={`${item.code}-${i}`} className="border-l-2 border-accent pl-3 text-fg-soft">
                {describeExploreInsight(item, t, locale)}
              </li>
            ))}
          </ul>
        )}
      </section>

      {kinds.length > 0 && (
        <section aria-labelledby="ex-kinds">
          <h3 id="ex-kinds" className="font-semibold">
            {e.columnTypes}
          </h3>
          <ul className="mt-3 flex flex-wrap gap-2 text-small">
            {kinds.map(([kind, n]) => (
              <li key={kind} className="border border-line px-3 py-1">
                <span className="tabular-nums">
                  {fill(e.kindCount, { kind: kindLabel(t, kind as ColumnKind), n: formatCount(n, locale) })}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
