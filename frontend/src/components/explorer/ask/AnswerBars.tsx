"use client";

import { useState } from "react";

import { barWidths } from "@/lib/explore/geometry";
import { fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";

type Props = {
  labels: string[];
  values: (number | null)[];
  valueName: string;
  format(value: number | null): string;
  /** The two numbers behind each percentage: next to the bar, and in words. */
  notes?: { short: string; full: string }[];
};

/** One bar per group. Each row can take focus so keyboard users read every value. */
export function AnswerBars({ labels, values, valueName, format, notes }: Props) {
  const { t } = useAppText();
  const reading = (i: number) => (notes ? `${format(values[i])} (${notes[i].full})` : format(values[i]));
  // same width in every row, or the bars would not share a scale
  const width = (texts: string[]) => ({ minWidth: `${Math.max(0, ...texts.map((text) => text.length))}ch` });
  const valueWidth = width(values.map(format));
  const noteWidth = width((notes ?? []).map((note) => note.short));
  const [active, setActive] = useState<number | null>(null);
  const widths = barWidths(values.map((v) => v ?? 0));

  return (
    <div>
      <ul className="ex-focus space-y-1" aria-label={valueName} onMouseLeave={() => setActive(null)}>
        {labels.map((label, i) => (
          <li
            key={`${label}-${i}`}
            tabIndex={0}
            aria-label={fill(t.explorer.periodValue, { period: label, value: reading(i) })}
            onMouseEnter={() => setActive(i)}
            onFocus={() => setActive(i)}
            onBlur={() => setActive(null)}
            className="grid grid-cols-[minmax(0,7rem)_1fr_auto] items-center gap-3 py-1 outline-none focus-visible:ring-1 focus-visible:ring-accent sm:grid-cols-[minmax(0,10rem)_1fr_auto]"
          >
            <span className="truncate text-small text-fg-soft" title={label}>
              {label}
            </span>
            <span className="relative h-3" aria-hidden="true">
              <span
                className="absolute inset-y-0 left-0 rounded-r bg-accent"
                style={{ width: values[i] ? `max(${widths[i]}%, 2px)` : 0 }}
              />
            </span>
            <span className="flex flex-col items-end text-small tabular-nums text-fg sm:flex-row sm:items-baseline sm:gap-3">
              <span className="text-right" style={valueWidth}>
                {format(values[i])}
              </span>
              {notes && (
                <span className="text-right text-fg-mute" style={noteWidth}>
                  {notes[i].short}
                </span>
              )}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-2 min-h-5 text-small text-fg-mute tabular-nums">
        {active !== null ? fill(t.explorer.periodValue, { period: labels[active], value: reading(active) }) : valueName}
      </p>
    </div>
  );
}
