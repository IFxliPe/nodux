"use client";

import type { Locale } from "../locale";
import { useLocale } from "../useLocale";
import { appMessages, type AppMessages } from "./index";

/** Current locale and its app dictionary (same locale source as the landing). */
export function useAppText(): { locale: Locale; t: AppMessages } {
  const { locale } = useLocale();
  return { locale, t: appMessages[locale] };
}
