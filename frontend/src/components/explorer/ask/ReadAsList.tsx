"use client";

import type { AskQuery, QueryResponse } from "@/lib/api/askTypes";
import { otherAgg, readAsLines } from "@/lib/ask/describe";
import { useAppText } from "@/lib/i18n/app/useAppText";

/** What Ask assumed about the question, one line each. With `onRun`, the line
 * about "average or total" (always the last one) offers the other. */
export function ReadAsList({ response, onRun }: { response: QueryResponse; onRun?(query: AskQuery): void }) {
  const { t, locale } = useAppText();
  const lines = readAsLines(response, t, locale);
  if (lines.length === 0) return null;
  const other = onRun ? otherAgg(response) : null;
  return (
    <ul className="mt-2 space-y-1 text-small text-fg-soft" data-testid="read-as">
      {lines.map((line, i) => (
        <li key={line} className="flex flex-wrap items-center gap-x-3 break-words">
          <span className="min-w-0">{line}</span>
          {other && i === lines.length - 1 && (
            <button type="button" className="link-quiet" onClick={() => onRun?.(other)}>
              {other.measure.agg === "sum" ? t.ask.showTotal : t.ask.showAverage}
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
