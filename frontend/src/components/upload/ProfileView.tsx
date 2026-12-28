"use client";

import { useId, useState } from "react";

import {
  OVERRIDE_KINDS,
  type ColumnKind,
  type KindOverrides,
  type ProfileResponse,
} from "@/lib/api/exploreTypes";
import { describeCalculated } from "@/lib/calculated/text";
import type { Calculated } from "@/lib/calculated/types";
import { columnWarningLabel, kindLabel, readingNotes } from "@/lib/explore/text";
import { formatCount, formatPct } from "@/lib/format";
import { fill } from "@/lib/i18n/app";
import { datasetWarningText } from "@/lib/i18n/app/backendText";
import { noticeText } from "@/lib/i18n/app/notices";
import { useAppText } from "@/lib/i18n/app/useAppText";

type Props = {
  profile: ProfileResponse;
  busy: boolean;
  /** False while a join is active: the sales dashboard reads the original file. */
  salesAllowed?: boolean;
  onSheet(sheet: string): void;
  onOverrides(overrides: KindOverrides): void;
  onExplore(): void;
  onSales(): void;
  /** The calculated columns in the profile: their type follows from their definition. */
  calculated: Calculated[];
};

/** Overrides the backend applied, read back from the profile. */
function appliedOverrides(profile: ProfileResponse): KindOverrides {
  const result: KindOverrides = {};
  for (const column of profile.columns) {
    if (column.overridden) result[column.name] = column.kind;
  }
  return result;
}

function sameOverrides(a: KindOverrides, b: KindOverrides): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
}

/**
 * What the backend found in the file: one row per column with its detected
 * type, which the user can change before exploring.
 */
export function ProfileView({
  profile,
  busy,
  salesAllowed = true,
  onSheet,
  onOverrides,
  onExplore,
  onSales,
  calculated,
}: Props) {
  const { t, locale } = useAppText();
  const applied = appliedOverrides(profile);
  const [draft, setDraft] = useState<KindOverrides>(applied);
  const sheetId = useId();
  const definitions = new Map(calculated.map((item) => [item.name, item]));
  const changed = !sameOverrides(draft, applied);

  function setKind(column: string, kind: string) {
    const next = { ...draft };
    if (kind === "") delete next[column];
    else next[column] = kind as ColumnKind;
    setDraft(next);
  }

  return (
    <section aria-labelledby="profile-title" className="mt-10" aria-busy={busy}>
      <h2 id="profile-title" className="text-xl font-semibold">
        {t.profile.title}
      </h2>
      <p className="mt-2 text-fg-soft">
        {fill(t.profile.summary, {
          file: profile.filename,
          rows: formatCount(profile.rows, locale),
          columns: formatCount(profile.columns_count, locale),
        })}
      </p>

      {profile.sheets.length > 1 && (
        <div className="mt-4">
          <label htmlFor={sheetId} className="block text-small text-fg-soft">
            {t.profile.sheet}
          </label>
          <select
            id={sheetId}
            value={profile.sheet ?? ""}
            disabled={busy}
            onChange={(event) => onSheet(event.target.value)}
            className="mt-1 min-h-11 w-full max-w-xs border border-line bg-surface px-3 text-fg"
          >
            {profile.sheets.map((sheet) => (
              <option key={sheet} value={sheet}>
                {sheet}
              </option>
            ))}
          </select>
        </div>
      )}

      {(profile.warnings.length > 0 || profile.notices.length > 0) && (
        <ul className="mt-4 space-y-1 text-small">
          {profile.warnings.map((w, i) => (
            <li key={`w-${i}`} className="text-warn">
              {datasetWarningText(t, locale, w)}
            </li>
          ))}
          {profile.notices.map((n, i) => (
            <li key={`n-${i}`} className="text-fg-soft">
              {noticeText(t, locale, n)}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-6 flex flex-wrap items-start gap-4">
        <button
          type="button"
          className="btn-primary disabled:cursor-not-allowed disabled:opacity-50"
          disabled={busy || changed}
          onClick={onExplore}
        >
          {t.profile.explore}
        </button>
        {salesAllowed && profile.sales_template !== null && (
          <div>
            <button
              type="button"
              className="btn-secondary disabled:cursor-not-allowed disabled:opacity-50"
              disabled={busy || changed}
              onClick={onSales}
            >
              {t.profile.openSales}
            </button>
            <p className="mt-1 text-small text-fg-mute">{t.profile.looksSales}</p>
          </div>
        )}
      </div>
      {changed && (
        <p className="mt-2 text-small text-fg-mute">{t.profile.applyFirst}</p>
      )}

      <form
        className="mt-8"
        onSubmit={(event) => {
          event.preventDefault();
          onOverrides(draft);
        }}
      >
        <div className="overflow-x-auto border border-line">
          <table className="w-full min-w-[40rem] text-left text-small">
            <caption className="sr-only">{t.profile.caption}</caption>
            <thead className="text-fg-mute">
              <tr className="border-b border-line">
                <th scope="col" className="px-3 py-2 font-medium">{t.profile.colColumn}</th>
                <th scope="col" className="px-3 py-2 font-medium">{t.profile.colType}</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">{t.profile.colMissing}</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">{t.profile.colDistinct}</th>
                <th scope="col" className="px-3 py-2 font-medium">{t.profile.colSample}</th>
                <th scope="col" className="px-3 py-2 font-medium">{t.profile.colChange}</th>
              </tr>
            </thead>
            <tbody>
              {profile.columns.map((column) => {
                const definition = definitions.get(column.name);
                const notes = readingNotes(t, column);
                return (
                  <tr key={column.name} className="border-b border-line last:border-b-0 align-top">
                    <th scope="row" className="px-3 py-2 font-medium break-all">
                      {column.name}
                    </th>
                    <td className="px-3 py-2">
                      <span className="whitespace-nowrap">{kindLabel(t, column.kind)}</span>
                      {column.overridden && <span className="text-fg-mute"> {t.profile.changed}</span>}
                      {column.warnings.length > 0 && (
                        <ul className="mt-1 text-warn">
                          {column.warnings.map((code) => (
                            <li key={code}>{columnWarningLabel(t, code)}</li>
                          ))}
                        </ul>
                      )}
                      {notes.length > 0 && (
                        <ul className="mt-1 min-w-44 text-fg-soft">
                          {notes.map((note) => (
                            <li key={note}>{note}</li>
                          ))}
                        </ul>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatPct(column.missing_pct, locale)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatCount(column.distinct, locale)}</td>
                    <td className="px-3 py-2 text-fg-soft">
                      {column.top_values
                        .slice(0, 3)
                        .map((v) => v.value)
                        .join(", ") || "—"}
                    </td>
                    <td className="px-3 py-2">
                      {definition ? (
                        <span className="text-fg-soft break-words">{describeCalculated(t, definition)}</span>
                      ) : (
                        <select
                          aria-label={fill(t.profile.typeOf, { column: column.name })}
                          value={draft[column.name] ?? ""}
                          disabled={busy}
                          onChange={(event) => setKind(column.name, event.target.value)}
                          className="min-h-11 w-full border border-line bg-surface px-2 text-fg"
                        >
                          <option value="">{t.profile.auto}</option>
                          {OVERRIDE_KINDS.map((kind) => (
                            <option key={kind} value={kind}>
                              {kindLabel(t, kind)}
                            </option>
                          ))}
                        </select>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <button
          type="submit"
          className="btn-primary mt-4 disabled:cursor-not-allowed disabled:opacity-50"
          disabled={busy || !changed}
        >
          {t.profile.applyTypes}
        </button>
      </form>
    </section>
  );
}
