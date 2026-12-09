"use client";

import { useId, useState, type FormEvent } from "react";

const MAX_CHARS = 300;

type Props = {
  examples: string[];
  onAsk(text: string): void;
};

/** The question box: free text in English, Spanish or French, plus example chips. */
export function AskBox({ examples, onAsk }: Props) {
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
      <form role="search" aria-label="Ask a question" onSubmit={submit}>
        <label htmlFor={inputId} className="block font-medium">
          Ask a question about this file
        </label>
        <p id={hintId} className="text-small text-fg-mute">
          English, Spanish or French. Python computes every number.
        </p>
        <div className="mt-2 flex flex-col gap-2 sm:flex-row">
          <input
            id={inputId}
            type="text"
            value={text}
            maxLength={MAX_CHARS}
            aria-describedby={hintId}
            autoComplete="off"
            placeholder="e.g. average satisfaction by country"
            onChange={(event) => setText(event.target.value)}
            className="min-h-11 w-full min-w-0 flex-1 border border-line bg-surface px-3 text-fg placeholder:text-fg-mute"
          />
          <button type="submit" className="btn-primary" disabled={!text.trim()}>
            Ask
          </button>
        </div>
      </form>
      {examples.length > 0 && (
        <div className="mt-3">
          <p className="text-small text-fg-mute">Try</p>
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
