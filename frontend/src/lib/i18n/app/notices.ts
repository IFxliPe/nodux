import type { Notice } from "@/lib/api/exploreTypes";
import { formatCount } from "@/lib/format";
import type { Locale } from "../locale";
import { fill, type AppMessages } from "./index";

export const NOTICE_CODES = [
  "column_unnamed",
  "column_renamed",
  "cells_truncated",
  "uncached_formulas",
  "excel_errors",
  "title_rows_skipped",
  "total_rows_dropped",
  "empty_columns_dropped",
  "join_renamed",
] as const;

type NoticeCode = (typeof NOTICE_CODES)[number];

/**
 * A loader notice in the page language. English shows the backend sentence;
 * es/fr fill the dictionary template from `params` (numbers with the locale's
 * separators). A plain string (backend older than v0.10.0) or an unknown code
 * shows the backend text as it is.
 */
export function noticeText(t: AppMessages, locale: Locale, notice: Notice | string): string {
  if (typeof notice === "string") return notice;
  if (locale === "en" || !Object.hasOwn(t.notices, notice.code)) return notice.message;
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(notice.params)) {
    values[key] = typeof value === "number" ? formatCount(value, locale) : value;
  }
  return fill(t.notices[notice.code as NoticeCode], values);
}
