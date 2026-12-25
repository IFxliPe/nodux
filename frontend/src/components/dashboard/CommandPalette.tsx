"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";

import { rank, type PaletteItem } from "@/lib/dashboard/palette";
import { fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";

import { useModal } from "./useModal";

/** The Ctrl+K palette: a modal combobox over actions, blocks, filter
 * values, "add block" and "Ask". Focus stays in the field (Tab is kept
 * inside); Escape or a click outside closes and the opener gets focus. */
export function CommandPalette({
  items,
  onAsk,
  onClose,
  returnFocus,
}: {
  items: (query: string) => PaletteItem[];
  onAsk(question: string): void;
  onClose(): void;
  returnFocus(): HTMLElement | null;
}) {
  const { t } = useAppText();
  const p = t.tools;
  const base = useId();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const overlay = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const shown = useMemo(() => rank(items(query), query), [items, query]);
  const current = Math.min(active, shown.length - 1);

  useModal(overlay, returnFocus);
  useEffect(() => {
    input.current?.focus();
  }, []);
  useEffect(() => {
    list.current?.querySelector(`[data-index="${current}"]`)?.scrollIntoView({ block: "nearest" });
  }, [current]);

  const run = (item: PaletteItem | undefined) => {
    if (item) {
      onClose();
      item.run();
    } else if (query.trim() !== "") {
      onClose();
      onAsk(query.trim());
    }
  };

  const onKey = (event: React.KeyboardEvent) => {
    const last = shown.length - 1;
    if (event.key === "ArrowDown") setActive(current >= last ? 0 : current + 1);
    else if (event.key === "ArrowUp") setActive(current <= 0 ? last : current - 1);
    else if (event.key === "PageDown") setActive(Math.min(last, current + 8));
    else if (event.key === "PageUp") setActive(Math.max(0, current - 8));
    else if (event.key === "Enter") run(shown[current]);
    else if (event.key === "Escape") onClose();
    else if (event.key !== "Tab") return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div ref={overlay} className="dv-overlay" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={p.palette} className="dv-palette" onKeyDown={onKey}>
        <input
          ref={input}
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls={`${base}-list`}
          aria-autocomplete="list"
          aria-activedescendant={shown.length > 0 ? `${base}-${current}` : undefined}
          aria-label={p.paletteLabel}
          placeholder={p.palettePlaceholder}
          className="dv-palette__input"
          value={query}
          maxLength={300}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
        />
        <p className="sr-only" aria-live="polite">
          {fill(p.results, { count: String(shown.length) })}
        </p>
        <ul ref={list} id={`${base}-list`} role="listbox" aria-label={p.palette} className="dv-palette__list">
          {shown.map((item, index) => (
            <li
              key={item.id}
              id={`${base}-${index}`}
              role="option"
              aria-selected={index === current}
              data-index={index}
              className="dv-palette__item"
              onPointerMove={() => index !== current && setActive(index)}
              onClick={() => run(item)}
            >
              <span className="dv-palette__label">{item.label}</span>
              <span className="dv-palette__group">{p.groups[item.group]}</span>
            </li>
          ))}
        </ul>
        {shown.length === 0 && <p className="dv-palette__empty">{p.paletteEmpty}</p>}
      </div>
    </div>
  );
}
