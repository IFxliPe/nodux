"use client";

import type { DashboardPack } from "@/lib/api/dashboardTypes";
import type { Action, DashboardState } from "@/lib/dashboard/state";
import { fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";
import type { PackCube } from "@/lib/pack/cube";

import { labelText } from "./blockText";

/** Chips for the dashboard's own filters (where, time) and the drill path. */
export function FilterBar({
  pack,
  cube,
  state,
  dispatch,
}: {
  pack: DashboardPack;
  cube: PackCube;
  state: DashboardState;
  dispatch(action: Action): void;
}) {
  const { t, locale } = useAppText();
  const d = t.dashboard;
  const grain = pack.facts.grain;
  const dimOf = (column: string) => {
    const index = cube.dimIndex.get(column);
    return index === undefined ? null : cube.dims[index];
  };
  const chips: { key: string; text: string; remove: Action }[] = [];
  const time = cube.dims[0]?.kind === "time" ? cube.dims[0] : null;
  if (state.time !== null && time) {
    const from = labelText(t, locale, time, state.time[0], grain);
    const to = labelText(t, locale, time, state.time[1], grain);
    chips.push({
      key: "time",
      text: fill(d.filterLine, {
        column: time.column,
        values: state.time[0] === state.time[1] ? from : fill(d.timeRange, { from, to }),
      }),
      remove: { type: "setTime", range: null },
    });
  }
  for (const [column, codes] of Object.entries(state.where)) {
    const dim = dimOf(column);
    if (!dim) continue;
    chips.push({
      key: column,
      text: fill(d.filterLine, { column, values: codes.map((c) => labelText(t, locale, dim, c, grain)).join(", ") }),
      remove: { type: "removeFilter", column },
    });
  }
  const steps = state.drill?.steps ?? [];
  if (chips.length === 0 && steps.length === 0) return null;
  return (
    <div className="dv-filters">
      {chips.length > 0 && (
        <ul aria-label={d.filtersLabel} className="dv-filters__chips">
          {chips.map((chip) => (
            <li key={chip.key}>
              <button
                type="button"
                className="dv-fchip"
                aria-label={fill(d.removeFilter, { filter: chip.text })}
                onClick={() => dispatch(chip.remove)}
              >
                {chip.text}
                <span aria-hidden="true">×</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {steps.length > 0 && (
        <nav aria-label={d.breadcrumbs}>
          <ol className="dv-crumbs">
            <li>
              <button type="button" className="dv-crumb" onClick={() => dispatch({ type: "drillTo", depth: 0 })}>
                {d.all}
              </button>
            </li>
            {steps.map((step, i) => {
              const dim = dimOf(step.dimension);
              const text = dim ? labelText(t, locale, dim, step.code, grain) : String(step.code);
              const last = i === steps.length - 1;
              return (
                <li key={`${step.dimension}-${i}`}>
                  <span aria-hidden="true" className="dv-crumbs__sep">›</span>
                  {last ? (
                    <span aria-current="location" className="dv-crumb dv-crumb--here">{text}</span>
                  ) : (
                    <button type="button" className="dv-crumb" onClick={() => dispatch({ type: "drillTo", depth: i + 1 })}>
                      {text}
                    </button>
                  )}
                </li>
              );
            })}
          </ol>
        </nav>
      )}
      <button type="button" className="link-quiet text-small" onClick={() => dispatch({ type: "clearFilters" })}>
        {d.clear}
      </button>
    </div>
  );
}
