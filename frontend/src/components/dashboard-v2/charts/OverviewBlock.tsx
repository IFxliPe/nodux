"use client";

import type { DashboardPack } from "@/lib/api/dashboardTypes";
import type { ColumnKind, ExploreResponse } from "@/lib/api/exploreTypes";
import { completenessText, kindLabel } from "@/lib/explore/text";
import { formatCount } from "@/lib/format";
import { useAppText } from "@/lib/i18n/app/useAppText";

/** Weak files: how the data looks (rows, columns, completeness, kinds). */
export function OverviewBlock({ pack, rows, explore }: { pack: DashboardPack; rows: number; explore: ExploreResponse | null }) {
  const { t, locale } = useAppText();
  const e = t.explorer;
  const overview = explore && explore.filters.length === 0 ? explore.overview : null;
  const kinds = overview ? Object.entries(overview.kinds).filter(([, n]) => n > 0) : [];
  return (
    <div>
      <dl className="dv-facts">
        <div>
          <dt>{e.rows}</dt>
          <dd>{formatCount(rows, locale)}</dd>
        </div>
        <div>
          <dt>{e.columns}</dt>
          <dd>{formatCount(pack.facts.columns, locale)}</dd>
        </div>
        {overview && (
          <div>
            <dt>{e.completeness}</dt>
            <dd>{completenessText(overview, locale)}</dd>
          </div>
        )}
      </dl>
      {kinds.length > 0 && (
        <ul className="dv-kinds">
          {kinds.map(([kind, n]) => (
            <li key={kind}>
              {kindLabel(t, kind as ColumnKind)} <b>{formatCount(n, locale)}</b>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
