"use client";

import { useId, useState, type FormEvent } from "react";

import { useAppText } from "@/lib/i18n/app/useAppText";

const MAX_CHARS = 300;

type Props = {
  examples: string[];
  onAsk(text: string): void;
};

/** The question box: free text in English, Spanish or French, plus example chips. */
export function AskBox({ examples, onAsk }: Props) {
  const { t } = useAppText();
  const [text, setText] = useState("");
  const inputId = useId();
  const hintId = useId();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const question = text.trim();
    if (question) onAsk(question);
  }

  function pick(example: string) {
    setText(example);
    onAsk(example);
  }

  return (
    <div>
      <form role="search" aria-label={t.ask.formAria} onSubmit={submit}>
        <label htmlFor={inputId} className="block font-medium">
          {t.ask.label}
        </label>
        <p id={hintId} className="text-small text-fg-mute">
          {t.ask.hint}
        </p>
        <div className="mt-2 flex flex-col gap-2 sm:flex-row">
          <input
            id={inputId}
            type="text"
            value={text}
            maxLength={MAX_CHARS}
            aria-describedby={hintId}
            autoComplete="off"
            placeholder={t.ask.placeholder}
            onChange={(event) => setText(event.target.value)}
            className="min-h-11 w-full min-w-0 flex-1 border border-line bg-surface px-3 text-fg placeholder:text-fg-mute"
          />
          <button type="submit" className="btn-primary" disabled={!text.trim()}>
            {t.ask.submit}
          </button>
        </div>
      </form>
      {examples.length > 0 && (
        <div className="mt-3">
          <p className="text-small text-fg-mute">{t.ask.tryLabel}</p>
          <ul className="mt-1 flex flex-wrap gap-2">
            {examples.map((example) => (
              <li key={example} className="max-w-full">
                <button type="button" className="ex-chip max-w-full text-left" onClick={() => pick(example)}>
                  <span className="truncate">{example}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
