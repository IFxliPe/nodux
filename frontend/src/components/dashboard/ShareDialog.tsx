"use client";

import { useEffect, useId, useRef, useState } from "react";

import type { DashboardPack } from "@/lib/api/dashboardTypes";
import type { KindOverrides } from "@/lib/api/exploreTypes";
import type { Calculated } from "@/lib/calculated/types";
import type { DashboardState } from "@/lib/dashboard/state";
import type { SampleId } from "@/lib/explore/samples";
import { fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";
import { encodeView, shareUrl, type EncodeResult } from "@/lib/share/link";

import { keepTabInside, useModal } from "./useModal";

/** The link to what is on screen (M19). It is made when the dialog opens
 * and when the notes go in or out, so that Copy can write to the clipboard
 * inside the click. Nothing is sent anywhere: the link holds the view. */
export function ShareDialog({
  pack,
  overrides,
  calculated,
  state,
  sample,
  joined,
  onClose,
  returnFocus,
}: {
  pack: DashboardPack;
  overrides: KindOverrides;
  /** The calculated columns of the table; the same array between renders. */
  calculated: Calculated[];
  state: DashboardState;
  /** The public sample on screen, or null for the visitor's own file. */
  sample: SampleId | null;
  /** A joined table exists only here: there is no file to ask for. */
  joined: boolean;
  onClose(): void;
  returnFocus(): HTMLElement | null;
}) {
  const { t } = useAppText();
  const s = t.share;
  const base = useId();
  const overlay = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [notes, setNotes] = useState(true);
  const [made, setMade] = useState<{ notes: boolean; result: EncodeResult } | null>(null);
  const [said, setSaid] = useState<"copied" | "copyFailed" | null>(null);
  const hasNotes = state.notes.length > 0;

  useModal(overlay, returnFocus);
  useEffect(() => {
    root.current?.focus();
  }, []);
  useEffect(() => {
    if (joined) return;
    let late = false;
    void encodeView({ pack, overrides, calculated, state, notes }).then((result) => {
      if (!late) setMade({ notes, result });
    });
    return () => {
      late = true;
    };
  }, [joined, pack, overrides, calculated, state, notes]);

  // a link with the notes is not offered for a moment after they were left out
  const result = made && made.notes === notes ? made.result : null;
  const link = result && "token" in result ? shareUrl(window.location.origin, sample, result.token) : "";
  const problem = joined
    ? s.joined
    : result && "error" in result
      ? result.error === "unsupported"
        ? s.unsupported
        : notes && hasNotes
          ? s.tooLongNotes
          : s.tooLong
      : null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setSaid("copied");
    } catch {
      field.current?.focus();
      field.current?.select();
      setSaid("copyFailed");
    }
  };
  const onKey = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    } else if (event.key === "Tab") keepTabInside(event, root.current);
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
        aria-describedby={joined ? `${base}-problem` : `${base}-contents`}
        tabIndex={-1}
        className="dv-palette dv-share"
        onKeyDown={onKey}
      >
        <h2 id={`${base}-title`} className="dv-share__title">
          {s.title}
        </h2>
        {!joined && (
          <p id={`${base}-contents`} className="dv-share__text">
            {s.contents}
          </p>
        )}
        {problem === null && (
          <>
            <label htmlFor={`${base}-link`} className="dv-share__label">
              {s.linkLabel}
            </label>
            <div className="dv-share__row">
              <input
                ref={field}
                id={`${base}-link`}
                type="text"
                readOnly
                value={link}
                aria-busy={link === ""}
                onFocus={(event) => event.currentTarget.select()}
              />
              <button
                type="button"
                className="btn-primary dv-toolbtn disabled:cursor-not-allowed disabled:opacity-50"
                disabled={link === ""}
                onClick={() => void copy()}
              >
                {s.copy}
              </button>
            </div>
            <p className="dv-share__text">{sample ? s.forSample : fill(s.forFile, { file: pack.facts.filename })}</p>
          </>
        )}
        <p id={`${base}-problem`} aria-live="polite" className="dv-share__said">
          {problem ?? (said ? s[said] : "")}
        </p>
        {!joined && hasNotes && (
          <label className="dv-share__notes">
            <input
              type="checkbox"
              checked={notes}
              onChange={(event) => {
                setNotes(event.target.checked);
                setSaid(null);
              }}
            />
            {fill(s.includeNotes, { n: state.notes.length })}
          </label>
        )}
        <div className="dv-share__foot">
          <button type="button" className="btn-secondary dv-toolbtn" onClick={onClose}>
            {t.common.close}
          </button>
        </div>
      </div>
    </div>
  );
}
