"use client";

import type { JoinSummary } from "@/lib/api/joinTypes";
import { useAppText } from "@/lib/i18n/app/useAppText";
import { bannerParts } from "@/lib/join/view";

type Props = {
  summary: JoinSummary;
  busy: boolean;
  onUndo(): void;
};

/** What the active join did (all counts from the backend), with "Undo join". */
export function JoinBanner({ summary, busy, onUndo }: Props) {
  const { t, locale } = useAppText();
  const parts = bannerParts(summary, t, locale);
  return (
    <div role="status" className="mt-6 border border-accent/60 px-4 py-3">
      <p className="font-medium">{parts.title}</p>
      {parts.unmatched && <p className="mt-1 text-small text-fg-soft">{parts.unmatched}</p>}
      <p className="mt-1 text-small text-fg-soft break-words">{parts.added}</p>
      <p className="mt-1 text-small text-fg-mute">{parts.note}</p>
      <button
        type="button"
        className="btn-secondary mt-3 disabled:cursor-not-allowed disabled:opacity-50"
        disabled={busy}
        onClick={onUndo}
      >
        {t.join.undo}
      </button>
    </div>
  );
}
