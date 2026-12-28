"use client";

import { useId, type ReactNode } from "react";

import { ACCEPTED_FILES } from "@/lib/explore/files";
import { fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";
import type { SharedView } from "@/lib/share/link";

type Props = {
  view: SharedView;
  /** Name of the last file that was not the one in the link. */
  refused: string | null;
  busy: boolean;
  onPick(files: FileList | null): void;
  onIgnore(): void;
  /** Loading and error messages, next to the button that caused them. */
  children: ReactNode;
};

/** A link to a view of someone's own file (M19): the file is not in the
 * link, so the visitor chooses it here (or drops it below). */
export function SharedCard({ view, refused, busy, onPick, onIgnore, children }: Props) {
  const { t } = useAppText();
  const s = t.share;
  const id = useId();
  return (
    <section aria-labelledby={`${id}-title`} className="mb-8 border border-accent/60 px-4 py-4">
      <h2 id={`${id}-title`} className="text-lg font-semibold break-words">
        {fill(s.cardTitle, { file: view.filename })}
      </h2>
      {view.sheet && <p className="mt-1 text-small text-fg-soft break-words">{fill(s.cardSheet, { sheet: view.sheet })}</p>}
      <p className="mt-1 text-fg-soft">{s.cardText}</p>
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <label htmlFor={`${id}-file`} className="btn-primary cursor-pointer">
          {t.upload.choose}
        </label>
        <input
          id={`${id}-file`}
          type="file"
          accept={ACCEPTED_FILES}
          className="sr-only"
          disabled={busy}
          onChange={(event) => {
            onPick(event.target.files);
            event.target.value = "";
          }}
        />
        <button type="button" className="link-quiet text-small disabled:opacity-50" disabled={busy} onClick={onIgnore}>
          {s.ignore}
        </button>
      </div>
      {refused !== null && (
        <p role="alert" className="mt-3 font-medium text-warn break-words">
          {fill(s.cardRefused, { file: refused })}
        </p>
      )}
      {children}
    </section>
  );
}
