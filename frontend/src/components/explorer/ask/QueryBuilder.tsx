"use client";

import { useId, useState, type FormEvent } from "react";

import { TIME_GRAINS, type Agg, type AskQuery } from "@/lib/api/askTypes";
import type { ColumnProfile, FilterClause, FilterOp } from "@/lib/api/exploreTypes";
import { aggsFor, groupableColumns, toQuery, type BuilderState } from "@/lib/ask/builder";

const AGG_TEXT: Record<Agg, string> = {
  count: "count rows",
  sum: "sum",
  mean: "mean (average)",
  median: "median",
  min: "minimum",
  max: "maximum",
  distinct: "distinct values",
};

const OP_TEXT: Record<FilterOp, string> = {
  eq: "is",
  ne: "is not",
  in: "is one of",
  gt: ">",
  gte: "≥",
  lt: "<",
  lte: "≤",
  between: "between",
};

const NUMERIC = new Set(["number", "integer"]);
const DATES = new Set(["date", "datetime"]);
const MAX_FILTER_ROWS = 20;

const selectClass = "mt-1 min-h-11 w-full border border-line bg-surface px-3 text-fg";
const inputClass = "min-h-11 w-full min-w-0 border border-line bg-surface px-3 text-fg";

function opsFor(column: ColumnProfile | undefined): FilterOp[] {
  if (column && (NUMERIC.has(column.kind) || DATES.has(column.kind))) {
    return ["eq", "ne", "gt", "gte", "lt", "lte", "between"];
  }
  return ["eq", "ne", "in"];
}

type Props = {
  columns: ColumnProfile[];
  initial: BuilderState;
  onRun(query: AskQuery): void;
};

