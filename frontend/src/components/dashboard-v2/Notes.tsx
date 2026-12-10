"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import { NOTE_MAX_CHARS, type Note } from "@/lib/dashboard/state";
import { fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";

export interface NoteTarget {
  code: number | null;
  label: string;
}

/** Write or edit one note: what it is about (whole block or one bar or
 * period) and up to 280 characters. Escape cancels. */
export function NoteEditor({
  targets,
  initialCode,
  initialText,
  onSave,
  onCancel,
}: {
  targets: NoteTarget[];
  initialCode: number | null;
  initialText: string;
  onSave(code: number | null, text: string): void;
  onCancel(): void;
}) {
  const { t } = useAppText();
  const n = t.tools;
  const id = useId();
  const [code, setCode] = useState<number | null>(initialCode);
  const [text, setText] = useState(initialText);
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    // after a bar menu closes (it returns focus to its bar on the next frame)
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => area.current?.focus());
    });
    return () => {
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
    };
  }, []);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (text.trim() !== "") onSave(code, text);
  };
  return (
    <form
      className="dv-note-editor"
      onSubmit={submit}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onCancel();
        }
      }}
    >
      {targets.length > 1 && (
        <label className="dv-note-editor__about">
          <span>{n.noteAbout}</span>
          <select
            value={code === null ? "" : String(code)}
            onChange={(e) => setCode(e.target.value === "" ? null : Number(e.target.value))}
          >
            {targets.map((target) => (
              <option key={target.code ?? "all"} value={target.code === null ? "" : String(target.code)}>
                {target.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <label htmlFor={`${id}-text`} className="dv-note-editor__label">
        {n.noteLabel}
      </label>
      <textarea
        ref={area}
        id={`${id}-text`}
        aria-describedby={`${id}-hint`}
        maxLength={NOTE_MAX_CHARS}
        rows={3}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <p id={`${id}-hint`} className="dv-note-editor__hint tabular-nums">
        {fill(n.noteHint, { max: String(NOTE_MAX_CHARS) })} {text.length}/{NOTE_MAX_CHARS}
      </p>
      <div className="dv-note-editor__actions">
        <button type="submit" className="btn-secondary" disabled={text.trim() === ""}>
          {n.noteSave}
        </button>
        <button type="button" className="link-quiet text-small" onClick={onCancel}>
          {n.noteCancel}
        </button>
      </div>
    </form>
  );
}

/** The notes of one block (or the loose ones), with edit and delete unless
 * read-only (presentation, print). */
export function NoteList({
  notes,
  about,
  onEdit,
  onDelete,
  title,
}: {
  notes: Note[];
  about(note: Note): string | null;
  onEdit?(note: Note): void;
  onDelete?(note: Note): void;
  title?: string;
}) {
  const { t } = useAppText();
  const n = t.tools;
  if (notes.length === 0) return null;
  return (
    <section className="dv-notes" aria-label={title ?? n.notes}>
      <ul>
        {notes.map((note) => {
          const label = about(note);
          return (
            <li key={note.id} className="dv-notes__item">
              <span className="dv-notes__dot" aria-hidden="true" />
              <p className="dv-notes__text">
                {label && <b>{label}: </b>}
                {note.text}
              </p>
              {onEdit && (
                <button type="button" className="link-quiet text-small" onClick={() => onEdit(note)}>
                  {n.editNote}
                </button>
              )}
              {onDelete && (
                <button
                  type="button"
                  className="dv-iconbtn dv-iconbtn--sm"
                  aria-label={`${n.deleteNote}: ${note.text.slice(0, 40)}`}
                  onClick={() => onDelete(note)}
                >
                  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                    <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                  </svg>
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
