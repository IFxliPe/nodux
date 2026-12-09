"use client";

import { useId, useState } from "react";

import { barWidths } from "@/lib/explore/geometry";
import { formatCount, formatNumber } from "@/lib/format";
import { methodLabel } from "@/lib/explore/text";
import { fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";

import { Heatmap } from "../charts/Heatmap";
import type { PageProps } from "./types";


/** Association matrices, strongest pairs and a group comparison picker. */
export function RelationshipsPage({ data }: PageProps) {
  const { t, locale } = useAppText();
  const e = t.explorer;
  const { relationships, groups } = data;
  const [choice, setChoice] = useState(0);
  const selectId = useId();
  const group = groups[Math.min(choice, groups.length - 1)] ?? null;
  // Bars place means only; negative or missing means get no bar.
  const widths = group ? barWidths(group.groups.map((g) => g.mean ?? 0)) : [];

  return (
    <div className="space-y-10">
      <p className="text-small text-fg-mute">{e.notCausation}</p>

      {relationships.measures.length >= 2 && (
        <section aria-labelledby="ex-spearman">
          <h3 id="ex-spearman" className="font-semibold">
            {e.spearmanTitle}
          </h3>
          <div className="mt-3">
            <Heatmap
              labels={relationships.measures}
              matrix={relationships.spearman}
              diverging
              caption={e.spearmanCaption}
            />
          </div>
        </section>
      )}

      {relationships.dimensions.length >= 2 && (
        <section aria-labelledby="ex-cramers">
          <h3 id="ex-cramers" className="font-semibold">
            {e.cramersTitle}
          </h3>
          <div className="mt-3">
            <Heatmap
              labels={relationships.dimensions}
              matrix={relationships.cramers_v}
              diverging={false}
              caption={e.cramersCaption}
            />
          </div>
        </section>
      )}

      <section aria-labelledby="ex-pairs">
        <h3 id="ex-pairs" className="font-semibold">
          {e.strongestPairs}
        </h3>
        {relationships.top_pairs.length === 0 ? (
          <p className="mt-3 text-small text-fg-mute">{e.notEnough}</p>
        ) : (
          <ul className="ex-focus mt-3 space-y-1 text-small">
            {relationships.top_pairs.map((pair) => (
              <li key={`${pair.a}-${pair.b}-${pair.method}`} className="tabular-nums">
                <span className="text-fg">
                  {pair.a} – {pair.b}
                </span>
                <span className="text-fg-soft">
                  {fill(e.pairStat, {
                    method: methodLabel(t, pair.method),
                    value: formatNumber(pair.value, 2, locale),
                    n: formatCount(pair.n, locale),
                  })}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {group && (
        <section aria-labelledby="ex-groups">
          <h3 id="ex-groups" className="font-semibold">
            {e.compareGroups}
          </h3>
          <label htmlFor={selectId} className="mt-3 block text-small text-fg-soft">
            {e.measureByCategory}
          </label>
          <select
            id={selectId}
            value={Math.min(choice, groups.length - 1)}
            onChange={(event) => setChoice(Number(event.target.value))}
            className="mt-1 min-h-11 w-full max-w-sm border border-line bg-surface px-3 text-fg"
          >
            {groups.map((g, i) => (
              <option key={`${g.measure}-${g.dimension}`} value={i}>
                {fill(e.measureBy, { measure: g.measure, dimension: g.dimension })}
              </option>
            ))}
          </select>
          <div
            className="mt-4 overflow-x-auto"
            tabIndex={0}
            role="region"
            aria-label={fill(e.scrollable, { name: fill(e.measureBy, { measure: group.measure, dimension: group.dimension }) })}
          >
            <table className="w-full min-w-[30rem] text-left text-small tabular-nums">
              <caption className="sr-only">
                {fill(e.measureBy, { measure: group.measure, dimension: group.dimension })}
              </caption>
              <thead className="text-fg-mute">
                <tr className="border-b border-line">
                  <th scope="col" className="py-2 pr-4 font-normal">{group.dimension}</th>
                  <th scope="col" className="py-2 pr-4 text-right font-normal">{e.rows}</th>
                  <th scope="col" className="py-2 pr-4 text-right font-normal">{e.mean}</th>
                  <th scope="col" className="py-2 pr-4 text-right font-normal">{e.median}</th>
                  <th scope="col" className="w-1/3 py-2 font-normal">
                    <span className="sr-only">{e.meanBar}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {group.groups.map((g, i) => (
                  <tr key={g.value} className="border-b border-line/60">
                    <th scope="row" className="py-2 pr-4 font-normal text-fg break-all">
                      {g.value}
                      {g.small && <span className="ml-2 text-fg-mute">n &lt; 5</span>}
                    </th>
                    <td className="py-2 pr-4 text-right">{formatCount(g.n, locale)}</td>
                    <td className="py-2 pr-4 text-right">{formatNumber(g.mean, 2, locale)}</td>
                    <td className="py-2 pr-4 text-right">{formatNumber(g.median, 2, locale)}</td>
                    <td className="py-2" aria-hidden="true">
                      {g.mean !== null && widths[i] > 0 && (
                        <span
                          className="block h-3 rounded-r bg-accent"
                          style={{ width: `max(${widths[i]}%, 2px)` }}
                        />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
