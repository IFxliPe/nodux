"use client";

import { useEffect, useId, useRef, useState } from "react";

import { useAppText } from "@/lib/i18n/app/useAppText";

import { keepTabInside, useModal } from "./useModal";

export interface ColumnChoice {
  column: string;
  /** Its kind, in words. */
  kind: string;
  /** A warning after the name, or null. */
  note: string | null;
}

/** Choose columns for the Dashboard: what it compares (M18) or measures
 * (M21). The server validates the choice and rebuilds the pack; until it
 * answers the dialog stays open and says so. Tab stays inside; Escape,
 * Cancel or a click outside closes. */
export function ChoiceDialog({
  title,
  intro,
  options,
  current,
  room,
  chosen,
  busy,
  error,
  onApply,
  onClose,
  returnFocus,
}: {
  title: string;
  intro: string;
  options: ColumnChoice[];
  current: string[];
  /** How many columns can be ticked. */
  room: number;
  /** The current columns are the visitor's choice, not the automatic pick. */
  chosen: boolean;
  busy: boolean;
  error: string | null;
  onApply(columns: string[] | null): void;
  onClose(): void;
  returnFocus(): HTMLElement | null;
}) {
  const { t } = useAppText();
  const d = t.dashboard;
  const base = useId();
  const root = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState(current);
  const full = selected.length >= room;
  // the set decides: the same columns ticked in another order change nothing
  const changed = selected.length !== current.length || selected.some((column) => !current.includes(column));
  const canApply = changed && selected.length > 0;

  useModal(overlay, returnFocus);
  useEffect(() => {
    root.current?.querySelector<HTMLInputElement>("input:not(:disabled)")?.focus();
  }, []);

  const toggle = (column: string) => {
    if (busy) return;
    setSelected((now) => (now.includes(column) ? now.filter((name) => name !== column) : [...now, column]));
  };

  const onKey = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key === "Tab") keepTabInside(event, root.current);
  };

  return (
    <div
      ref={overlay}
      className="dv-overlay"
      data-no-print
      onPointerDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        ref={root}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${base}-title`}
        aria-describedby={`${base}-intro`}
        aria-busy={busy}
        className="dv-palette dv-dims"
        onKeyDown={onKey}
      >
        <h2 id={`${base}-title`} className="dv-dims__title">
          {title}
        </h2>
        <p id={`${base}-intro`} className="dv-dims__intro">
          {intro}
        </p>
        <ul className="dv-dims__list">
          {options.map((option) => {
            const checked = selected.includes(option.column);
            return (
              <li key={option.column}>
                <label className="dv-dims__option" data-off={!checked && full ? "" : undefined}>
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={!checked && full}
                    aria-describedby={!checked && full ? `${base}-full` : undefined}
                    onChange={() => toggle(option.column)}
                  />
                  <span className="dv-dims__name">
                    {option.column}
                    {option.note && <span className="dv-dims__weak"> {option.note}</span>}
                  </span>
                  <span className="dv-palette__group">{option.kind}</span>
                </label>
              </li>
            );
          })}
        </ul>
        <div className="dv-dims__foot">
          <p id={`${base}-full`} className="dv-dims__hint">
            {full && options.length > selected.length ? d.dimensionsFull : ""}
          </p>
          <p aria-live="polite" className="dv-dims__hint">
            {busy ? d.building : ""}
          </p>
          {error && !busy && (
            <p role="alert" className="text-small text-warn">
              {error}
            </p>
          )}
          <div className="dv-dims__actions">
            <button
              type="button"
              className="btn-primary dv-toolbtn disabled:cursor-not-allowed disabled:opacity-50"
              disabled={!canApply}
              aria-disabled={busy || undefined}
              onClick={() => !busy && onApply(selected)}
            >
              {d.dimensionsApply}
            </button>
            {chosen && (
              <button
                type="button"
                className="btn-secondary dv-toolbtn"
                aria-disabled={busy || undefined}
                onClick={() => !busy && onApply(null)}
              >
                {d.dimensionsAuto}
              </button>
            )}
            <button type="button" className="link-quiet dv-toolbtn" onClick={onClose}>
              {d.dimensionsCancel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
