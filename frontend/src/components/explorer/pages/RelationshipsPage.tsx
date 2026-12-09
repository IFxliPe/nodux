"use client";

import { useId, useState } from "react";

import { barWidths } from "@/lib/explore/geometry";
import { formatCount, formatNumber } from "@/lib/format";

import { Heatmap } from "../charts/Heatmap";
import type { PageProps } from "./types";

const METHOD = { spearman: "Spearman", cramers_v: "Cramér's V" } as const;

/** Association matrices, strongest pairs and a group comparison picker. */
export function RelationshipsPage({ data }: PageProps) {
  const { relationships, groups } = data;
  const [choice, setChoice] = useState(0);
  const selectId = useId();
  const group = groups[Math.min(choice, groups.length - 1)] ?? null;
  // Bars place means only; negative or missing means get no bar.
  const widths = group ? barWidths(group.groups.map((g) => g.mean ?? 0)) : [];

  return (
    <div className="space-y-10">
      <p className="text-small text-fg-mute">Association, not causation.</p>

      {relationships.measures.length >= 2 && (
        <section aria-labelledby="ex-spearman">
          <h3 id="ex-spearman" className="font-semibold">
            Numeric columns (Spearman, −1 to 1)
          </h3>
          <div className="mt-3">
            <Heatmap
              labels={relationships.measures}
              matrix={relationships.spearman}
              diverging
              caption="Spearman correlation between numeric columns"
            />
          </div>
        </section>
      )}

      {relationships.dimensions.length >= 2 && (
        <section aria-labelledby="ex-cramers">
          <h3 id="ex-cramers" className="font-semibold">
            Categories (Cramér&apos;s V, 0 to 1)
          </h3>
          <div className="mt-3">
            <Heatmap
              labels={relationships.dimensions}
              matrix={relationships.cramers_v}
              diverging={false}
              caption="Cramér's V between category columns"
            />
          </div>
        </section>
      )}

      <section aria-labelledby="ex-pairs">
        <h3 id="ex-pairs" className="font-semibold">
          Strongest pairs
        </h3>
        {relationships.top_pairs.length === 0 ? (
          <p className="mt-3 text-small text-fg-mute">Not enough columns or rows to compare.</p>
        ) : (
          <ul className="ex-focus mt-3 space-y-1 text-small">
            {relationships.top_pairs.map((pair) => (
              <li key={`${pair.a}-${pair.b}-${pair.method}`} className="tabular-nums">
                <span className="text-fg">
                  {pair.a} – {pair.b}
                </span>
                <span className="text-fg-soft">
                  : {METHOD[pair.method]} {formatNumber(pair.value)} (n = {formatCount(pair.n)})
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {group && (
        <section aria-labelledby="ex-groups">
          <h3 id="ex-groups" className="font-semibold">
            Compare groups
          </h3>
          <label htmlFor={selectId} className="mt-3 block text-small text-fg-soft">
            Measure by category
          </label>
          <select
            id={selectId}
            value={Math.min(choice, groups.length - 1)}
            onChange={(event) => setChoice(Number(event.target.value))}
            className="mt-1 min-h-11 w-full max-w-sm border border-line bg-surface px-3 text-fg"
          >
            {groups.map((g, i) => (
              <option key={`${g.measure}-${g.dimension}`} value={i}>
                {g.measure} by {g.dimension}
              </option>
            ))}
          </select>
          <div
            className="mt-4 overflow-x-auto"
            tabIndex={0}
            role="region"
            aria-label={`${group.measure} by ${group.dimension}, scrollable`}
          >
            <table className="w-full min-w-[30rem] text-left text-small tabular-nums">
              <caption className="sr-only">
                {group.measure} by {group.dimension}
              </caption>
              <thead className="text-fg-mute">
                <tr className="border-b border-line">
                  <th scope="col" className="py-2 pr-4 font-normal">{group.dimension}</th>
                  <th scope="col" className="py-2 pr-4 text-right font-normal">Rows</th>
                  <th scope="col" className="py-2 pr-4 text-right font-normal">Mean</th>
                  <th scope="col" className="py-2 pr-4 text-right font-normal">Median</th>
                  <th scope="col" className="w-1/3 py-2 font-normal">
                    <span className="sr-only">Mean as a bar</span>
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
                    <td className="py-2 pr-4 text-right">{formatCount(g.n)}</td>
                    <td className="py-2 pr-4 text-right">{formatNumber(g.mean)}</td>
                    <td className="py-2 pr-4 text-right">{formatNumber(g.median)}</td>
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
