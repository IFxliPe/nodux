"use client";

import { useId, useState } from "react";

import { loadCalculated } from "@/lib/calculated/storage";
import { hasStored } from "@/lib/dashboard/storage";
import { fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";

type Props = {
  filename: string;
  fingerprint: string;
  /** New key columns are on their way: keep or leave once they are here. */
  busy: boolean;
  onKeep(): void;
  onOwn(): void;
};

/** Above a shared view (M19): who wrote its notes, and the two ways out. */
export function SharedBanner({ filename, fingerprint, busy, onKeep, onOwn }: Props) {
  const { t } = useAppText();
  const s = t.share;
  const id = useId();
  // their own calculated columns are replaced too, so they count as something saved
  const [saved] = useState(() => hasStored(fingerprint) || loadCalculated(fingerprint).length > 0);
  return (
    <section className="dv-shared" aria-labelledby={id} data-no-print>
      <p id={id} className="font-medium">
        {fill(s.bannerTitle, { file: filename })}
      </p>
      <p className="mt-1 text-small text-fg-soft">{s.bannerText}</p>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <button type="button" className="btn-secondary dv-toolbtn" disabled={busy} onClick={onKeep}>
          {saved ? s.keepReplace : s.keep}
        </button>
        <button type="button" className="link-quiet dv-toolbtn text-small" disabled={busy} onClick={onOwn}>
          {saved ? s.openOwn : s.openAuto}
        </button>
      </div>
    </section>
  );
}
