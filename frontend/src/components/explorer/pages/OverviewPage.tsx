import { describeExploreInsight, describeLimitation, kindLabel } from "@/lib/explore/text";
import { useAppText } from "@/lib/i18n/app/useAppText";
import type { ColumnKind } from "@/lib/api/exploreTypes";
import { formatCount, formatPct } from "@/lib/format";

import type { PageProps } from "./types";

/** KPIs, kinds of columns, insights and limitations. */
export function OverviewPage({ data, onClear }: PageProps & { onClear(): void }) {
  const { t } = useAppText();
  const { overview, insights, limitations } = data;
  const kinds = Object.entries(overview.kinds).filter(([, n]) => n > 0);
  const empty = limitations.some((l) => l.code === "no_rows_after_filters");

  return (
    <div className="space-y-10">
      <dl className="grid grid-cols-2 gap-px border border-line bg-line sm:grid-cols-4">
        {[
          ["Rows", formatCount(overview.rows)],
          ["Columns", formatCount(overview.columns)],
          ["Completeness", formatPct(overview.completeness_pct)],
          ["Duplicate rows", formatCount(overview.duplicate_rows)],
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
            Limitations
          </h3>
          <ul className="mt-3 space-y-2">
            {limitations.map((item, i) => (
              <li key={`${item.code}-${i}`} className="border-l-2 border-warn pl-3 text-fg-soft">
                {describeLimitation(item)}
              </li>
            ))}
          </ul>
          {empty && (
            <button type="button" className="btn-primary mt-4" onClick={onClear}>
              Clear filters
            </button>
          )}
        </section>
      )}

      <section aria-labelledby="ex-insights">
        <h3 id="ex-insights" className="font-semibold">
          What stands out
        </h3>
        {insights.length === 0 ? (
          <p className="mt-3 text-small text-fg-mute">Nothing stands out with the current rules.</p>
        ) : (
          <ul className="ex-focus mt-3 space-y-2">
            {insights.map((item, i) => (
              <li key={`${item.code}-${i}`} className="border-l-2 border-accent pl-3 text-fg-soft">
                {describeExploreInsight(item)}
              </li>
            ))}
          </ul>
        )}
      </section>

      {kinds.length > 0 && (
        <section aria-labelledby="ex-kinds">
          <h3 id="ex-kinds" className="font-semibold">
            Column types
          </h3>
          <ul className="mt-3 flex flex-wrap gap-2 text-small">
            {kinds.map(([kind, n]) => (
              <li key={kind} className="border border-line px-3 py-1">
                {kindLabel(t, kind as ColumnKind)}: <span className="tabular-nums">{formatCount(n)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
