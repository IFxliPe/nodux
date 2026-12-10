"use client";

import { useCallback, useEffect, useState } from "react";

import { ApiError, getHealth } from "@/lib/api/client";
import type { HealthResponse } from "@/lib/api/types";
import { errorText, fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";

type State =
  | { kind: "checking" }
  | { kind: "online"; health: HealthResponse }
  | { kind: "offline"; code: string | null; message: string };

/**
 * Small live indicator of the backend health check (GET /api/v1/health).
 * It shows the backend's own answer, or why it could not be reached.
 */
export function BackendStatus() {
  const { t } = useAppText();
  const [state, setState] = useState<State>({ kind: "checking" });

  // Only sets state from async callbacks, so it is safe to start inside an effect.
  const check = useCallback((signal?: AbortSignal) => {
    getHealth(signal)
      .then((health) => setState({ kind: "online", health }))
      .catch((error: unknown) => {
        if (signal?.aborted) return;
        // Translated at render, so the text follows a language switch.
        setState(
          error instanceof ApiError
            ? { kind: "offline", code: error.code, message: error.message }
            : { kind: "offline", code: null, message: "" },
        );
      });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    check(controller.signal);
    return () => controller.abort();
  }, [check]);

  const dot =
    state.kind === "online"
      ? "bg-accent"
      : state.kind === "offline"
        ? "bg-warn"
        : "bg-fg-mute";

  return (
    <p className="flex items-center gap-2 text-small text-fg-mute" role="status" aria-live="polite">
      <span aria-hidden="true" className={`inline-block size-2 rounded-full ${dot}`} />
      {state.kind === "checking" && <span>{t.footer.apiChecking}</span>}
      {state.kind === "online" && (
        <span>
          {fill(t.footer.apiOnline, {
            service: state.health.service,
            version: state.health.version,
            environment: state.health.environment,
          })}
        </span>
      )}
      {state.kind === "offline" && (
        <>
          <span>
            {fill(t.footer.apiOffline, {
              message: state.code ? errorText(t, state.code, state.message) : t.errors.unreachable,
            })}
          </span>
          <button type="button" className="link-quiet" onClick={() => {
              setState({ kind: "checking" });
              check();
            }}
          >
            {t.common.retry}
          </button>
        </>
      )}
    </p>
  );
}
