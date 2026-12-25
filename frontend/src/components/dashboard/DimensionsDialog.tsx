"use client";

import { useEffect, useId, useRef, useState } from "react";

import type { DashboardPack, KeyOption } from "@/lib/api/dashboardTypes";
import { currentKeys, roomFor } from "@/lib/dashboard/keys";
import { fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";

import { useModal } from "./useModal";

/** Choose the columns the Dashboard compares (M18). The server validates the
 * choice and rebuilds the pack; until it answers the dialog stays open and
 * says so. Tab stays inside; Escape, Cancel or a click outside closes. */
export function DimensionsDialog({
  pack,
  busy,
  error,
  onApply,
  onClose,
  returnFocus,
}: {
  pack: DashboardPack;
  busy: boolean;
  error: string | null;
  onApply(keys: string[] | null): void;
  onClose(): void;
  returnFocus(): HTMLElement | null;
}) {
  const { t } = useAppText();
  const d = t.dashboard;
  const base = useId();
  const root = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const options = pack.key_options ?? [];
  const current = currentKeys(pack);
  const [selected, setSelected] = useState(current);
  const room = roomFor(pack);
  const full = selected.length >= room;
  // the set decides: the same columns ticked in another order change nothing
  const changed = selected.length !== current.length || selected.some((key) => !current.includes(key));
  const canApply = changed && selected.length > 0;
  const kinds: Record<KeyOption["kind"], string> = {
    category: d.kindCategory,
    boolean: d.kindBoolean,
    scale: d.kindScale,
  };

  useModal(overlay, returnFocus);
  useEffect(() => {
    root.current?.querySelector<HTMLInputElement>("input:not(:disabled)")?.focus();
  }, []);

  const toggle = (column: string) => {
    if (busy) return;
    setSelected((keys) => (keys.includes(column) ? keys.filter((key) => key !== column) : [...keys, column]));
  };

  const onKey = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== "Tab") return;
    const stops = [...(root.current?.querySelectorAll<HTMLElement>("input:not(:disabled), button:not(:disabled)") ?? [])];
    if (stops.length === 0) return;
    const at = stops.indexOf(document.activeElement as HTMLElement);
    // only the two ends need help: Tab moves by itself between them
    if (event.shiftKey ? at > 0 : at !== -1 && at < stops.length - 1) return;
    event.preventDefault();
    stops[event.shiftKey ? stops.length - 1 : 0].focus();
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
          {d.dimensionsTitle}
        </h2>
        <p id={`${base}-intro`} className="dv-dims__intro">
          {fill(d.dimensionsIntro, { n: String(room) })}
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
                    {option.weak && <span className="dv-dims__weak"> {d.dimensionsWeak}</span>}
                  </span>
                  <span className="dv-palette__group">{kinds[option.kind]}</span>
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
            {pack.keys_source === "user" && (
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
