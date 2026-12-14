"use client";

import { useEffect, useId, useRef, useState } from "react";

import { fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";
import { toPlotNumber } from "@/lib/pack/decimal";

import type { WhyLine } from "./whyText";

/** "Why?" button and its popover: the gap, then the groups behind it with
 * a mini bar each. Lines are computed only when it opens. */
export function WhyPopover({
  title,
  head,
  lines,
}: {
  title: string;
  head: string;
  lines: () => WhyLine[];
}) {
  const { t } = useAppText();
  const d = t.dashboard;
  const [open, setOpen] = useState(false);
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    box.current?.focus();
    const away = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!box.current?.contains(target) && !button.current?.contains(target))
        setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  const close = () => {
    setOpen(false);
    button.current?.focus();
  };
  const list = open ? lines() : [];
  const max = Math.max(
    1e-12,
    ...list.map((l) => Math.abs(toPlotNumber(l.driver.contribution) ?? 0)),
  );
  return (
    <span className="dv-why">
      <button
        ref={button}
        type="button"
        className="dv-why__btn"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => (open ? close() : setOpen(true))}
      >
        {d.why}
      </button>
      {open && (
        <div
          ref={box}
          id={id}
          role="dialog"
          aria-label={fill(d.whyFor, { title })}
          tabIndex={-1}
          className="dv-why__box"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              close();
            }
          }}
        >
          <p className="dv-why__head">{head}</p>
          {list.length === 0 ? (
            <p className="dv-why__line">{t.findings.drivers.none}</p>
          ) : (
            <ul>
              {list.map((l) => (
                <li
                  key={`${l.driver.dimension}:${l.driver.code}`}
                  className="dv-why__line"
                >
                  <span>{l.text}</span>
                  <span className="dv-why__bar" aria-hidden="true">
                    <span
                      className={
                        l.driver.contribution.startsWith("-") ? "is-down" : ""
                      }
                      style={{
                        width: `${(Math.abs(toPlotNumber(l.driver.contribution) ?? 0) / max) * 100}%`,
                      }}
                    />
                  </span>
                </li>
              ))}
            </ul>
          )}
          <button
            type="button"
            className="link-quiet text-small"
            onClick={close}
          >
            {d.close}
          </button>
        </div>
      )}
    </span>
  );
}
