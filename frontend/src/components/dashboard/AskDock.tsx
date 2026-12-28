"use client";

import { forwardRef, useEffect, useId, useState, type FormEvent } from "react";

import type { QueryResponse, QueryResult } from "@/lib/api/askTypes";
import { ApiError, askDataset, type AskInput } from "@/lib/api/client";
import type { ColumnProfile, FilterClause } from "@/lib/api/exploreTypes";
import { exampleQuestions } from "@/lib/ask/examples";
import type { Pin } from "@/lib/dashboard/state";
import { errorText } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";

import { AnswerCard } from "../explorer/ask/AnswerCard";
import type { DashboardSource } from "./useAssociation";

type Answered = QueryResponse & { status: "answered"; result: QueryResult; interpretation: string };

function isAnswered(r: QueryResponse): r is Answered {
  return r.status === "answered" && r.result !== null && r.interpretation !== null;
}

type Reply =
  | { state: "loading" }
  | { state: "failed"; message: string }
  | { state: "builder" }
  | { state: "answered"; response: Answered; question: string; clauses: FilterClause[]; allRows: boolean };

type DockRequest = { ask: AskInput; question: string; clauses: FilterClause[]; allRows: boolean };

/** "Ask this dashboard": a question under the dashboard filters (when they
 * can be sent), its answer, and "Pin to dashboard". */
export const AskDock = forwardRef<
  HTMLInputElement,
  {
    source: DashboardSource;
    /** The dashboard filters as clauses; null when they can't be sent. */
    clauses: FilterClause[] | null;
    columns: ColumnProfile[] | null;
    /** A question sent from Ctrl+K; n changes on every send. */
    incoming: { text: string; n: number } | null;
    onPin(pin: Omit<Pin, "id">): void;
    onOpenAsk(): void;
  }
>(function AskDock({ source, clauses, columns, incoming, onPin, onOpenAsk }, ref) {
  const { t, locale } = useAppText();
  const s = t.tools;
  const id = useId();
  const [text, setText] = useState("");
  const [reply, setReply] = useState<Reply | null>(null);
  const [request, setRequest] = useState<DockRequest | null>(null);
  const [pinned, setPinned] = useState(false);

  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    const { ask, question, clauses, allRows } = request;
    askDataset(source.file, { sheet: source.sheet, overrides: source.overrides, filters: clauses }, ask, controller.signal)
      .then((response) => {
        if (!isAnswered(response)) setReply({ state: "builder" });
        else setReply({ state: "answered", response, question, clauses, allRows });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setReply({
          state: "failed",
          message: error instanceof ApiError ? errorText(t, error.code, error.message) : s.askFailed,
        });
      });
    return () => controller.abort();
    // t only changes the error words; a language switch must not re-ask
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request, source]);

  const send = (question: string) => {
    const trimmed = question.trim();
    if (trimmed === "") return;
    setText(trimmed);
    setPinned(false);
    setReply({ state: "loading" });
    setRequest({ ask: { text: trimmed }, question: trimmed, clauses: clauses ?? [], allRows: clauses === null });
  };
  const [seen, setSeen] = useState<number | null>(null);
  if (incoming && incoming.n !== seen) {
    setSeen(incoming.n);
    send(incoming.text);
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    send(text);
  };
  const examples = columns ? exampleQuestions(columns, locale).slice(0, 3) : [];

  return (
    <section className="dv-ask" aria-labelledby={`${id}-title`} data-no-print>
      <h3 id={`${id}-title`} className="dv-ask__title">
        {s.askDock}
      </h3>
      <form role="search" aria-labelledby={`${id}-title`} onSubmit={submit} className="dv-ask__form">
        <input
          ref={ref}
          type="text"
          value={text}
          maxLength={300}
          autoComplete="off"
          aria-label={s.askDock}
          aria-describedby={`${id}-hint`}
          placeholder={t.ask.placeholder}
          onChange={(e) => setText(e.target.value)}
        />
        <button type="submit" className="btn-primary" disabled={text.trim() === ""}>
          {s.askSend}
        </button>
      </form>
      <p id={`${id}-hint`} className="dv-ask__hint">
        {s.askHint}
      </p>
      {examples.length > 0 && (
        <ul className="dv-ask__examples">
          {examples.map((example) => (
            <li key={example}>
              <button type="button" className="ex-chip" onClick={() => send(example)}>
                {example}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div aria-live="polite" className="dv-ask__reply">
        {reply?.state === "loading" && <p className="text-small text-fg-soft">{s.askLoading}</p>}
        {reply?.state === "failed" && (
          <p role="alert" className="text-small text-warn">
            {reply.message}
          </p>
        )}
        {reply?.state === "builder" && (
          <p className="text-small text-fg-soft">
            {s.askBuilder}{" "}
            <button type="button" className="link-quiet" onClick={onOpenAsk}>
              {s.openAsk}
            </button>
          </p>
        )}
        {reply?.state === "answered" && (
          <>
            {reply.allRows && <p className="mb-2 text-small text-fg-mute">{s.askAllRows}</p>}
            <AnswerCard
              response={reply.response}
              explorerFilters={reply.clauses}
              onEdit={onOpenAsk}
              onRun={(query) => {
                // The card stays until the other figure arrives, under the same filters.
                setPinned(false);
                setRequest({ ask: { query }, question: reply.question, clauses: reply.clauses, allRows: reply.allRows });
              }}
              titleId={`${id}-answer`}
              heading="h4"
              actions={
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={pinned || reply.response.query === null}
                  onClick={() => {
                    if (reply.response.query === null) return;
                    setPinned(true);
                    onPin({ question: reply.question, query: reply.response.query, clauses: reply.clauses });
                  }}
                >
                  {pinned ? s.pinned : s.pin}
                </button>
              }
            />
          </>
        )}
      </div>
    </section>
  );
});

/** A pinned Ask answer that the cube can't follow: asked again (query
 * JSON + the filters it was asked under) whenever it is shown. */
export function PinBody({ pin, source, onOpenAsk }: { pin: Pin; source: DashboardSource; onOpenAsk(): void }) {
  const { t } = useAppText();
  const s = t.tools;
  const id = useId();
  const [reply, setReply] = useState<{ pin: Pin; response: Answered | null; failed: boolean } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    askDataset(
      source.file,
      { sheet: source.sheet, overrides: source.overrides, filters: pin.clauses },
      { query: pin.query },
      controller.signal,
    )
      .then((response) => setReply({ pin, response: isAnswered(response) ? response : null, failed: !isAnswered(response) }))
      .catch(() => {
        if (!controller.signal.aborted) setReply({ pin, response: null, failed: true });
      });
    return () => controller.abort();
  }, [pin, source]);
  const current = reply?.pin === pin ? reply : null;
  if (!current) return <p className="text-small text-fg-soft">{s.pinLoading}</p>;
  if (!current.response) return <p className="text-small text-warn">{s.pinFailed}</p>;
  return (
    <AnswerCard
      response={current.response}
      explorerFilters={pin.clauses}
      onEdit={onOpenAsk}
      titleId={`${id}-pin`}
      heading="h4"
    />
  );
}
