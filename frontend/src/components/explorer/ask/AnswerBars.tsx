"use client";

import { useState } from "react";

import { barWidths } from "@/lib/explore/geometry";
import { formatNumber } from "@/lib/format";
import { fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";

type Props = {
  labels: string[];
  values: (number | null)[];
  valueName: string;
};

/** One bar per group. Each row can take focus so keyboard users read every value. */
export function AnswerBars({ labels, values, valueName }: Props) {
  const { t, locale } = useAppText();
  const num = (value: number | null) => formatNumber(value, 2, locale);
  const [active, setActive] = useState<number | null>(null);
  const widths = barWidths(values.map((v) => v ?? 0));

  return (
    <div>
      <ul className="ex-focus space-y-1" aria-label={valueName} onMouseLeave={() => setActive(null)}>
        {labels.map((label, i) => (
          <li
            key={`${label}-${i}`}
            tabIndex={0}
            aria-label={fill(t.explorer.periodValue, { period: label, value: num(values[i]) })}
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
            <span className="text-right text-small tabular-nums text-fg">{num(values[i])}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 min-h-5 text-small text-fg-mute tabular-nums">
        {active !== null ? fill(t.explorer.periodValue, { period: labels[active], value: num(values[active]) }) : valueName}
      </p>
    </div>
  );
}
