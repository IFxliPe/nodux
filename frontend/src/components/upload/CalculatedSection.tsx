"use client";

import { useEffect, useId, useRef, useState } from "react";

import type { ColumnProfile, ProfileResponse } from "@/lib/api/exploreTypes";
import { columnSources } from "@/lib/calculated/flow";
import {
  describeCalculated,
  divides,
  insertAt,
  parseEdges,
  proposeEdges,
  proposeName,
  quoteColumn,
} from "@/lib/calculated/text";
import { DATE_PARTS, FORMULA_MAX_CHARS, type Calculated, type DatePart } from "@/lib/calculated/types";
import { fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";

type Kind = Calculated["type"];

type Props = {
  profile: ProfileResponse;
  /** The calculated columns in the profile, in order. */
  list: Calculated[];
  /** They come from a shared link, not from this visitor. */
  borrowed: boolean;
  busy: boolean;
  open: boolean;
  onOpenChange(open: boolean): void;
  /** Null when the column is in the table, else the sentence to show ("" = none). */
  onAdd(item: Calculated): Promise<string | null>;
  onRemove(name: string): Promise<string | null>;
};

const FIELD = "mt-1 block min-h-11 w-full max-w-md border border-line bg-surface px-3 text-fg";
const DISABLED = "disabled:cursor-not-allowed disabled:opacity-50";
/** While a request runs: a disabled button would drop the keyboard focus. */
const WAITING = "aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

/**
 * "Add a calculated column" (M20): a formula, a part of a date or ranges of
 * a number. The backend reads the definition and computes the values; this
 * form only writes it and shows what the backend answers.
 */
export function CalculatedSection({ profile, list, borrowed, busy, open, onOpenChange, onAdd, onRemove }: Props) {
  const { t } = useAppText();
  const c = t.calculated;
  const [said, setSaid] = useState("");
  const [error, setError] = useState("");
  const toggle = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(open);
  /** A Remove button went away with its row: focus moves on after the render. */
  const rowGone = useRef(false);
  const id = useId();

  useEffect(() => {
    if (wasOpen.current && !open) toggle.current?.focus();
    wasOpen.current = open;
  }, [open]);
  useEffect(() => {
    if (!rowGone.current) return;
    rowGone.current = false;
    (toggle.current ?? box.current)?.focus();
  }, [said]);

  async function add(item: Calculated): Promise<string | null> {
    setSaid("");
    setError("");
    const problem = await onAdd(item);
    if (problem === null) setSaid(fill(c.added, { name: item.name }));
    return problem;
  }

  async function remove(name: string) {
    setSaid("");
    setError("");
    const problem = await onRemove(name);
    if (problem !== null) {
      setError(problem);
      return;
    }
    rowGone.current = true;
    setSaid(fill(c.removed, { name }));
  }

  return (
    <div ref={box} tabIndex={-1} className="mt-10 outline-none">
      {list.length > 0 && (
        <section aria-labelledby={`${id}-list`} className="mb-6">
          <h2 id={`${id}-list`} className="text-lg font-semibold">
            {c.title}
          </h2>
          {borrowed && <p className="mt-2 max-w-2xl text-small text-fg-soft">{c.sharedHint}</p>}
          <ul className="mt-3 max-w-2xl border border-line">
            {list.map((item) => (
              <li
                key={item.name}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-line px-3 py-2 last:border-b-0"
              >
                <span className="min-w-0 break-words">
                  <span className="font-medium">{item.name}</span>{" "}
                  <span className="text-small text-fg-soft">{describeCalculated(t, item)}</span>
                </span>
                {!borrowed && (
                  <button
                    type="button"
                    className={`link-quiet min-h-11 text-small ${WAITING}`}
                    aria-label={fill(c.removeNamed, { name: item.name })}
                    aria-disabled={busy}
                    onClick={() => {
                      if (!busy) void remove(item.name);
                    }}
                  >
                    {c.remove}
                  </button>
                )}
              </li>
            ))}
          </ul>
          {error && (
            <p role="alert" className="mt-3 max-w-2xl border border-warn/60 px-4 py-3 text-fg-soft">
              {error}
            </p>
          )}
        </section>
      )}

      {open ? (
        <AddForm
          profile={profile}
          // the link's columns go away when one is added
          except={borrowed ? list.map((item) => item.name) : []}
          busy={busy}
          onAdd={add}
          onCancel={() => onOpenChange(false)}
        />
      ) : (
        <button
          ref={toggle}
          type="button"
          className={`btn-secondary ${DISABLED}`}
          aria-expanded={false}
          disabled={busy}
          onClick={() => {
            setSaid("");
            onOpenChange(true);
          }}
        >
          {c.toggle}
        </button>
      )}
      <p aria-live="polite" className="mt-2 min-h-5 text-small text-fg-soft">
        {said}
      </p>
    </div>
  );
}

/** Mounted while the section is open, so closing it forgets what was typed. */
function AddForm({
  profile,
  except,
  busy,
  onAdd,
  onCancel,
}: {
  profile: ProfileResponse;
  except: string[];
  busy: boolean;
  onAdd(item: Calculated): Promise<string | null>;
  onCancel(): void;
}) {
  const { t, locale } = useAppText();
  const c = t.calculated;
  const { numbers, dates } = columnSources(profile, except);
  const usable: Record<Kind, boolean> = {
    formula: numbers.length > 0,
    date_part: dates.length > 0,
    ranges: numbers.length > 0,
  };
  const [picked, setKind] = useState<Kind>("formula");
  const kind = usable[picked] ? picked : numbers.length > 0 ? "formula" : "date_part";
  /** Null until the visitor types one: then the proposal follows the fields. */
  const [name, setName] = useState<string | null>(null);
  const [formula, setFormula] = useState("");
  const [dateName, setDateName] = useState(dates[0]?.name ?? "");
  const [part, setPart] = useState<DatePart>("month");
  const [numberName, setNumberName] = useState(numbers[0]?.name ?? "");
  const [edges, setEdges] = useState<string | null>(null);
  const [error, setError] = useState("");
  const title = useRef<HTMLHeadingElement>(null);
  const field = useRef<HTMLInputElement>(null);
  /** Where the caret goes once an inserted name is on screen. */
  const caret = useRef<number | null>(null);
  const id = useId();

  // Opening replaces the button that was pressed: focus moves to the title.
  useEffect(() => {
    title.current?.focus();
  }, []);
  useEffect(() => {
    if (caret.current === null) return;
    field.current?.focus();
    field.current?.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [formula]);

  // the columns can change under the form: another type, a removed column
  const date = dates.find((column) => column.name === dateName) ?? dates[0];
  const number = numbers.find((column) => column.name === numberName) ?? numbers[0];
  const partOk = (p: DatePart) => p !== "hour" || date?.kind === "datetime";
  const chosenPart = partOk(part) ? part : "month";
  const shownEdges = edges ?? (number?.numeric ? proposeEdges(number.numeric).join("; ") : "");
  const proposal =
    kind === "date_part"
      ? c.parts[chosenPart].toLowerCase()
      : kind === "ranges"
        ? fill(c.rangeName, { column: number?.name ?? "" })
        : null;
  const taken = profile.columns.map((column) => column.name);
  const shownName = name ?? (proposal === null ? "" : proposeName(proposal, taken));

  function insert(column: string) {
    const input = field.current;
    const start = input?.selectionStart ?? formula.length;
    const next = insertAt(formula, start, input?.selectionEnd ?? start, quoteColumn(column));
    if (next.text.length > FORMULA_MAX_CHARS) return;
    caret.current = next.caret;
    setFormula(next.text);
  }

  function definition(): Calculated | null {
    const called = shownName.trim();
    if (kind === "formula") return { type: kind, name: called, formula };
    if (kind === "date_part") return { type: kind, name: called, column: date.name, part: chosenPart, locale };
    const limits = parseEdges(shownEdges);
    return limits && { type: kind, name: called, column: number.name, edges: limits };
  }

  async function submit() {
    const item = definition();
    setError(item ? "" : c.reasons.bad_edges);
    if (!item) return;
    const problem = await onAdd(item);
    if (problem !== null) setError(problem);
  }

  const example = numbers.slice(0, 2).map((column) => quoteColumn(column.name));
  const errorId = `${id}-error`;

  return (
    <form
      noValidate
      aria-labelledby={`${id}-title`}
      aria-busy={busy}
      className="border border-line px-4 py-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy) void submit();
      }}
    >
      <h2 id={`${id}-title`} ref={title} tabIndex={-1} className="text-lg font-semibold outline-none">
        {c.toggle}
      </h2>
      <p className="mt-2 max-w-2xl text-small text-fg-soft">{c.intro}</p>

      <fieldset className="mt-4">
        <legend className="text-small text-fg-soft">{c.kindLabel}</legend>
        <div className="flex flex-wrap gap-x-6">
          {(["formula", "date_part", "ranges"] as const).map((k) => (
            <label key={k} className={`flex min-h-11 items-center gap-3 ${usable[k] ? "" : "opacity-50"}`}>
              <input
                type="radio"
                name={`${id}-kind`}
                checked={kind === k}
                disabled={!usable[k]}
                onChange={() => {
                  setKind(k);
                  setError("");
                }}
              />
              <span>{c.types[k]}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="mt-3 space-y-4">
        {kind === "formula" && (
          <div>
            <label htmlFor={`${id}-formula`} className="block text-small text-fg-soft">
              {c.formula}
            </label>
            <input
              ref={field}
              id={`${id}-formula`}
              type="text"
              value={formula}
              maxLength={FORMULA_MAX_CHARS}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              aria-describedby={`${id}-formula-hint${error ? ` ${errorId}` : ""}`}
              aria-invalid={error !== ""}
              onChange={(event) => setFormula(event.target.value)}
              className={`${FIELD} max-w-2xl`}
            />
            <div id={`${id}-formula-hint`} className="mt-1 max-w-2xl text-small text-fg-mute">
              <p className="break-words">
                {fill(c.formulaHint, { example: example.length > 1 ? example.join(" * ") : `${example[0]} * 2` })}
              </p>
              <p>{c.blankHint}</p>
              {divides(formula) && <p className="text-fg-soft">{c.ratioHint}</p>}
            </div>
            <p id={`${id}-insert`} className="mt-3 text-small text-fg-soft">
              {c.insert}
            </p>
            <ul aria-labelledby={`${id}-insert`} className="mt-1 flex max-h-48 max-w-2xl flex-wrap gap-2 overflow-y-auto">
              {numbers.map((column) => (
                <li key={column.name} className="max-w-full">
                  <button
                    type="button"
                    className="min-h-11 max-w-full border border-line px-3 text-small break-all text-fg-soft hover:border-accent hover:text-fg"
                    aria-label={fill(c.insertNamed, { name: column.name })}
                    onClick={() => insert(column.name)}
                  >
                    {column.name}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {kind === "date_part" && (
          <>
            <ColumnSelect label={c.dateColumn} columns={dates} value={date?.name ?? ""} onChange={setDateName} />
            <div>
              <label htmlFor={`${id}-part`} className="block text-small text-fg-soft">
                {c.part}
              </label>
              <select
                id={`${id}-part`}
                value={chosenPart}
                onChange={(event) => setPart(event.target.value as DatePart)}
                className={FIELD}
              >
                {DATE_PARTS.map((p) => (
                  <option key={p} value={p} disabled={!partOk(p)}>
                    {c.parts[p]}
                  </option>
                ))}
              </select>
            </div>
          </>
        )}

        {kind === "ranges" && (
          <>
            <ColumnSelect
              label={c.numberColumn}
              columns={numbers}
              value={number?.name ?? ""}
              onChange={(next) => {
                setNumberName(next);
                // limits of another column mean nothing here
                setEdges(null);
              }}
            />
            <div>
              <label htmlFor={`${id}-edges`} className="block text-small text-fg-soft">
                {c.edges}
              </label>
              <input
                id={`${id}-edges`}
                type="text"
                value={shownEdges}
                autoComplete="off"
                aria-describedby={`${id}-edges-hint${error ? ` ${errorId}` : ""}`}
                aria-invalid={error !== ""}
                onChange={(event) => setEdges(event.target.value)}
                className={FIELD}
              />
              <p id={`${id}-edges-hint`} className="mt-1 text-small text-fg-mute">
                {c.edgesHint}
              </p>
            </div>
          </>
        )}

        <div>
          <label htmlFor={`${id}-name`} className="block text-small text-fg-soft">
            {c.name}
          </label>
          <input
            id={`${id}-name`}
            type="text"
            value={shownName}
            autoComplete="off"
            onChange={(event) => setName(event.target.value)}
            className={FIELD}
          />
        </div>
      </div>

      <div aria-live="polite" className="mt-3 min-h-6">
        {busy && <p className="text-fg-soft">{c.adding}</p>}
      </div>
      {error && !busy && (
        <p id={errorId} role="alert" className="mb-3 max-w-2xl border border-warn/60 px-4 py-3 text-fg-soft">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-4">
        <button type="submit" className={`btn-primary ${DISABLED} ${WAITING}`} disabled={!usable[kind]} aria-disabled={busy}>
          {c.add}
        </button>
        <button type="button" className={`link-quiet min-h-11 ${DISABLED}`} disabled={busy} onClick={onCancel}>
          {c.cancel}
        </button>
      </div>
    </form>
  );
}

function ColumnSelect({
  label,
  columns,
  value,
  onChange,
}: {
  label: string;
  columns: ColumnProfile[];
  value: string;
  onChange(name: string): void;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-small text-fg-soft">
        {label}
      </label>
      <select id={id} value={value} onChange={(event) => onChange(event.target.value)} className={FIELD}>
        {columns.map((column) => (
          <option key={column.name} value={column.name}>
            {column.name}
          </option>
        ))}
      </select>
    </div>
  );
}
