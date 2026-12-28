"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import type { AskQuery, QueryResponse, QueryResult } from "@/lib/api/askTypes";
import { ApiError, askDataset, type AskInput } from "@/lib/api/client";
import type { ColumnProfile, FilterClause, KindOverrides } from "@/lib/api/exploreTypes";
import { emptyBuilder, fromDraft, type BuilderState } from "@/lib/ask/builder";
import { exampleQuestions } from "@/lib/ask/examples";
import { errorText, fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";

import { AnswerCard } from "../ask/AnswerCard";
import { AskBox } from "../ask/AskBox";
import { ReadAsList } from "../ask/ReadAsList";
import { QueryBuilder } from "../ask/QueryBuilder";

export type AskPageProps = {
  file: File;
  sheet: string | null;
  overrides: KindOverrides;
  filters: FilterClause[];
  columns: ColumnProfile[];
  /** The last answer, kept by the Explorer so it survives page switches. */
  answer: AskAnswer | null;
  onAnswer(answer: AskAnswer): void;
};

/** An answer and the explorer filters it was computed with (shown on the card). */
export type AskAnswer = { response: QueryResponse; filters: FilterClause[] };

type Answered = QueryResponse & { status: "answered"; result: QueryResult; interpretation: string };

function isAnswered(response: QueryResponse): response is Answered {
  return response.status === "answered" && response.result !== null && response.interpretation !== null;
}

type Builder = { key: number; state: BuilderState } | null;

/**
 * Ask: a question in plain words, or the guided builder. The backend parses
 * and computes; a number is shown only for a fully understood question.
 * Each request aborts the previous one, so the latest question wins.
 */
export function AskPage({ file, sheet, overrides, filters, columns, answer, onAnswer }: AskPageProps) {
  const { t, locale } = useAppText();
  const [error, setError] = useState<{ code: string | null; message: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [builder, setBuilder] = useState<Builder>(null);
  const controller = useRef<AbortController | null>(null);
  const lastAsk = useRef<AskInput | null>(null);
  const builderKey = useRef(0);
  const examples = useMemo(() => exampleQuestions(columns, locale), [columns, locale]);

  useEffect(() => () => controller.current?.abort(), []);

  function openBuilder(state: BuilderState) {
    builderKey.current += 1;
    setBuilder({ key: builderKey.current, state });
  }

  function run(ask: AskInput) {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    lastAsk.current = ask;
    const used = filters;
    setLoading(true);
    setError(null);
    askDataset(file, { sheet, overrides, filters: used }, ask, current.signal)
      .then((reply) => {
        if (current.signal.aborted) return;
        onAnswer({ response: reply, filters: used });
        if (reply.status === "needs_builder") openBuilder(fromDraft(reply.draft));
        else if ("text" in ask) setBuilder(null);
      })
      .catch((cause: unknown) => {
        if (current.signal.aborted) return;
        setError(cause instanceof ApiError ? { code: cause.code, message: cause.message } : { code: null, message: "" });
      })
      .finally(() => {
        if (!current.signal.aborted) setLoading(false);
      });
  }

  const onRunQuery = (query: AskQuery) => run({ query });
  const response = answer?.response ?? null;

  return (
    <div className="space-y-6">
      <AskBox examples={examples} onAsk={(text) => run({ text })} />

      <div aria-live="polite" className="min-h-5 text-small text-fg-soft">
        {loading && <p>{t.ask.working}</p>}
      </div>

      {error && (
        <div role="alert" className="border border-warn/60 px-4 py-3">
          <p className="font-medium text-warn">{t.ask.failedTitle}</p>
          <p className="mt-1 text-fg-soft">
            {error.code === null ? t.ask.failed : errorText(t, error.code, error.message)}
          </p>
          <button
            type="button"
            className="btn-secondary mt-3"
            onClick={() => lastAsk.current && run(lastAsk.current)}
          >
            {t.common.retry}
          </button>
        </div>
      )}

      {response && answer && !error && (
        <div aria-busy={loading} className={`transition-opacity ${loading ? "opacity-60" : ""}`}>
          {isAnswered(response) ? (
            <AnswerCard
              response={response}
              explorerFilters={answer.filters}
              onEdit={() => openBuilder(response.query ? fromDraft(draftOf(response.query)) : emptyBuilder())}
              onRun={onRunQuery}
            />
          ) : (
            <section aria-labelledby="ask-partial-title" className="border border-line px-4 py-4 sm:px-5">
              <h3 id="ask-partial-title" className="font-semibold">
                {t.ask.partialTitle}
              </h3>
              {response.recognised.length > 0 && (
                <p className="mt-2 text-small text-fg-soft">
                  {fill(t.ask.understood, { words: response.recognised.join(", ") })}
                </p>
              )}
              {response.unknown.length > 0 && (
                <p className="mt-1 text-small text-fg-soft">
                  {fill(t.ask.notUnderstood, { words: response.unknown.join(", ") })}
                </p>
              )}
              <ReadAsList response={response} />
            </section>
          )}
        </div>
      )}

      {builder ? (
        <QueryBuilder key={builder.key} columns={columns} initial={builder.state} onRun={onRunQuery} />
      ) : (
        <button type="button" className="link-quiet text-small" onClick={() => openBuilder(emptyBuilder())}>
          {t.ask.openBuilder}
        </button>
      )}
    </div>
  );
}

function draftOf(query: AskQuery): BuilderState {
  return {
    agg: query.measure.agg,
    column: query.measure.column,
    group_by: query.group_by,
    time_grain: query.time_grain,
    filters: query.filters,
    sort: query.sort,
    limit: query.limit,
    share: query.share,
  };
}
