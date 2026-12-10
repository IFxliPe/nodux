"use client";

import { useEffect, useId, useState } from "react";

import { fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";
import { total, type PackCube, type Slice } from "@/lib/pack/cube";
import { meanText, roundText } from "@/lib/pack/decimal";
import type { GroupStat } from "@/lib/pack/findings";
import { simulateAverage, simulateSize, SIM_SIZE_MAX, SIM_SIZE_MIN } from "@/lib/pack/simulate";

import { numberText } from "./blockText";

type Mode = "average" | "size";

/** Slider step with at most two decimals, from the value span. */
function stepFor(span: number): { step: number; places: number } {
  if (span <= 20) return { step: 0.01, places: 2 };
  if (span <= 2000) return { step: 0.1, places: 1 };
  return { step: 1, places: 0 };
}

/** What-if panel under a rank block: change one group's average or size
 * and read what the overall average would be. Always labelled
 * "Simulation"; never saved, never changes other figures. */
export function Simulator({
  cube,
  slice,
  measure,
  dimension,
  groups,
  bounds,
  label,
  onGhost,
  onClose,
}: {
  cube: PackCube;
  slice: Slice;
  measure: string;
  dimension: string;
  groups: GroupStat[];
  /** Min and max of the measure (all rows) bound the simulated average. */
  bounds: { min: number | null; max: number | null };
  label(code: number): string;
  onGhost(ghost: { code: number; value: string } | null): void;
  onClose(): void;
}) {
  const { t, locale } = useAppText();
  const s = t.tools;
  const id = useId();
  const valued = groups.filter((g) => g.value !== null);
  const [code, setCode] = useState<number>(valued[0]?.code ?? 0);
  const [mode, setMode] = useState<Mode>("average");
  const group = valued.find((g) => g.code === code) ?? valued[0];
  const groupValue = group?.value ? Number(roundText(group.value, 2)) : 0;
  const low = Math.min(bounds.min ?? groupValue, groupValue);
  const high = Math.max(bounds.max ?? groupValue, groupValue);
  const { step, places } = stepFor(high - low);
  const [values, setValues] = useState<Record<number, string>>({});
  const value = values[code] ?? groupValue.toFixed(places);
  const [pct, setPct] = useState(0);

  const now = (() => {
    const j = cube.measureIndex.get(measure);
    if (j === undefined) return null;
    const all = total(cube, slice);
    return meanText(all.s[j], cube.measures[j].scale, all.n[j]);
  })();
  const result =
    group === undefined
      ? null
      : mode === "average"
        ? simulateAverage(cube, slice, measure, dimension, code, value)
        : simulateSize(cube, slice, measure, dimension, code, pct);

  // depends on plain values only: `group` is a new object every render
  const hasGroup = group !== undefined;
  useEffect(() => {
    onGhost(mode === "average" && hasGroup ? { code, value } : null);
  }, [mode, code, value, hasGroup, onGhost]);
  useEffect(() => () => onGhost(null), [onGhost]);

  if (!group) return null;
  const name = label(code);
  return (
    <section className="dv-sim" aria-labelledby={`${id}-title`} data-no-export>
      <div className="dv-sim__head">
        <h4 id={`${id}-title`} className="dv-sim__title">
          <span className="dv-sim__badge">{s.simLabel}</span> {s.simTitle}
        </h4>
        <button type="button" className="link-quiet text-small" onClick={onClose}>
          {s.simClose}
        </button>
      </div>
      <div className="dv-sim__controls">
        <label>
          <span>{s.simGroup}</span>
          <select value={String(code)} onChange={(e) => setCode(Number(e.target.value))}>
            {valued.map((g) => (
              <option key={g.code} value={String(g.code)}>
                {label(g.code)}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="dv-seg">
          <legend className="sr-only">{s.simMode}</legend>
          {(["average", "size"] as const).map((m) => (
            <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)}>
              {m === "average" ? s.simAverage : s.simSize}
            </button>
          ))}
        </fieldset>
      </div>
      {mode === "average" ? (
        <label className="dv-sim__slider">
          <span>{fill(s.simValue, { group: name })}</span>
          <input
            type="range"
            min={low}
            max={high}
            step={step}
            value={value}
            onChange={(e) => setValues((v) => ({ ...v, [code]: Number(e.target.value).toFixed(places) }))}
          />
          <output className="tabular-nums">{numberText(value, locale)}</output>
        </label>
      ) : (
        <label className="dv-sim__slider">
          <span>{fill(s.simSizeValue, { group: name })}</span>
          <input
            type="range"
            min={SIM_SIZE_MIN}
            max={SIM_SIZE_MAX}
            step={5}
            value={pct}
            onChange={(e) => setPct(Number(e.target.value))}
          />
          <output className="tabular-nums">{`${pct > 0 ? "+" : ""}${pct}${locale === "en" ? "" : " "}%`}</output>
        </label>
      )}
      <p className="dv-sim__result" aria-live="polite">
        {fill(s.simResult, {
          measure,
          value: numberText(result === null ? null : roundText(result, 2), locale),
          now: numberText(now === null ? null : roundText(now, 2), locale),
        })}
      </p>
      <p className="dv-sim__note">{s.simNote}</p>
    </section>
  );
}
