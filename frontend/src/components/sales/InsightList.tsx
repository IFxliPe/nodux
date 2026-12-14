import { useId } from "react";

import type { AnalysisFilters, Insight, InsightSeverity } from "@/lib/api/types";
import { formatDate } from "@/lib/format";
import { fill, type AppMessages } from "@/lib/i18n/app";
import type { Locale } from "@/lib/i18n/locale";
import { useAppText } from "@/lib/i18n/app/useAppText";
import { describeInsight, severityLabel } from "@/lib/insights/templates";

/** Marks shown next to the severity word; the word carries the meaning. */
const SEVERITY_MARK: Record<InsightSeverity, { mark: string; className: string }> = {
  alert: { mark: "▲", className: "text-warn" },
  watch: { mark: "●", className: "text-warn" },
  info: { mark: "■", className: "text-accent" },
};

function describeFilters(filters: AnalysisFilters, t: AppMessages, locale: Locale): string {
  const s = t.insights;
  const from = filters.date_from ? formatDate(filters.date_from, locale) : null;
  const to = filters.date_to ? formatDate(filters.date_to, locale) : null;
  const dates =
    from && to
      ? fill(s.dateRange, { from, to })
      : from
        ? fill(s.dateFrom, { from })
        : to
          ? fill(s.dateTo, { to })
          : s.allDates;
  const categories =
    filters.categories.length === 0
      ? s.allCategories
      : filters.categories.length === 1
        ? fill(s.oneCategory, { name: filters.categories[0] })
        : fill(s.manyCategories, { n: filters.categories.length });
  return fill(s.basedOn, { dates, categories });
}

function InsightCard({ insight, t, locale }: { insight: Insight; t: AppMessages; locale: Locale }) {
  const text = describeInsight(insight, t, locale);
  const { mark, className } = SEVERITY_MARK[insight.severity];
  return (
    <li className="border border-line bg-surface px-4 py-4">
      <p className="text-small font-semibold uppercase tracking-wide">
        <span aria-hidden="true" className={className}>
          {mark}
        </span>{" "}
        {severityLabel(t, insight.severity)}
      </p>
      <p className="mt-2 font-medium">{text.title}</p>
      <p className="mt-1 text-small tabular-nums text-fg-soft">{text.evidence}</p>
      {text.notes.length > 0 && (
        <ul className="mt-2 space-y-1 text-small text-fg-mute">
          {text.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
      <details className="mt-3 text-small">
        <summary className="cursor-pointer text-fg-soft">{t.insights.whyThis}</summary>
        <p className="mt-2 text-fg-mute">{text.why}</p>
      </details>
    </li>
  );
}

/**
 * Rule-based findings from the backend. This component only words and lays
 * them out; which findings exist and every figure come from Python.
 */
export function InsightList({ insights, filters }: { insights: Insight[]; filters: AnalysisFilters }) {
  const id = useId();
  const { t, locale } = useAppText();
  return (
    <section aria-labelledby={id} className="border border-line px-4 py-5 sm:px-6">
      <h3 id={id} className="font-semibold">
        {t.insights.title}
      </h3>
      <p className="mt-1 text-small text-fg-mute">{describeFilters(filters, t, locale)}</p>
      {insights.length === 0 ? (
        <p className="mt-5 text-small text-fg-soft">{t.insights.none}</p>
      ) : (
        <ol className="mt-5 grid gap-3 lg:grid-cols-2">
          {insights.map((insight) => (
            <InsightCard
              key={`${insight.rule}-${insight.dimension}-${insight.subject ?? ""}`}
              insight={insight}
              t={t}
              locale={locale}
            />
          ))}
        </ol>
      )}
    </section>
  );
}
