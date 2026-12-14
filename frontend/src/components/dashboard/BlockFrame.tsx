"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";

import type { Action, BlockState } from "@/lib/dashboard/state";
import { fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";

import { BlockMenu, type MenuItem } from "./BlockMenu";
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
  after,
  extra,
  removable,
  zoomed = false,
  onCloseZoom,
  flash = false,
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
  /** Notes, note editor and simulator, under the chart. */
  after?: ReactNode;
  extra?: MenuItem[];
  removable?: boolean;
  zoomed?: boolean;
  onCloseZoom?(): void;
  /** Briefly marks the block after "Go to" in the palette. */
  flash?: boolean;
}) {
  const { t } = useAppText();
  const d = t.dashboard;
  const titleId = useId();
  const section = useRef<HTMLElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (zoomed) closeButton.current?.focus();
  }, [zoomed]);
  // zoomed: a modal; Tab cycles inside the block and Escape closes it
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (!zoomed) return;
    if (event.key === "Escape" && !event.defaultPrevented) {
      event.preventDefault();
      onCloseZoom?.();
    } else if (event.key === "Tab") {
      const focusable = [
        ...(section.current?.querySelectorAll<HTMLElement>(
          'button:not(:disabled), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
        ) ?? []),
      ].filter((el) => el.offsetParent !== null);
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  };
  return (
    <section
      ref={section}
      aria-labelledby={titleId}
      role={zoomed ? "dialog" : undefined}
      aria-modal={zoomed ? true : undefined}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className={`dv-block ${block.width === "full" ? "dv-block--full" : ""} ${dragClass} ${zoomed ? "is-zoomed" : ""} ${flash ? "is-flash" : ""}`}
      data-block={block.id}
    >
      <div className="dv-block__tools" data-no-export>
        {zoomed && (
          <button ref={closeButton} type="button" className="btn-secondary dv-zoom-close" onClick={onCloseZoom}>
            {t.tools.closeZoom}
          </button>
        )}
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
          extra={extra}
          removable={removable}
        />
      </div>
      <h3 id={titleId} className="dv-block__title">
        {text.title}
      </h3>
      {text.why && <p className="dv-block__why">{text.why}</p>}
      <div className="dv-block__body">{text.empty ? <p className="dv-block__empty">{d.emptyBlock}</p> : children}</div>
      {after}
      <p className="dv-block__source">{text.source}</p>
    </section>
  );
}
