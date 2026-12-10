"use client";

import { useId, type ReactNode } from "react";

import type { Action, BlockState } from "@/lib/dashboard/state";
import { fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";

import { BlockMenu } from "./BlockMenu";
import type { BlockText } from "./blockText";
import type { useDragReorder } from "./useDragReorder";

type Handle = ReturnType<ReturnType<typeof useDragReorder>["handle"]>;

/** One finding block: conclusion title, why line, chart, source, menu and
 * (fine pointers only) a drag handle. */
export function BlockFrame({
  block,
  text,
  dispatch,
  first,
  last,
  aggOk,
  onMove,
  handle,
  dragClass,
  children,
}: {
  block: BlockState;
  text: BlockText;
  dispatch(action: Action): void;
  first: boolean;
  last: boolean;
  aggOk: boolean;
  onMove(delta: -1 | 1): void;
  handle: Handle | null;
  dragClass: string;
  children: ReactNode;
}) {
  const { t } = useAppText();
  const d = t.dashboard;
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      className={`dv-block ${block.width === "full" ? "dv-block--full" : ""} ${dragClass}`}
      data-block={block.id}
    >
      <div className="dv-block__tools">
        {handle && (
          <span className="dv-handle" aria-hidden="true" title={fill(d.dragHandle, { title: text.title })} {...handle}>
            <svg viewBox="0 0 16 16" width="16" height="16">
              {[4, 8, 12].map((y) => (
                <g key={y}>
                  <circle cx="5.5" cy={y} r="1.2" fill="currentColor" />
                  <circle cx="10.5" cy={y} r="1.2" fill="currentColor" />
                </g>
              ))}
            </svg>
          </span>
        )}
        <BlockMenu
          block={block}
          title={text.title}
          first={first}
          last={last}
          aggOk={aggOk}
          dispatch={dispatch}
          onMove={onMove}
        />
      </div>
      <h3 id={titleId} className="dv-block__title">
        {text.title}
      </h3>
      {text.why && <p className="dv-block__why">{text.why}</p>}
      <div className="dv-block__body">{text.empty ? <p className="dv-block__empty">{d.emptyBlock}</p> : children}</div>
      <p className="dv-block__source">{text.source}</p>
    </section>
  );
}
