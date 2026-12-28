"use client";

import { useId } from "react";

import type { ColumnProfile, FilterClause, FilterOp } from "@/lib/api/exploreTypes";
import { dateFormatOf } from "@/lib/explore/dates";
import { fill, type AppMessages } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";

/** Word operators come from the dictionary; comparison signs are the same in every language. */
function opText(t: AppMessages, op: FilterOp): string {
  return Object.hasOwn(t.ask.ops, op) ? t.ask.ops[op as keyof AppMessages["ask"]["ops"]] : OP_SIGN[op] ?? op;
}

const OP_SIGN: Partial<Record<FilterOp, string>> = {
  gt: ">",
  gte: "≥",
  lt: "<",
  lte: "≤",
};

const NUMERIC = new Set(["number", "integer"]);
const DATES = new Set(["date", "datetime"]);

const selectClass = "min-h-11 w-full border border-line bg-surface px-3 text-fg";
const inputClass = "min-h-11 w-full min-w-0 border border-line bg-surface px-3 text-fg";

function opsFor(column: ColumnProfile | undefined): FilterOp[] {
  if (column && (NUMERIC.has(column.kind) || DATES.has(column.kind))) {
    return ["eq", "ne", "gt", "gte", "lt", "lte", "between"];
  }
  return ["eq", "ne", "in"];
}

type Props = {
  columns: ColumnProfile[];
  clauses: FilterClause[];
  onChange(clauses: FilterClause[]): void;
  legend: string;
  hint?: string;
  addLabel: string;
  /** Accessible names of the fields of row {n}: two lists can be on the page. */
  labels: AppMessages["ask"]["filterRows"];
  max: number;
};

/** Conditions of the builder, one row each: column, operator, value. */
export function FilterRows({ columns, clauses, onChange, legend, hint, addLabel, labels, max }: Props) {
  const { t } = useAppText();
  const a = t.ask;
  const id = useId();
  const byName = new Map(columns.map((c) => [c.name, c]));

  function setRow(index: number, patch: Partial<FilterClause>) {
    onChange(clauses.map((clause, i) => (i === index ? { ...clause, ...patch } : clause)));
  }

  return (
    <fieldset className="mt-5">
      <legend className="text-small text-fg-soft">{legend}</legend>
      {hint && <p className="mt-1 text-small text-fg-mute">{hint}</p>}
      <ul className="mt-2 space-y-3">
        {clauses.map((clause, index) => {
          const column = byName.get(clause.column);
          const ops = opsFor(column);
          const n = index + 1;
          const values = Array.isArray(clause.value) ? clause.value : [clause.value, ""];
          const listId = `${id}-values-${index}`;
          return (
            <li key={index} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_8rem_minmax(0,1fr)_auto]">
              <select
                aria-label={fill(labels.column, { n })}
                value={clause.column}
                onChange={(e) =>
                  setRow(index, {
                    column: e.target.value,
                    op: opsFor(byName.get(e.target.value)).includes(clause.op) ? clause.op : "eq",
                  })
                }
                className={selectClass}
              >
                <option value="">{a.columnPlaceholder}</option>
                {columns.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
              <select
                aria-label={fill(labels.operator, { n })}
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
                  setRow(index, { op, value });
                }}
                className={selectClass}
              >
                {ops.map((op) => (
                  <option key={op} value={op}>
                    {opText(t, op)}
                  </option>
                ))}
              </select>
              {clause.op === "between" ? (
                <div className="flex gap-2">
                  {[0, 1].map((k) => (
                    <input
                      key={k}
                      aria-label={fill(k === 0 ? labels.from : labels.to, { n })}
                      value={String(values[k] ?? "")}
                      placeholder={column && DATES.has(column.kind) ? dateFormatOf(column) : ""}
                      onChange={(e) => {
                        const next = [String(values[0] ?? ""), String(values[1] ?? "")];
                        next[k] = e.target.value;
                        setRow(index, { value: next });
                      }}
                      className={inputClass}
                    />
                  ))}
                </div>
              ) : (
                <>
                  <input
                    aria-label={fill(labels.value, { n })}
                    list={column?.top_values.length ? listId : undefined}
                    value={Array.isArray(clause.value) ? clause.value.join(", ") : String(clause.value ?? "")}
                    placeholder={
                      clause.op === "in" ? "a, b" : column && DATES.has(column.kind) ? dateFormatOf(column) : ""
                    }
                    onChange={(e) => setRow(index, { value: e.target.value })}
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
                aria-label={fill(labels.remove, { n })}
                onClick={() => onChange(clauses.filter((_, i) => i !== index))}
              >
                {a.remove}
              </button>
            </li>
          );
        })}
      </ul>
      {clauses.length < max && (
        <button
          type="button"
          className="link-quiet mt-2 min-h-11 text-small"
          onClick={() => onChange([...clauses, { column: "", op: "eq", value: "" }])}
        >
          {addLabel}
        </button>
      )}
    </fieldset>
  );
}
