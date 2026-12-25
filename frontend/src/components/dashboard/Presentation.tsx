"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";

import { useModal } from "./useModal";

export interface Slide {
  key: string;
  title: string;
  why?: string;
  body: ReactNode;
  notes?: ReactNode;
  source?: string;
}

/** Full-screen slides: headline first, then one finding per slide with its
 * notes. ← → Space PageUp PageDown Home End move, Escape leaves, a click
 * on the slide advances. Slide content is inert, so keys always navigate. */
export function Presentation({
  slides,
  onClose,
  returnFocus,
}: {
  slides: Slide[];
  onClose(): void;
  returnFocus(): HTMLElement | null;
}) {
  const { t } = useAppText();
  const s = t.tools;
  const [index, setIndex] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const count = slides.length;
  const at = Math.min(index, count - 1);
  const slide = slides[at];
  const go = useCallback((next: number) => setIndex(Math.max(0, Math.min(count - 1, next))), [count]);

  useModal(root, returnFocus);
  useEffect(() => {
    const el = root.current;
    el?.focus();
    let entered = false;
    if (el && typeof el.requestFullscreen === "function") {
      el.requestFullscreen()
        .then(() => {
          entered = true;
        })
        .catch(() => {
          // not allowed (iframe, settings): the fixed overlay still covers the page
        });
    }
    const onChange = () => {
      if (entered && !document.fullscreenElement) onClose();
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    };
  }, [onClose]);

  const onKey = (event: React.KeyboardEvent) => {
    const key = event.key;
    if (key === "ArrowRight" || key === "PageDown" || (key === " " && !(event.target instanceof HTMLButtonElement))) go(at + 1);
    else if (key === "ArrowLeft" || key === "PageUp") go(at - 1);
    else if (key === "Home") go(0);
    else if (key === "End") go(count - 1);
    else if (key === "Escape") onClose();
    else if (key === "Tab") {
      const buttons = [...(root.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
      if (buttons.length === 0) return;
      const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.shiftKey ? (i <= 0 ? buttons.length - 1 : i - 1) : i === buttons.length - 1 ? 0 : i + 1;
      buttons[next].focus();
    } else return;
    event.preventDefault();
  };

  if (!slide) return null;
  return (
    <div
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-label={s.presentation}
      tabIndex={-1}
      className="dv-present"
      onKeyDown={onKey}
    >
      <div className="dv-present__bar">
        <p className="dv-present__count tabular-nums">{fill(s.slide, { n: String(at + 1), count: String(count) })}</p>
        <div className="dv-present__progress" aria-hidden="true">
          <span style={{ width: `${((at + 1) / count) * 100}%` }} />
        </div>
        <button type="button" className="btn-secondary" onClick={onClose}>
          {s.exit}
        </button>
      </div>
      <div className="dv-present__stage" onClick={() => go(at + 1)}>
        <div key={slide.key} className="dv-present__slide">
          <h2 className="dv-present__title" aria-live="polite">
            {slide.title}
          </h2>
          {slide.why && <p className="dv-present__why">{slide.why}</p>}
          <div className="dv-present__body" inert>
            {slide.body}
          </div>
          {slide.notes}
          {slide.source && <p className="dv-block__source">{slide.source}</p>}
        </div>
      </div>
      <div className="dv-present__nav">
        <button type="button" className="btn-secondary" disabled={at === 0} onClick={() => go(at - 1)}>
          {s.previous}
        </button>
        <p className="dv-present__hint">{s.presentHint}</p>
        <button type="button" className="btn-primary" disabled={at === count - 1} onClick={() => go(at + 1)}>
          {s.next}
        </button>
      </div>
    </div>
  );
}
