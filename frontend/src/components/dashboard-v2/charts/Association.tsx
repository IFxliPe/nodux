"use client";

import type { AssociationData } from "@/lib/api/dashboardTypes";
import { formatCount, formatNumber } from "@/lib/format";
import { useAppText } from "@/lib/i18n/app/useAppText";
import type { AssociationResult } from "@/lib/pack/findings";

import type { AssociationStatus } from "../useAssociation";

const S = 220;

/** Scatter of the pack's sample points (always all rows) with rho and n. */
export function Association({
  data,
  finding,
  status,
}: {
  data: AssociationData;
  finding: AssociationResult;
  status: AssociationStatus;
}) {
  const { t, locale } = useAppText();
  const c = t.dashboard.chart;
  const xs = data.points.map((p) => p[0]);
  const ys = data.points.map((p) => p[1]);
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  const [y0, y1] = [Math.min(...ys), Math.max(...ys)];
  const sx = (v: number) => (x1 === x0 ? S / 2 : ((v - x0) / (x1 - x0)) * S);
  const sy = (v: number) => (y1 === y0 ? S / 2 : S - ((v - y0) / (y1 - y0)) * S);
  return (
    <div className="dv-assoc">
      <figure className="dv-assoc__plot">
        <svg viewBox={`-6 -6 ${S + 12} ${S + 12}`} role="img" aria-label={c.associationAria}>
          <line x1="0" y1={S} x2={S} y2={S} className="dv-axis" />
          <line x1="0" y1="0" x2="0" y2={S} className="dv-axis" />
          {data.points.map((p, i) => (
            <circle key={i} cx={sx(p[0])} cy={sy(p[1])} r="2.5" className="dv-assoc__dot" />
          ))}
        </svg>
        <figcaption className="dv-assoc__axes">
          <span>{data.a} →</span>
          <span>↑ {data.b}</span>
        </figcaption>
      </figure>
      <div className="dv-assoc__side">
        <dl className="dv-assoc__facts">
          <div>
            <dt>ρ</dt>
            <dd>{formatNumber(finding.value, 2, locale)}</dd>
          </div>
          <div>
            <dt>n</dt>
            <dd>{formatCount(finding.n, locale)}</dd>
          </div>
        </dl>
        <p className="dv-assoc__note">
          {status === "loading" ? c.rhoLoading : status === "unsupported" ? c.rhoUnsupported : status === "failed" ? c.rhoFailed : c.pointsAllRows}
        </p>
      </div>
    </div>
  );
}
