"use client";

import { useEffect, useId, useRef, useState } from "react";

import type { Action, BlockState } from "@/lib/dashboard/state";
import { fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";

export type MenuItem = { key: string; label: string; disabled?: boolean; run(): void };

/** The block's menu: move, width, table/chart, mean/sum, hide. Each item
 * dispatches one action. Arrow keys move, Escape closes and returns focus
 * to the menu button. */
export function BlockMenu({
  block,
  title,
  first,
  last,
  aggOk,
  dispatch,
  onMove,
  extra = [],
  removable = false,
}: {
  block: BlockState;
  title: string;
  first: boolean;
  last: boolean;
  aggOk: boolean;
  dispatch(action: Action): void;
  onMove(delta: -1 | 1): void;
  /** M14c tools: zoom, PNG, note, simulate. */
  extra?: MenuItem[];
  /** Custom blocks and pins are removed, not hidden. */
  removable?: boolean;
}) {
  const { t } = useAppText();
  const d = t.dashboard;
  const menuId = useId();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLUListElement>(null);

  const close = (focus: boolean) => {
    setOpen(false);
    if (focus) button.current?.focus();
  };
  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    const away = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menu.current?.contains(target) && !button.current?.contains(target)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  const items: MenuItem[] = [
    { key: "up", label: d.moveUp, disabled: first, run: () => onMove(-1) },
    { key: "down", label: d.moveDown, disabled: last, run: () => onMove(1) },
    {
      key: "width",
      label: block.width === "full" ? d.halfWidth : d.fullWidth,
      run: () => dispatch({ type: "setWidth", id: block.id, width: block.width === "full" ? "half" : "full" }),
    },
    {
      key: "view",
      label: block.view === "chart" ? d.viewTable : d.viewChart,
      run: () => dispatch({ type: "setView", id: block.id, view: block.view === "chart" ? "table" : "chart" }),
    },
    ...(aggOk
      ? [
          {
            key: "agg",
            label: block.agg === "mean" ? d.showSum : d.showMean,
            run: () => dispatch({ type: "setAgg", id: block.id, agg: block.agg === "mean" ? "sum" : "mean" }),
          },
        ]
      : []),
    ...extra,
    removable
      ? { key: "remove", label: t.tools.remove, run: () => dispatch({ type: "removeBlock", id: block.id }) }
      : { key: "hide", label: d.hide, run: () => dispatch({ type: "hide", id: block.id }) },
  ];

  const onKey = (event: React.KeyboardEvent) => {
    const buttons = [...(menu.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === "Tab") {
      close(false);
    } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      const next =
        event.key === "Home"
          ? 0
          : event.key === "End"
            ? buttons.length - 1
            : (at + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
      buttons[next]?.focus();
    }
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        className="dv-iconbtn"
        aria-label={fill(d.blockMenu, { title })}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => (open ? close(false) : setOpen(true))}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true" width="16" height="16">
          <circle cx="3" cy="8" r="1.4" fill="currentColor" />
          <circle cx="8" cy="8" r="1.4" fill="currentColor" />
          <circle cx="13" cy="8" r="1.4" fill="currentColor" />
        </svg>
      </button>
      {open && (
        <ul
          ref={menu}
          id={menuId}
          role="menu"
          aria-label={fill(d.blockMenu, { title })}
          className="dv-menu"
          onKeyDown={onKey}
        >
          {items.map((item) => (
            <li key={item.key} role="none">
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                disabled={item.disabled}
                onClick={() => {
                  close(true);
                  item.run();
                }}
              >
                {item.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
