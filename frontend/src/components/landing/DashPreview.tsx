"use client";

import { formatMoney, formatPct } from "@/lib/format";
import { useLocale } from "@/lib/i18n/useLocale";
import { barHeights, landingFacts } from "./facts";

/**
 * Act 4 (touch): a small glass dashboard card, the end of the story
 * (data -> answer -> your dashboard). Figures are the engine's revenue per
 * month on the synthetic retail sample (landing-facts.json). CSS animates the bars and the line as it scrolls in.
 */
const PREVIEW = landingFacts.preview;
const BARS = barHeights(PREVIEW.revenue);
const CHANGE = Number(PREVIEW.change_pct);

// The line follows the bars (min..max stretched over the 40-unit height), one
// point per bar centre. The viewBox is close to the card's real ratio, so the
// stroke barely stretches.
const W = 300;
const LO = Math.min(...BARS);
const HI = Math.max(...BARS);
const LINE = BARS.map((h, i) => `${(i + 0.5) * (W / BARS.length)},${36 - ((h - LO) / (HI - LO)) * 32}`).join(" ");

export function DashPreview() {
  const { t, locale } = useLocale();
  const delta = `${CHANGE > 0 ? "+" : ""}${formatPct(CHANGE, locale)}`;
  return (
    <figure className="ld-preview glass" role="img" aria-label={`${t.start.previewAria}. ${t.common.synthetic}.`}>
      <div aria-hidden="true">
        <div className="ld-preview-head">
          <small>{t.start.previewLabel}</small>
          <span className="ld-preview-tag">{t.common.synthetic}</span>
        </div>
        <div className="ld-preview-kpi">
          <b>{formatMoney(PREVIEW.total_thousands, locale)}k</b>
          <span>
            {delta} <em>{t.start.previewDelta}</em>
          </span>
        </div>
        <svg className="ld-preview-line" viewBox={`0 0 ${W} 40`} preserveAspectRatio="none">
          <polyline points={LINE} pathLength={1} />
        </svg>
        <div className="ld-preview-bars">
          {BARS.map((h, i) => (
            <i key={i} style={{ height: `${h}%` }} data-hi={i === BARS.length - 1 ? "" : undefined} />
          ))}
        </div>
      </div>
    </figure>
  );
}
