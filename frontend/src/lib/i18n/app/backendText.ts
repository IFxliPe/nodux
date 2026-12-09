import type { Locale } from "../locale";
import { fill, type AppMessages } from "./index";

/**
 * Sentences the backend writes in English with exact figures (row counts,
 * the bad value). English shows them as they are; es/fr translate by code,
 * which drops the figures but never shows English in the middle of the page.
 * An unknown code always falls back to the backend text.
 */
export function datasetWarningText(
  t: AppMessages,
  locale: Locale,
  warning: { code: string; column: string | null; message: string },
): string {
  if (locale === "en" || !Object.hasOwn(t.warnings, warning.code)) return warning.message;
  const text = t.warnings[warning.code as keyof AppMessages["warnings"]];
  return warning.column === null ? text : fill(t.profile.columnWarning, { column: warning.column, warning: text });
}

export function issueText(t: AppMessages, locale: Locale, issue: { code: string; message: string }): string {
  const issues = t.validation.issues;
  if (locale === "en" || !Object.hasOwn(issues, issue.code)) return issue.message;
  return issues[issue.code as keyof typeof issues];
}

/** Sales field label ("Order date"): dictionary by field name, backend label otherwise. */
export function fieldText(t: AppMessages, field: { name: string; label: string }): string {
  const fields = t.validation.fields;
  return Object.hasOwn(fields, field.name) ? fields[field.name as keyof typeof fields] : field.label;
}
