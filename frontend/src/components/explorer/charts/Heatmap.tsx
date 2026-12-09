import { HEATMAP_MAX, heatStyle } from "@/lib/explore/geometry";
import { formatNumber } from "@/lib/format";
import { fill, type AppMessages } from "@/lib/i18n/app";
import type { Locale } from "@/lib/i18n/locale";
import { useAppText } from "@/lib/i18n/app/useAppText";

import { TableView } from "./TableView";

type Props = {
  labels: string[];
  matrix: (number | null)[][];
  /** Spearman (-1..1) is diverging; Cramér's V (0..1) is sequential. */
  diverging: boolean;
  caption: string;
};

function cellText(value: number | null, t: AppMessages, locale: Locale): string {
  return value === null || !Number.isFinite(value) ? t.explorer.notAvailable : formatNumber(value, 2, locale);
}

/**
 * Association matrix as an HTML grid. The value is always written in the
 * cell; the coloured square only repeats it, so colour is never the only cue.
 */
export function Heatmap({ labels, matrix, diverging, caption }: Props) {
  const { t, locale } = useAppText();
  const e = t.explorer;
  const shown = labels.slice(0, HEATMAP_MAX);
  const pairs: { key: string; a: string; b: string; value: number | null }[] = [];
  shown.forEach((a, i) =>
    shown.forEach((b, j) => {
      if (j > i) pairs.push({ key: `${i}-${j}`, a, b, value: matrix[i]?.[j] ?? null });
    }),
  );

  return (
    <div>
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={fill(e.scrollable, { name: caption })}>
        <table className="border-collapse text-small tabular-nums">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              <td />
              {shown.map((label) => (
                <th
                  key={label}
                  scope="col"
                  title={label}
                  className="max-w-[5rem] truncate px-1 pb-2 text-left font-normal text-fg-mute"
                >
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((rowLabel, i) => (
              <tr key={rowLabel}>
                <th
                  scope="row"
                  title={rowLabel}
                  className="max-w-[8rem] truncate pr-2 text-left font-normal text-fg-soft"
                >
                  {rowLabel}
                </th>
                {shown.map((colLabel, j) => {
                  const value = matrix[i]?.[j] ?? null;
                  const style = heatStyle(value, diverging);
                  return (
                    <td key={colLabel} className="h-11 min-w-[3.25rem] border border-line/60 px-1 text-center">
                      <span className="inline-flex items-center gap-1">
                        <span
                          aria-hidden="true"
                          className={`inline-block size-2.5 rounded-sm ${
                            style.tone === "warn" ? "bg-warn" : style.tone === "accent" ? "bg-accent" : ""
                          }`}
                          style={{ opacity: style.opacity }}
                        />
                        <span className={value === null ? "text-fg-mute" : "text-fg"}>{cellText(value, t, locale)}</span>
                      </span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {labels.length > HEATMAP_MAX && (
        <p className="mt-2 text-small text-fg-mute">
          {fill(e.showingFirst, { n: HEATMAP_MAX, total: labels.length })}
        </p>
      )}
      <TableView
        caption={fill(e.perPair, { caption })}
        headers={[e.pair, e.value]}
        rows={pairs.map((p) => ({ key: p.key, cells: [`${p.a} – ${p.b}`, cellText(p.value, t, locale)] }))}
      />
    </div>
  );
}
