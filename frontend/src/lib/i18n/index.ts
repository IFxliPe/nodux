import { en } from "./en";
import { es } from "./es";
import { fr } from "./fr";
import type { Locale } from "./locale";

export {
  DEFAULT_LOCALE,
  LOCALE_STORAGE_KEY,
  LOCALES,
  isLocale,
  resolveLocale,
  type Locale,
} from "./locale";

export type Messages = typeof en;

export const messages: Record<Locale, Messages> = { es, en, fr };

/** Each language named in itself, for the language menu. */
export const LOCALE_NAMES: Record<Locale, string> = {
  es: "Español",
  en: "English",
  fr: "Français",
};
