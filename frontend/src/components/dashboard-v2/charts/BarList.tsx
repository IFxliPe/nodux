"use client";

import {
  useCallback,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import { fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";
import type { GroupStat } from "@/lib/pack/findings";

import { DrillMenu, type DrillItem } from "../DrillMenu";
import { Tooltip } from "../Tooltip";
import type { ChartLinks } from "./types";

export interface BarItem {
  stat: GroupStat;
  className: string;
  track: ReactNode;
  num: ReactNode;
}

/** Bars as buttons in one roving-tabindex group: arrows move, Enter or
 * Space filters, `m` (or the row's menu button) opens the bar menu,
 * double-click drills by the first listed dimension. */
export function BarList({
  items,
  column,
  links,
  className,
  menu,
  valueInTip = true,
}: {
  items: BarItem[];
  column: string;
  links: ChartLinks;
  className: string;
  menu?: (code: number) => DrillItem[];
  valueInTip?: boolean;
}) {
  const { t } = useAppText();
  const d = t.dashboard;
  const base = useId();
  const [active, setActive] = useState(0);
  const [tip, setTip] = useState<number | null>(null);
  const [menuFor, setMenuFor] = useState<number | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const ranked = items.filter((i) => i.stat.rank > 0).length;
  const focusBar = (index: number) =>
    list.current
      ?.querySelectorAll<HTMLButtonElement>("[data-bar]")
      [index]?.focus();
  const closeMenu = useCallback(() => {
    setMenuFor((code) => {
      if (code !== null) {
        const index = items.findIndex((i) => i.stat.code === code);
        if (index !== -1) requestAnimationFrame(() => focusBar(index));
      }
      return null;
    });
  }, [items]);

  const onKey = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
    code: number,
  ) => {
    let next = index;
    if (event.key === "ArrowDown" || event.key === "ArrowRight")
      next = Math.min(items.length - 1, index + 1);
    else if (event.key === "ArrowUp" || event.key === "ArrowLeft")
      next = Math.max(0, index - 1);
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = items.length - 1;
    else if (
      menu &&
      (event.key === "m" || event.key === "M" || event.key === "ContextMenu")
    ) {
      event.preventDefault();
      setMenuFor(code);
      return;
    } else return;
    event.preventDefault();
    setActive(next);
    focusBar(next);
  };

  return (
    <ul ref={list} className={className}>
      {items.map((item, index) => {
        const { stat } = item;
        const label = links.labels(stat.code);
        const selected = links.selected.includes(stat.code);
        const on =
          selected ||
          (links.highlight?.column === column &&
            links.highlight.code === stat.code);
        const tipId = `${base}-tip-${stat.code}`;
        const enter = () => {
          setTip(stat.code);
          links.onHover({ column, code: stat.code });
        };
        const leave = () => {
          setTip((c) => (c === stat.code ? null : c));
          links.onHover(null);
        };
        return (
          <li
            key={stat.code}
            className={`dv-brow ${item.className} ${on ? "is-on" : ""}`}
            onMouseEnter={enter}
            onMouseLeave={leave}
          >
            <button
              type="button"
              data-bar
              className="dv-brow__btn"
              tabIndex={index === Math.min(active, items.length - 1) ? 0 : -1}
              aria-pressed={selected}
              aria-describedby={tip === stat.code ? tipId : undefined}
              aria-keyshortcuts={menu ? "m" : undefined}
              onClick={() => links.onPick(stat.code)}
              onDoubleClick={() => {
                const first = menu?.(stat.code).find((i) => !i.reason && i.key !== "note");
                first?.onSelect();
              }}
              onFocus={() => {
                setActive(index);
                enter();
              }}
              onBlur={leave}
              onKeyDown={(e) => onKey(e, index, stat.code)}
            >
              <span className="dv-brow__name" title={label}>
                {label}
                {links.noted?.has(stat.code) && (
                  <span className="dv-note-mark" role="img" aria-label={fill(t.tools.noteMarker, { label })} />
                )}
              </span>
              {item.track}
              {item.num}
            </button>
            {menu && (
              <button
                type="button"
                tabIndex={-1}
                className="dv-brow__menu"
                aria-haspopup="menu"
                aria-expanded={menuFor === stat.code}
                aria-label={fill(d.barMenu, { label })}
                onClick={() =>
                  setMenuFor((c) => (c === stat.code ? null : stat.code))
                }
              >
                <svg
                  viewBox="0 0 16 16"
                  aria-hidden="true"
                  width="14"
                  height="14"
                >
                  <circle cx="3" cy="8" r="1.3" fill="currentColor" />
                  <circle cx="8" cy="8" r="1.3" fill="currentColor" />
                  <circle cx="13" cy="8" r="1.3" fill="currentColor" />
                </svg>
              </button>
            )}
            {tip === stat.code && (
              <Tooltip
                id={tipId}
                label={label}
                stat={stat}
                count={ranked}
                showValue={valueInTip}
              />
            )}
            {menu && menuFor === stat.code && (
              <DrillMenu
                label={fill(d.barMenu, { label })}
                items={menu(stat.code)}
                empty={d.drillNone}
                onClose={closeMenu}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}
