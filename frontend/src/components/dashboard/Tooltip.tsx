"use client";

import { formatCount, formatPercent } from "@/lib/format";
import { fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";
import type { GroupStat } from "@/lib/pack/findings";

import { numberText, signedText } from "./blockText";

/** Bar details on pointer and focus; every figure is a GroupStat string. */
export function Tooltip({
  id,
  label,
  stat,
  count,
  showValue = true,
}: {
  id: string;
  label: string;
  stat: GroupStat;
  count: number;
  /** false when the value is the row count (share bars). */
  showValue?: boolean;
}) {
  const { t, locale } = useAppText();
  const tip = t.dashboard.tip;
  return (
    <span id={id} role="tooltip" className="dv-tip">
      <b>{label}</b>
      {showValue && stat.value !== null && (
        <span className="dv-tip__value">{numberText(stat.value, locale)}</span>
      )}
      {stat.rank > 0 && (
        <span>
          {fill(tip.rank, {
            rank: formatCount(stat.rank, locale),
            count: formatCount(count, locale),
          })}
        </span>
      )}
      {stat.share !== null && (
        <span>
          {fill(tip.share, { share: formatPercent(stat.share, locale) })}
        </span>
      )}
      {stat.gap !== null && (
        <span>{fill(tip.gap, { gap: signedText(stat.gap, locale) })}</span>
      )}
      <span>{fill(tip.rows, { rows: formatCount(stat.rows, locale) })}</span>
    </span>
  );
}
