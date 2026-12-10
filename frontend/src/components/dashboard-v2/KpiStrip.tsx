"use client";

import { useEffect, useRef, useState } from "react";

import type { DashboardPack } from "@/lib/api/dashboardTypes";
import { formatNumber, formatPercent } from "@/lib/format";
import { fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";
import { ALL, hasTime, series, type PackCube, type Slice } from "@/lib/pack/cube";
import { meanText, ratioText, toPlotNumber } from "@/lib/pack/decimal";
import { drivers, gapText } from "@/lib/pack/drivers";
import { kpiValues, type KpiValue } from "@/lib/pack/findings";
import { usePrefersReducedMotion } from "@/lib/usePrefersReducedMotion";

import { labelText, numberText, signedText } from "./blockText";
import { whyLines } from "./whyText";
import { WhyPopover } from "./WhyPopover";

const COUNT_UP_MS = 400;

/** Animates the plot number toward the new value; the last frame is always
 * the exact formatted string. No animation under reduced motion. */
function CountUp({ value, text, format }: { value: string | null; text: string; format(n: number): string }) {
  const reduced = usePrefersReducedMotion();
  const previous = useRef<number | null>(null);
  const [frame, setFrame] = useState<{ value: string | null; text: string } | null>(null);
  useEffect(() => {
    const target = toPlotNumber(value);
    const from = previous.current;
    previous.current = target;
    if (reduced || target === null || from === null || from === target) return;
    let id = 0;
    const start = performance.now();
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / COUNT_UP_MS);
      if (p >= 1) {
        setFrame(null);
        return;
      }
      const eased = 1 - (1 - p) ** 3;
      setFrame({ value, text: format(from + (target - from) * eased) });
      id = requestAnimationFrame(step);
    };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
    // format is rebuilt every render; the value is what drives the animation
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, reduced]);
  return <>{frame && frame.value === value ? frame.text : text}</>;
}

function Sparkline({ values, label }: { values: (number | null)[]; label: string }) {
  const known = values.filter((v): v is number => v !== null);
  if (known.length < 2) return null;
  const min = Math.min(...known);
  const max = Math.max(...known);
  const w = 76;
  const h = 26;
  const x = (i: number) => (values.length === 1 ? w / 2 : (i / (values.length - 1)) * w);
  const y = (v: number) => (max === min ? h / 2 : h - 2 - ((v - min) / (max - min)) * (h - 4));
  let d = "";
  let pen = false;
  values.forEach((v, i) => {
    if (v === null) {
      pen = false;
      return;
    }
    d += `${pen ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`;
    pen = true;
  });
  return (
    <svg className="dv-kpi__spark" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label}>
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Plot values per period for one KPI (all periods, where filters only). */
function sparkValues(cube: PackCube, slice: Slice, kpi: KpiValue): (number | null)[] {
  const where: Slice = { where: slice.where, time: null };
  const periods = series(cube, where);
  const spec = kpi.spec;
  if (spec.type === "rows") return periods.map((t) => (t.rows > 0 ? t.rows : null));
  if (spec.type === "mean") {
    const j = spec.measure ? cube.measureIndex.get(spec.measure) : undefined;
    if (j === undefined) return [];
    const scale = cube.measures[j].scale;
    return periods.map((t) => toPlotNumber(meanText(t.s[j], scale, t.n[j], 4)));
  }
  const index = spec.dimension ? cube.dimIndex.get(spec.dimension) : undefined;
  if (index === undefined || !spec.dimension) return [];
  const code = cube.dims[index].values.indexOf(spec.value ?? "");
  if (code === -1) return [];
  const part = series(cube, { where: { ...slice.where, [spec.dimension]: [code] }, time: null });
  return periods.map((t, i) => toPlotNumber(ratioText(part[i].rows, t.rows, 4)));
}

export function KpiStrip({
  pack,
  cube,
  slice,
  filtered,
}: {
  pack: DashboardPack;
  cube: PackCube;
  slice: Slice;
  filtered: boolean;
}) {
  const { t, locale } = useAppText();
  const d = t.dashboard;
  const values = kpiValues(pack, cube, slice);
  const time = hasTime(cube);
  const labelOf = (column: string, code: number) => {
    const index = cube.dimIndex.get(column);
    return index === undefined ? String(code) : labelText(t, locale, cube.dims[index], code, pack.facts.grain);
  };
  if (values.length === 0) return null;
  return (
    <section aria-label={d.kpis} className="dv-kpis">
      {values.map((kpi, i) => {
        const spec = kpi.spec;
        let label: string;
        if (spec.type === "rows") label = d.kpiRows;
        else if (spec.type === "mean") label = fill(d.kpiMean, { measure: spec.measure ?? "" });
        else {
          const index = spec.dimension ? cube.dimIndex.get(spec.dimension) : undefined;
          const dim = index === undefined ? null : cube.dims[index];
          const code = dim ? dim.values.indexOf(spec.value ?? "") : -1;
          label = fill(d.kpiShare, {
            dimension: spec.dimension ?? "",
            value: dim && code !== -1 ? labelText(t, locale, dim, code, pack.facts.grain) : (spec.value ?? ""),
          });
        }
        const share = spec.type === "share";
        const text = share ? formatPercent(kpi.value, locale) : numberText(kpi.value, locale);
        const places = spec.type === "rows" ? 0 : 2;
        const format = share
          ? (n: number) => formatPercent(n.toFixed(4), locale)
          : (n: number) => formatNumber(n, places, locale);
        const gap = share
          ? kpi.gap === null
            ? null
            : `${kpi.gap.startsWith("-") ? "" : "+"}${formatPercent(kpi.gap, locale)}`
          : kpi.gap === null
            ? null
            : signedText(kpi.gap, locale);
        const tone = kpi.gap === null || /^-?0(\.0+)?$/.test(kpi.gap) ? "" : kpi.gap.startsWith("-") ? "down" : "up";
        return (
          <div key={i} className="dv-kpi">
            <p className="dv-kpi__label">{label}</p>
            <p className="dv-kpi__value">
              <CountUp value={kpi.value} text={text} format={format} />
            </p>
            <p className={`dv-kpi__gap ${tone}`}>{filtered && gap !== null ? fill(d.vsAll, { gap }) : " "}</p>
            {time && <Sparkline values={sparkValues(cube, slice, kpi)} label={fill(d.sparkline, { label })} />}
            {filtered && spec.type === "mean" && spec.measure && gap !== null && tone !== "" && (
              <WhyPopover
                title={label}
                head={fill(d.whyKpi, { label, gap })}
                lines={() => {
                  const measure = spec.measure as string;
                  const exact = gapText(cube, slice, ALL, measure);
                  return exact === null ? [] : whyLines(t, locale, cube, labelOf, exact, drivers(cube, slice, ALL, measure));
                }}
              />
            )}
          </div>
        );
      })}
    </section>
  );
}
