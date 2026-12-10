"use client";

import { useEffect, useRef } from "react";

export interface DrillItem {
  key: string;
  label: string;
  /** Why the item can't run; the item is then disabled. */
  reason?: string;
  onSelect(): void;
}

/** The bar menu: "Drill down by …". Arrow keys move, Escape closes and the
 * caller returns focus to the bar. */
export function DrillMenu({
  label,
  items,
  empty,
  onClose,
}: {
  label: string;
  items: DrillItem[];
  empty: string;
  onClose(): void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // Parents re-render on every linked hover with a new onClose: keep the
  // latest one in a ref so focus is set once, when the menu opens.
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    ref.current
      ?.querySelector<HTMLButtonElement>(
        "[role=menuitem]:not([aria-disabled=true])",
      )
      ?.focus();
    const away = (event: PointerEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) closeRef.current();
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, []);
  const move = (event: React.KeyboardEvent) => {
    const buttons = [
      ...(ref.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]") ??
        []),
    ];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      event.stopPropagation();
      const next =
        (at + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) %
        buttons.length;
      buttons[next]?.focus();
    }
  };
  return (
    <div
      ref={ref}
      role="menu"
      aria-label={label}
      className="dv-menu dv-menu--bar"
      onKeyDown={move}
    >
      {items.length === 0 && <p className="dv-menu__note">{empty}</p>}
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          role="menuitem"
          tabIndex={-1}
          aria-disabled={item.reason ? true : undefined}
          title={item.reason}
          onClick={() => {
            if (item.reason) return;
            onClose();
            item.onSelect();
          }}
        >
          {item.label}
          {item.reason && <small>{item.reason}</small>}
        </button>
      ))}
    </div>
  );
}
