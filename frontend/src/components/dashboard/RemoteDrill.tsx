"use client";

import { useEffect, useState } from "react";

import type { AskQuery, QueryResult } from "@/lib/api/askTypes";
import { askDataset } from "@/lib/api/client";
import { answerHeaders } from "@/lib/ask/describe";
import { formatNumber } from "@/lib/format";
import { useAppText } from "@/lib/i18n/app/useAppText";

import { BlockTable } from "./charts/BlockTable";
import type { DashboardSource } from "./useAssociation";

export interface RemoteRequest {
  query: AskQuery;
  caption: string;
}

/** A drill the cube can't answer, run by /query: loading state, then a
 * fixed table labelled with its filters. */
export function RemoteDrill({
  source,
  request,
  onClose,
}: {
  source: DashboardSource;
  request: RemoteRequest;
  onClose(): void;
}) {
  const { t, locale } = useAppText();
  const d = t.dashboard;
  const [answer, setAnswer] = useState<{
    request: RemoteRequest;
    result: QueryResult | null;
  } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    askDataset(
      source.file,
      { sheet: source.sheet, overrides: source.overrides },
      { query: request.query },
      controller.signal,
    )
      .then((response) =>
        setAnswer({
          request,
          result: response.status === "answered" ? response.result : null,
        }),
      )
      .catch(() => {
        if (!controller.signal.aborted) setAnswer({ request, result: null });
      });
    return () => controller.abort();
  }, [source, request]);
  const current = answer?.request === request ? answer : null;
  const cell = (v: string | number | null) =>
    v === null ? "—" : typeof v === "number" ? formatNumber(v, 4, locale) : v;
  return (
    <div className="dv-remote">
      <p className="dv-remote__caption">{request.caption}</p>
      {current === null ? (
        <p aria-live="polite" className="text-small text-fg-soft">
          {d.drillLoading}
        </p>
      ) : current.result === null ? (
        <p role="alert" className="text-small text-warn">
          {d.drillFailed}
        </p>
      ) : (
        <BlockTable
          caption={request.caption}
          head={answerHeaders(request.query, t)}
          rows={current.result.rows.map((r) => r.map(cell))}
        />
      )}
      <button type="button" className="link-quiet text-small" onClick={onClose}>
        {d.drillClose}
      </button>
    </div>
  );
}
