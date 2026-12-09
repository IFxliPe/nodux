"use client";

import { useLocale } from "@/lib/i18n/useLocale";

/**
 * Act 4 (touch): a small glass dashboard card, the end of the story
 * (data -> answer -> your dashboard). Figures are a fixed synthetic example,
 * labelled as such. CSS animates the bars and the line as it scrolls in.
 */
const BARS = [42, 55, 48, 63, 58, 78];
const VALUE = "48.2k";
const DELTA = "+12.4%";

// The line follows the bars (min..max stretched over the 40-unit height), one
// point per bar centre. The viewBox is close to the card's real ratio, so the
// stroke barely stretches.
const W = 300;
const LO = Math.min(...BARS);
const HI = Math.max(...BARS);
const LINE = BARS.map((h, i) => `${(i + 0.5) * (W / BARS.length)},${36 - ((h - LO) / (HI - LO)) * 32}`).join(" ");

export function DashPreview() {
  const { t } = useLocale();
  return (
    <figure className="ld-preview glass" role="img" aria-label={`${t.start.previewAria}. ${t.common.synthetic}.`}>
      <div aria-hidden="true">
        <div className="ld-preview-head">
          <small>{t.start.previewLabel}</small>
          <span className="ld-preview-tag">{t.common.synthetic}</span>
        </div>
        <div className="ld-preview-kpi">
          <b>{VALUE}</b>
          <span>
            {DELTA} <em>{t.start.previewDelta}</em>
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
