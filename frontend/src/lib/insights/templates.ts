/**
 * Plain-language sentences for rule-based insights, in the app's locales.
 *
 * The backend decides which findings exist and computes every figure; this
 * module only words them. Figures are formatted with lib/format (string
 * operations), so no number is recomputed here. Sentences come from the app
 * dictionary (`t.insights`); subject names from the file are never translated.
 */

import type { Insight, InsightLimitation, InsightSeverity } from "@/lib/api/types";
import { formatCount, formatDate, formatMoney, formatMonth, formatPercent } from "@/lib/format";
import { fill, type AppMessages } from "@/lib/i18n/app";
import type { Locale } from "@/lib/i18n/locale";

export interface InsightText {
  title: string;
  evidence: string;
  why: string;
  notes: string[];
}

export function severityLabel(t: AppMessages, severity: InsightSeverity): string {
  return t.insights.severity[severity];
}

function unsigned(ratio: string): string {
  return ratio.startsWith("-") ? ratio.slice(1) : ratio;
}

/** Calendar check only: does an ISO date fall on the last day of its month? */
function isMonthEnd(iso: string): boolean {
  const [year, month, day] = iso.split("-").map(Number);
  return day === new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function describeInsight(insight: Insight, t: AppMessages, locale: Locale): InsightText {
  const s = t.insights;
  const { values: v, baseline: b, subject } = insight;
  const name = subject ?? "";
  /** Ratio string -> percent; "" (no value) -> "—". */
  const percent = (ratio: string | undefined) => formatPercent(ratio ? ratio : null, locale);
  const money = (value: string | undefined, fallback = "") => formatMoney(value ?? fallback, locale);
  const count = (value: string | undefined) => formatCount(Number(value ?? 0), locale);
  const month = (key: string) => formatMonth(key, locale);
  const date = (iso: string) => formatDate(iso, locale);
  const noun = s.nouns[insight.dimension];

  /** Which compared month is cut short, as the backend flagged with partial_month. */
  function partialMonthNotes(): string[] {
    const { first_date: first = "", last_date: last = "" } = v;
    const previous = b.month ?? "";
    const notes: string[] = [];
    if (first.startsWith(`${previous}-`) && !first.endsWith("-01")) {
      notes.push(fill(s.partialStart, { month: month(previous), date: date(first) }));
    }
    if (last && !isMonthEnd(last)) {
      notes.push(fill(s.partialEnd, { month: month(name), date: date(last) }));
    }
    return notes;
  }

  function notesFor(limitation: InsightLimitation): string[] {
    switch (limitation) {
      case "partial_month":
        return partialMonthNotes();
      case "few_rows":
        return [s.fewRows];
      case "excluded_rows":
        return [s.someExcluded];
    }
  }

  const notes = insight.limitations.flatMap(notesFor);
  const threshold = percent(insight.threshold);

  switch (insight.rule) {
    case "month_change": {
      const current = month(name);
      const previous = month(b.month ?? "");
      const direction = (v.change ?? "").startsWith("-") ? s.fell : s.rose;
      return {
        title: fill(s.monthChangeTitle, { direction, pct: percent(unsigned(v.change ?? "")), month: current, previous }),
        evidence: fill(s.monthChangeEvidence, {
          month: current,
          revenue: money(v.revenue),
          previous,
          previousRevenue: money(b.revenue),
        }),
        why: fill(s.monthChangeWhy, { threshold }),
        notes,
      };
    }
    case "concentration":
      return {
        title: fill(s.concentrationTitle, { name, share: percent(v.share) }),
        evidence: fill(s.concentrationEvidence, {
          revenue: money(v.revenue),
          total: money(b.total_revenue),
          groups: count(b.groups),
          many: noun.many,
        }),
        why: fill(s.concentrationWhy, { one: noun.one, threshold }),
        notes,
      };
    case "lowest_margin":
      return {
        title: fill(s.lowestMarginTitle, { name, margin: percent(v.gross_margin), overall: percent(b.gross_margin) }),
        evidence: fill(s.lowestMarginEvidence, {
          revenue: money(v.revenue, "0"),
          margin: percent(v.gross_margin),
          overall: percent(b.gross_margin),
        }),
        // Percentage points: the percent without its sign.
        why: fill(s.lowestMarginWhy, { points: threshold.replace(/[\u00a0\u202f]?%$/, "") }),
        notes,
      };
    case "loss_making":
      return {
        title: fill(s.lossTitle, { name }),
        evidence: fill(s.lossEvidence, {
          revenue: money(v.revenue),
          cost: money(v.cost),
          profit: money(v.gross_profit),
        }),
        why: fill(s.lossWhy, { one: noun.one }),
        notes,
      };
    case "excluded_rows":
      return {
        title: fill(s.excludedTitle, { excluded: count(v.excluded), total: count(v.total) }),
        evidence: fill(s.excludedEvidence, { share: percent(v.share) }),
        why: fill(s.excludedWhy, { threshold }),
        notes,
      };
    case "short_history":
      return {
        title: s.shortTitle,
        evidence: fill(s.shortEvidence, { months: count(v.months), needed: count(b.needed) }),
        why: s.shortWhy,
        notes,
      };
    default: {
      const unknown: never = insight.rule;
      throw new Error(`Unknown insight rule: ${String(unknown)}`);
    }
  }
}