/** Step-by-step query builder. "Run" stays disabled until the query is complete. */
export function QueryBuilder({ columns, initial, onRun }: Props) {
  const [state, setState] = useState<BuilderState>(initial);
  const id = useId();
  const usable = columns.filter((c) => c.role !== "ignored");
  const byName = new Map(columns.map((c) => [c.name, c]));
  const groupable = groupableColumns(columns);
  const chosen = state.column ? byName.get(state.column) : undefined;
  const aggs = aggsFor(chosen);
  const needsColumn = state.agg !== "count";
  const columnChoices =
    state.agg && state.agg !== "distinct" && state.agg !== "count"
      ? usable.filter((c) => NUMERIC.has(c.kind))
      : usable;
  const hasDateGroup = state.group_by.some((name) => DATES.has(byName.get(name)?.kind ?? ""));
  const outcome = toQuery(state, columns);

  function update(patch: Partial<BuilderState>) {
    setState((previous) => ({ ...previous, ...patch }));
  }

  function setColumn(name: string) {
    const column = byName.get(name);
    const agg = state.agg && aggsFor(column).includes(state.agg) ? state.agg : null;
    update({ column: name || null, agg });
  }

  function setGroup(index: number, name: string) {
    const next = [...state.group_by];
    if (name) next[index] = name;
    else next.splice(index);
    update({ group_by: next.filter(Boolean) });
  }

  function setFilter(index: number, patch: Partial<FilterClause>) {
    update({ filters: state.filters.map((f, i) => (i === index ? { ...f, ...patch } : f)) });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if ("query" in outcome) onRun(outcome.query);
  }

  return (
    <form onSubmit={submit} aria-label="Query builder" className="border border-line px-4 py-4 sm:px-5">
      <h3 className="font-semibold">Build the question</h3>
      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor={`${id}-agg`} className="block text-small text-fg-soft">
            Aggregation
          </label>
          <select
            id={`${id}-agg`}
            value={state.agg ?? ""}
            onChange={(e) => update({ agg: (e.target.value || null) as Agg | null })}
            className={selectClass}
          >
            <option value="">Choose…</option>
            {aggs.map((agg) => (
              <option key={agg} value={agg}>
                {AGG_TEXT[agg]}
              </option>
            ))}
          </select>
        </div>

        {needsColumn && (
          <div>
            <label htmlFor={`${id}-column`} className="block text-small text-fg-soft">
              Column
            </label>
            <select
              id={`${id}-column`}
              value={state.column ?? ""}
              onChange={(e) => setColumn(e.target.value)}
              className={selectClass}
            >
              <option value="">Choose…</option>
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
            Group by
          </label>
          <select
            id={`${id}-group`}
            value={state.group_by[0] ?? ""}
            onChange={(e) => setGroup(0, e.target.value)}
            className={selectClass}
          >
            <option value="">No grouping</option>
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
              Then by
            </label>
            <select
              id={`${id}-group2`}
              value={state.group_by[1] ?? ""}
              onChange={(e) => setGroup(1, e.target.value)}
              className={selectClass}
            >
              <option value="">Nothing else</option>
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
              Time grain
            </label>
            <select
              id={`${id}-grain`}
              value={state.time_grain ?? ""}
              onChange={(e) => update({ time_grain: (e.target.value || null) as BuilderState["time_grain"] })}
              className={selectClass}
            >
              <option value="">Choose…</option>
              {TIME_GRAINS.map((grain) => (
                <option key={grain} value={grain}>
                  per {grain}
                </option>
              ))}
            </select>
          </div>
        )}

        {state.group_by.length > 0 && !hasDateGroup && (
          <>
            <div>
              <label htmlFor={`${id}-sort`} className="block text-small text-fg-soft">
                Sort
              </label>
              <select
                id={`${id}-sort`}
                value={state.sort ?? "desc"}
                onChange={(e) => update({ sort: e.target.value as BuilderState["sort"] })}
                className={selectClass}
              >
                <option value="desc">Largest first</option>
                <option value="asc">Smallest first</option>
              </select>
            </div>
            <div>
              <label htmlFor={`${id}-limit`} className="block text-small text-fg-soft">
                Limit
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
                className={`mt-1 ${inputClass}`}
              />
            </div>
          </>
        )}
      </div>

      <fieldset className="mt-5">
        <legend className="text-small text-fg-soft">Filters</legend>
        <ul className="mt-2 space-y-3">
          {state.filters.map((clause, index) => {
            const column = byName.get(clause.column);
            const ops = opsFor(column);
            const n = index + 1;
            const values = Array.isArray(clause.value) ? clause.value : [clause.value, ""];
            const listId = `${id}-values-${index}`;
            return (
              <li key={index} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_8rem_minmax(0,1fr)_auto]">
                <select
                  aria-label={`Filter ${n} column`}
                  value={clause.column}
                  onChange={(e) =>
                    setFilter(index, {
                      column: e.target.value,
                      op: opsFor(byName.get(e.target.value)).includes(clause.op) ? clause.op : "eq",
                    })
                  }
                  className={selectClass.replace("mt-1 ", "")}
                >
                  <option value="">Column…</option>
                  {usable.map((c) => (
                    <option key={c.name} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <select
                  aria-label={`Filter ${n} operator`}
                  value={ops.includes(clause.op) ? clause.op : "eq"}
                  onChange={(e) => {
                    const op = e.target.value as FilterOp;
                    const value =
                      op === "between"
                        ? ["", ""]
                        : Array.isArray(clause.value)
                          ? clause.op === "between"
                            ? ""
                            : clause.value.join(", ")
                          : clause.value;
                    setFilter(index, { op, value });
                  }}
                  className={selectClass.replace("mt-1 ", "")}
                >
                  {ops.map((op) => (
                    <option key={op} value={op}>
                      {OP_TEXT[op]}
                    </option>
                  ))}
                </select>
                {clause.op === "between" ? (
                  <div className="flex gap-2">
                    {[0, 1].map((k) => (
                      <input
                        key={k}
                        aria-label={`Filter ${n} ${k === 0 ? "from" : "to"}`}
                        value={String(values[k] ?? "")}
                        placeholder={column && DATES.has(column.kind) ? "YYYY-MM-DD" : ""}
                        onChange={(e) => {
                          const next = [String(values[0] ?? ""), String(values[1] ?? "")];
                          next[k] = e.target.value;
                          setFilter(index, { value: next });
                        }}
                        className={inputClass}
                      />
                    ))}
                  </div>
                ) : (
                  <>
                    <input
                      aria-label={`Filter ${n} value`}
                      list={column?.top_values.length ? listId : undefined}
                      value={Array.isArray(clause.value) ? clause.value.join(", ") : String(clause.value ?? "")}
                      placeholder={
                        clause.op === "in" ? "a, b" : column && DATES.has(column.kind) ? "YYYY-MM-DD" : ""
                      }
                      onChange={(e) => setFilter(index, { value: e.target.value })}
                      className={inputClass}
                    />
                    {column && column.top_values.length > 0 && (
                      <datalist id={listId}>
                        {column.top_values.map((v) => (
                          <option key={v.value} value={v.value} />
                        ))}
                      </datalist>
                    )}
                  </>
                )}
                <button
                  type="button"
                  className="link-quiet min-h-11 text-small"
                  aria-label={`Remove filter ${n}`}
                  onClick={() => update({ filters: state.filters.filter((_, i) => i !== index) })}
                >
                  Remove
                </button>
              </li>
            );
          })}
        </ul>
        {state.filters.length < MAX_FILTER_ROWS && (
          <button
            type="button"
            className="link-quiet mt-2 min-h-11 text-small"
            onClick={() => update({ filters: [...state.filters, { column: "", op: "eq", value: "" }] })}
          >
            + Add a filter
          </button>
        )}
      </fieldset>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button type="submit" className="btn-primary" disabled={!("query" in outcome)}>
          Run
        </button>
        {"missing" in outcome && (
          <p className="text-small text-fg-mute">Missing: {outcome.missing.join(", ")}</p>
        )}
      </div>
    </form>
  );
}
