"use client";

import { fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";

import type { BlockWord } from "./blockText";
import { useHover } from "./HoverContext";

export interface SummaryItem {
  text: string;
  words: BlockWord[];
}

type Part = { text: string; word?: BlockWord };

/** Splits a sentence around the value labels it names (longest first, first
 * occurrence each), so those words can be buttons. */
export function splitWords(text: string, words: BlockWord[]): Part[] {
  let parts: Part[] = [{ text }];
  for (const word of [...words].sort((a, b) => b.text.length - a.text.length)) {
    if (word.text.length === 0) continue;
    const at = parts.findIndex((p) => !p.word && p.text.includes(word.text));
    if (at === -1) continue;
    const plain = parts[at].text;
    const i = plain.indexOf(word.text);
    const pieces: Part[] = [
      { text: plain.slice(0, i) },
      { text: word.text, word },
      { text: plain.slice(i + word.text.length) },
    ].filter((p) => p.text.length > 0);
    parts = [...parts.slice(0, at), ...pieces, ...parts.slice(at + 1)];
  }
  return parts;
}

/** The living headline (the page's one bold element) and the summary,
 * whose value words filter the dashboard and light up the matching marks. */
export function Headline({
  headline,
  summary,
  selected,
  onPick,
}: {
  headline: string;
  summary: SummaryItem[];
  selected(column: string, code: number): boolean;
  onPick(column: string, code: number): void;
}) {
  const { t } = useAppText();
  const { hover, setHover } = useHover();
  return (
    <div className="dv-story">
      <p className="dv-headline" aria-live="polite">
        <span key={headline} className="dv-headline__swap">
          {headline}
        </span>
      </p>
      {summary.length > 0 && (
        <p className="dv-summary">
          {summary.map((item, i) => {
            const text = /[.!?]$/.test(item.text) ? item.text : `${item.text}.`;
            return (
              <span key={i}>
                {i > 0 && " "}
                {splitWords(text, item.words).map((part, j) => {
                  const word = part.word;
                  if (!word) return <span key={j}>{part.text}</span>;
                  const lit =
                    hover?.column === word.column && hover.code === word.code;
                  return (
                    <button
                      key={j}
                      type="button"
                      className={`dv-word ${lit ? "is-lit" : ""}`}
                      aria-pressed={selected(word.column, word.code)}
                      aria-label={fill(t.dashboard.pick, {
                        label: `${word.column}: ${word.text}`,
                      })}
                      onClick={() => onPick(word.column, word.code)}
                      onMouseEnter={() =>
                        setHover({ column: word.column, code: word.code })
                      }
                      onMouseLeave={() => setHover(null)}
                      onFocus={() =>
                        setHover({ column: word.column, code: word.code })
                      }
                      onBlur={() => setHover(null)}
                    >
                      {part.text}
                    </button>
                  );
                })}
              </span>
            );
          })}
        </p>
      )}
    </div>
  );
}
