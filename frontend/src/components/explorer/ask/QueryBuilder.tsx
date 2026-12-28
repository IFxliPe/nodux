"use client";

import { useId, useState, type FormEvent } from "react";

import type { Agg, AskQuery } from "@/lib/api/askTypes";
import type { ColumnProfile } from "@/lib/api/exploreTypes";
import { grainsFor, settledGrain } from "@/lib/explore/dates";
import { aggsFor, asShare, groupableColumns, toQuery, type BuilderState } from "@/lib/ask/builder";
import { missingLabel } from "@/lib/ask/describe";
import { fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";

import { FilterRows } from "./FilterRows";

const NUMERIC = new Set(["number", "integer"]);
const DATES = new Set(["date", "datetime"]);
const MAX_FILTER_ROWS = 20;
/** Same limit as the backend (MAX_PART). */
const MAX_PART_ROWS = 5;
const selectClass = "mt-1 min-h-11 w-full border border-line bg-surface px-3 text-fg";

type Props = {
  columns: ColumnProfile[];
  initial: BuilderState;
  onRun(query: AskQuery): void;
};

/** Step-by-step query builder. "Run" stays disabled until the query is complete. */
export function QueryBuilder({ columns, initial, onRun }: Props) {
  const { t } = useAppText();
  const a = t.ask;
  const [state, setState] = useState<BuilderState>(initial);
  const id = useId();
  const usable = columns.filter((c) => c.role !== "ignored");
  const byName = new Map(columns.map((c) => [c.name, c]));
  const groupable = groupableColumns(columns);
  const chosen = state.column ? byName.get(state.column) : undefined;
  const aggs = aggsFor(chosen, Boolean(state.share));
  const needsColumn = state.agg !== "count";
  const columnChoices =
    state.agg && state.agg !== "distinct" && state.agg !== "count"
      ? usable.filter((c) => NUMERIC.has(c.kind))
      : usable;
  const dateGroup = state.group_by.map((name) => byName.get(name)).find((c) => c && DATES.has(c.kind));
  const hasDateGroup = dateGroup !== undefined;
  const grains = dateGroup ? grainsFor(dateGroup) : [];
  const outcome = toQuery(state, columns);

  function update(patch: Partial<BuilderState>) {
    setState((previous) => ({ ...previous, ...patch }));
  }

  function setColumn(name: string) {
    const column = byName.get(name);
    const agg = state.agg && aggsFor(column, Boolean(state.share)).includes(state.agg) ? state.agg : null;
    update({ column: name || null, agg });
  }

  function setGroup(index: number, name: string) {
    const next = [...state.group_by];
    if (name) next[index] = name;
    else next.splice(index);
    const column = byName.get(name);
    const dated = column !== undefined && DATES.has(column.kind);
    update({
      group_by: next.filter(Boolean),
      ...(dated ? { time_grain: settledGrain(column, state.time_grain) } : {}),
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if ("query" in outcome) onRun(outcome.query);
  }

  return (
    <form onSubmit={submit} aria-label={a.builderAria} className="border border-line px-4 py-4 sm:px-5">
      <h3 className="font-semibold">{a.builderTitle}</h3>
      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor={`${id}-show`} className="block text-small text-fg-soft">
            {a.showAs}
          </label>
          <select
            id={`${id}-show`}
            value={state.share ? "percentage" : "value"}
            onChange={(e) => setState((previous) => asShare(previous, e.target.value === "percentage"))}
            className={selectClass}
          >
            <option value="value">{a.showAsValue}</option>
            <option value="percentage">{a.sharePercentage}</option>
          </select>
        </div>

        <div>
          <label htmlFor={`${id}-agg`} className="block text-small text-fg-soft">
            {a.aggregation}
          </label>
          <select
            id={`${id}-agg`}
            value={state.agg ?? ""}
            onChange={(e) => update({ agg: (e.target.value || null) as Agg | null })}
            className={selectClass}
          >
            <option value="">{a.choose}</option>
            {aggs.map((agg) => (
              <option key={agg} value={agg}>
                {a.aggs[agg]}
              </option>
            ))}
          </select>
        </div>

        {needsColumn && (
          <div>
            <label htmlFor={`${id}-column`} className="block text-small text-fg-soft">
              {a.column}
            </label>
            <select
              id={`${id}-column`}
              value={state.column ?? ""}
              onChange={(e) => setColumn(e.target.value)}
              className={selectClass}
            >
              <option value="">{a.choose}</option>
              {columnChoices.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        )}

        <div>
          <label htmlFor={`${id}-group`} className="block text-small text-fg-soft">
            {a.groupBy}
          </label>
          <select
            id={`${id}-group`}
            value={state.group_by[0] ?? ""}
            onChange={(e) => setGroup(0, e.target.value)}
            className={selectClass}
          >
            <option value="">{a.noGrouping}</option>
            {groupable.map((c) => (
              <option key={c.name} value={c.name}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        {state.group_by.length > 0 && !hasDateGroup && (
          <div>
            <label htmlFor={`${id}-group2`} className="block text-small text-fg-soft">
              {a.thenBy}
            </label>
            <select
              id={`${id}-group2`}
              value={state.group_by[1] ?? ""}
              onChange={(e) => setGroup(1, e.target.value)}
              className={selectClass}
            >
              <option value="">{a.nothingElse}</option>
              {groupable
                .filter((c) => c.name !== state.group_by[0] && !DATES.has(c.kind))
                .map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name}
                  </option>
                ))}
            </select>
          </div>
        )}

        {hasDateGroup && (
          <div>
            <label htmlFor={`${id}-grain`} className="block text-small text-fg-soft">
              {a.timeGrain}
            </label>
            <select
              id={`${id}-grain`}
              value={state.time_grain ?? ""}
              onChange={(e) => update({ time_grain: (e.target.value || null) as BuilderState["time_grain"] })}
              className={selectClass}
            >
              <option value="">{a.choose}</option>
              {grains.map((grain) => (
                <option key={grain} value={grain}>
                  {a.perGrain[grain]}
                </option>
              ))}
            </select>
          </div>
        )}

        {state.group_by.length > 0 && !hasDateGroup && (
          <>
            <div>
              <label htmlFor={`${id}-sort`} className="block text-small text-fg-soft">
                {a.sort}
              </label>
              <select
                id={`${id}-sort`}
                value={state.sort ?? "desc"}
                onChange={(e) => update({ sort: e.target.value as BuilderState["sort"] })}
                className={selectClass}
              >
                <option value="desc">{a.largestFirst}</option>
                <option value="asc">{a.smallestFirst}</option>
              </select>
            </div>
            <div>
              <label htmlFor={`${id}-limit`} className="block text-small text-fg-soft">
                {a.limit}
              </label>
              <input
                id={`${id}-limit`}
                type="number"
                inputMode="numeric"
                min={1}
                max={50}
                placeholder="10"
                value={state.limit ?? ""}
                onChange={(e) => {
                  const n = Number.parseInt(e.target.value, 10);
                  update({ limit: Number.isFinite(n) ? Math.min(50, Math.max(1, n)) : null });
                }}
                className={selectClass}
              />
            </div>
          </>
        )}
      </div>

      {state.share && (
        <FilterRows
          columns={usable}
          clauses={state.share.part}
          onChange={(part) => update({ share: { part } })}
          legend={a.partLegend}
          hint={a.partHint}
          addLabel={a.addPart}
          labels={a.partRows}
          max={MAX_PART_ROWS}
        />
      )}
      <FilterRows
        columns={usable}
        clauses={state.filters}
        onChange={(filters) => update({ filters })}
        legend={a.filters}
        addLabel={a.addFilter}
        labels={a.filterRows}
        max={MAX_FILTER_ROWS}
      />

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button type="submit" className="btn-primary" disabled={!("query" in outcome)}>
          {a.run}
        </button>
        {"missing" in outcome && (
          <p className="text-small text-fg-mute">
            {fill(a.missing, { items: outcome.missing.map((item) => missingLabel(t, item)).join(", ") })}
          </p>
        )}
      </div>
    </form>
  );
}
