import type { Locale } from "../locale";
import { appEn, type AppMessages } from "./en";
import { appEs } from "./es";
import { appFr } from "./fr";

export type { AppMessages } from "./en";

/** App dictionaries. Imported only by the /upload tree, never by the landing. */
export const appMessages: Record<Locale, AppMessages> = { es: appEs, en: appEn, fr: appFr };

/**
 * Text for an API error: the dictionary entry for a known code, otherwise
 * the backend's own (English) message, and never a blank string.
 */
export function errorText(t: AppMessages, code: string | undefined, fallback: string): string {
  if (code && Object.hasOwn(t.errors, code)) return t.errors[code as keyof AppMessages["errors"]];
  return fallback.trim() ? fallback : t.errors.network;
}

/**
 * Puts values into a dictionary template: "{name} was not accepted".
 * Unknown slots stay visible; slots inside the values are not expanded.
 */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (slot, key: string) =>
    Object.hasOwn(values, key) ? String(values[key]) : slot,
  );
}
