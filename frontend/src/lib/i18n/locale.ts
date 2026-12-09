/**
 * Locale rules shared by the React side (`useLocale`) and the inline boot
 * script that sets `<html lang>` before paint. Keep this file free of React
 * imports so the boot script can be built from it.
 */

export type Locale = "es" | "en" | "fr";

export const LOCALES: readonly Locale[] = ["es", "en", "fr"];

export const DEFAULT_LOCALE: Locale = "en";

export const LOCALE_STORAGE_KEY = "nexus-locale";

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (LOCALES as readonly string[]).includes(value);
}

/**
 * A valid stored choice wins; otherwise the first browser language whose
 * primary subtag (before "-") is supported; otherwise English.
 */
export function resolveLocale(stored: string | null, languages: readonly string[]): Locale {
  if (isLocale(stored)) return stored;
  for (const tag of languages) {
    const primary = tag.split("-")[0].toLowerCase();
    if (isLocale(primary)) return primary;
  }
  return DEFAULT_LOCALE;
}
