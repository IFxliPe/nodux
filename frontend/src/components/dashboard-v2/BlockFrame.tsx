"use client";

import { useId, useState, type ReactNode } from "react";

import type { Action, BlockState } from "@/lib/dashboard/state";
import { fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";

import type { BlockText } from "./blockText";

/** One finding block: conclusion title, why line, chart, source, menu. */
export function BlockFrame({
  block,
  text,
  dispatch,
  children,
}: {
  block: BlockState;
  text: BlockText;
  dispatch(action: Action): void;
  children: ReactNode;
}) {
  const { t } = useAppText();
  const d = t.dashboard;
  const titleId = useId();
  const menuId = useId();
  const [open, setOpen] = useState(false);
  const run = (action: Action) => {
    setOpen(false);
    dispatch(action);
  };
  return (
    <section aria-labelledby={titleId} className={`dv-block ${block.width === "full" ? "dv-block--full" : ""}`} data-block={block.id}>
      <div className="dv-block__tools">
        <button
          type="button"
          className="dv-iconbtn"
          aria-label={fill(d.blockMenu, { title: text.title })}
          aria-expanded={open}
          aria-controls={menuId}
          onClick={() => setOpen((o) => !o)}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true" width="16" height="16">
            <circle cx="3" cy="8" r="1.4" fill="currentColor" />
            <circle cx="8" cy="8" r="1.4" fill="currentColor" />
            <circle cx="13" cy="8" r="1.4" fill="currentColor" />
          </svg>
        </button>
        {open && (
          <ul id={menuId} className="dv-menu" onKeyDown={(e) => e.key === "Escape" && setOpen(false)}>
            <li>
              <button
                type="button"
                onClick={() => run({ type: "setView", id: block.id, view: block.view === "chart" ? "table" : "chart" })}
              >
                {block.view === "chart" ? d.viewTable : d.viewChart}
              </button>
            </li>
            <li>
              <button type="button" onClick={() => run({ type: "hide", id: block.id })}>
                {d.hide}
              </button>
            </li>
          </ul>
        )}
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
