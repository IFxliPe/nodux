"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import type { AskQuery, QueryResponse, QueryResult } from "@/lib/api/askTypes";
import { ApiError, askDataset, type AskInput } from "@/lib/api/client";
import type { ColumnProfile, FilterClause, KindOverrides } from "@/lib/api/exploreTypes";
import { emptyBuilder, fromDraft, type BuilderState } from "@/lib/ask/builder";
import { exampleQuestions } from "@/lib/ask/examples";

import { AnswerCard } from "../ask/AnswerCard";
import { AskBox } from "../ask/AskBox";
import { QueryBuilder } from "../ask/QueryBuilder";

export type AskPageProps = {
  file: File;
  sheet: string | null;
  overrides: KindOverrides;
  filters: FilterClause[];
  columns: ColumnProfile[];
};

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
export function AskPage({ file, sheet, overrides, filters, columns }: AskPageProps) {
  // The explorer filters each answer was computed with, shown on the card.
  const [answer, setAnswer] = useState<{ response: QueryResponse; filters: FilterClause[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [builder, setBuilder] = useState<Builder>(null);
  const controller = useRef<AbortController | null>(null);
  const lastAsk = useRef<AskInput | null>(null);
  const builderKey = useRef(0);
  const examples = useMemo(() => exampleQuestions(columns), [columns]);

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
      .then((answer) => {
        if (current.signal.aborted) return;
        setAnswer({ response: answer, filters: used });
        if (answer.status === "needs_builder") openBuilder(fromDraft(answer.draft));
        else if ("text" in ask) setBuilder(null);
      })
      .catch((cause: unknown) => {
        if (current.signal.aborted) return;
        setError(cause instanceof ApiError ? cause.message : "The question could not be answered.");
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
        {loading && <p>Working on it…</p>}
      </div>

      {error && (
        <div role="alert" className="border border-warn/60 px-4 py-3">
          <p className="font-medium text-warn">The question could not be answered</p>
          <p className="mt-1 text-fg-soft">{error}</p>
          <button
            type="button"
            className="btn-secondary mt-3"
            onClick={() => lastAsk.current && run(lastAsk.current)}
          >
            Try again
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
            />
          ) : (
            <section aria-labelledby="ask-partial-title" className="border border-line px-4 py-4 sm:px-5">
              <h3 id="ask-partial-title" className="font-semibold">
                I understood part of this question. Complete it below.
              </h3>
              {response.recognised.length > 0 && (
                <p className="mt-2 text-small text-fg-soft">Understood: {response.recognised.join(", ")}</p>
              )}
              {response.unknown.length > 0 && (
                <p className="mt-1 text-small text-fg-soft">Not understood: {response.unknown.join(", ")}</p>
              )}
            </section>
          )}
        </div>
      )}

      {builder ? (
        <QueryBuilder key={builder.key} columns={columns} initial={builder.state} onRun={onRunQuery} />
      ) : (
        <button type="button" className="link-quiet text-small" onClick={() => openBuilder(emptyBuilder())}>
          Or build the question step by step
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
  };
}
