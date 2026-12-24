import type { ErrorDetails } from "@/lib/api/client";
import type { JoinSuggestion, JoinSummary } from "@/lib/api/joinTypes";
import { formatCount, formatPct } from "@/lib/format";
import { fill, type AppMessages } from "@/lib/i18n/app";
import type { Locale } from "@/lib/i18n/locale";

/**
 * Text for the join section (M17). Every count and share comes from the
 * backend; these helpers only format them in the page language.
 */

/**
 * A 4-dp share string ("0.9317") as a percent number (93.17), by moving the
 * decimal point in the text: no float multiplication before formatting.
 */
export function sharePercent(share: string): number | null {
  const match = /^(\d+)(?:\.(\d*))?$/.exec(share);
  if (!match) return null;
  const fraction = (match[2] ?? "").padEnd(2, "0");
  return Number(`${match[1]}${fraction.slice(0, 2)}.${fraction.slice(2) || "0"}`);
}

function shareText(share: string, locale: Locale): string {
  return formatPct(sharePercent(share), locale);
}

/** "country ↔ country — 559 of 600 rows match (93.2%)" */
export function suggestionLabel(t: AppMessages, s: JoinSuggestion, locale: Locale): string {
  return fill(t.join.suggestion, {
    main: s.main_key,
    lookup: s.lookup_key,
    matched: formatCount(s.matched_rows, locale),
    rows: formatCount(s.main_rows, locale),
    share: shareText(s.match_share, locale),
  });
}

/** "Repeated: Spain, France" from a lookup_key_not_unique error, or null. */
export function duplicatesLine(t: AppMessages, details: ErrorDetails | null): string | null {
  const examples = (details ?? []).filter((d) => d.field === "example").map((d) => d.message);
  if (examples.length === 0) return null;
  const count = Number((details ?? []).find((d) => d.field === "duplicates")?.message ?? examples.length);
  return fill(t.join.duplicates, { examples: [...examples, ...(count > examples.length ? ["…"] : [])].join(", ") });
}

export interface BannerParts {
  title: string;
  /** null when every row matched. */
  unmatched: string | null;
  added: string;
  note: string;
}

/** The lines of the banner shown while a join is active. */
export function bannerParts(summary: JoinSummary, t: AppMessages, locale: Locale): BannerParts {
  const title = fill(t.join.bannerTitle, {
    lookup: summary.lookup_filename,
    key: summary.main_key,
    matched: formatCount(summary.matched_rows, locale),
    rows: formatCount(summary.main_rows, locale),
    share: shareText(summary.match_share, locale),
  });

  let unmatched: string | null = null;
  if (summary.unmatched_rows > 0) {
    const examples = summary.unmatched_examples;
    if (examples.length === 0) {
      unmatched = fill(t.join.unmatchedRows, { count: formatCount(summary.unmatched_rows, locale) });
    } else {
      const shown = examples.map((e) => `${e.value} (${formatCount(e.rows, locale)})`).join(", ");
      const listed = examples.reduce((sum, e) => sum + e.rows, 0);
      const list = listed < summary.unmatched_rows ? `${shown}, …` : `${shown}.`;
      unmatched = fill(t.join.unmatched, { list });
    }
  }

  const added = fill(t.join.added, {
    count: formatCount(summary.added_columns.length, locale),
    columns: summary.added_columns.join(", "),
  });
  return { title, unmatched, added, note: t.join.overridesReset };
}
