"use client";

import { useId, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

import { brushKey, brushRange, fullToNull } from "@/lib/dashboard/brush";
import { fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";
import type { TimeRange } from "@/lib/pack/cube";

/** A focusable track over the trend chart. Drag (pointer) or arrows
 * (keyboard) preview a range locally; the range is dispatched on pointerup
 * / keyup only, Escape clears it. `toX` maps a client x to the chart's x. */
export function Brush({
  range,
  xs,
  column,
  label,
  toX,
  onPreview,
  onCommit,
}: {
  range: TimeRange;
  xs: number[];
  column: string;
  label(code: number): string;
  toX(clientX: number, element: HTMLElement): number;
  onPreview(range: TimeRange | undefined): void;
  onCommit(range: TimeRange): void;
}) {
  const { t } = useAppText();
  const d = t.dashboard;
  const count = xs.length;
  const hintId = useId();
  const start = useRef<number | null>(null);
  const [preview, setPreview] = useState<TimeRange | undefined>(undefined);
  const shown = preview === undefined ? range : preview;
  const update = (next: TimeRange | undefined) => {
    setPreview(next);
    onPreview(next);
  };
  const commit = (next: TimeRange) => {
    update(undefined);
    onCommit(fullToNull(next, count));
  };
  const [from, to] = shown ?? [0, count - 1];

  const down = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    start.current = toX(event.clientX, event.currentTarget);
    update(brushRange(start.current, start.current, xs));
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    if (start.current === null) return;
    update(
      brushRange(start.current, toX(event.clientX, event.currentTarget), xs),
    );
  };
  const up = (event: PointerEvent<HTMLDivElement>) => {
    if (start.current === null) return;
    const next = brushRange(
      start.current,
      toX(event.clientX, event.currentTarget),
      xs,
    );
    start.current = null;
    commit(next);
  };
  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      commit(null);
      return;
    }
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    update(brushKey(shown, event.key, event.shiftKey, count));
  };
  const keyUp = (event: KeyboardEvent<HTMLDivElement>) => {
    if (
      (event.key === "ArrowLeft" || event.key === "ArrowRight") &&
      preview !== undefined
    )
      commit(preview);
  };

  if (count < 2) return null;
  return (
    <>
    <span id={hintId} className="sr-only">
      {d.brushHint}
    </span>
    <div
      className="dv-brush"
      role="slider"
      tabIndex={0}
      aria-label={fill(d.brush, { column })}
      aria-describedby={hintId}
      aria-valuemin={0}
      aria-valuemax={count - 1}
      aria-valuenow={to}
      aria-valuetext={fill(d.timeRange, { from: label(from), to: label(to) })}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => {
        start.current = null;
        update(undefined);
      }}
      onKeyDown={keyDown}
      onKeyUp={keyUp}
    />
    </>
  );
}
