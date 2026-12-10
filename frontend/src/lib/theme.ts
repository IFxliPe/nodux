import { DEFAULT_LOCALE, LOCALE_STORAGE_KEY, LOCALES } from "./i18n/locale";

export type Theme = "light" | "dark";

export const THEME_STORAGE_KEY = "nodux-theme";

/**
 * Keys from the NEXUS BI era, as [old, new]. The boot script copies an old
 * value to the new key (unless the new key is already set) and removes the
 * old key, so returning visitors keep their theme and language.
 */
export const LEGACY_STORAGE_KEYS: ReadonlyArray<readonly [string, string]> = [
  ["nexus-theme", THEME_STORAGE_KEY],
  ["nexus-locale", LOCALE_STORAGE_KEY],
];

/** A valid stored choice wins; otherwise the system preference. */
export function resolveTheme(stored: string | null, prefersDark: boolean): Theme {
  if (stored === "light" || stored === "dark") return stored;
  return prefersDark ? "dark" : "light";
}

/**
 * Inline script for the first child of <head>. It runs before the first
 * paint and sets `data-theme` and `lang` on <html>, so a visitor never sees
 * the wrong theme or language flash. Plain ES5; every storage read is
 * guarded because localStorage can throw (privacy mode, blocked cookies).
 * The rules mirror `resolveTheme` and `resolveLocale` (unit tested).
 */
export const BOOT_SCRIPT = `(function(){var d=document.documentElement;function g(k){try{return localStorage.getItem(k)}catch(e){return null}}var M=${JSON.stringify(
  LEGACY_STORAGE_KEYS,
)};for(var j=0;j<M.length;j++){try{var o=localStorage.getItem(M[j][0]);if(o!==null){if(localStorage.getItem(M[j][1])===null)localStorage.setItem(M[j][1],o);localStorage.removeItem(M[j][0])}}catch(e){}}var t=g(${JSON.stringify(
  THEME_STORAGE_KEY,
)});if(t!=="light"&&t!=="dark"){var m=false;try{m=matchMedia("(prefers-color-scheme: dark)").matches}catch(e){}t=m?"dark":"light"}d.dataset.theme=t;var L=${JSON.stringify(
  LOCALES,
)},l=g(${JSON.stringify(LOCALE_STORAGE_KEY)});if(L.indexOf(l)<0){l=${JSON.stringify(
  DEFAULT_LOCALE,
)};var n=[];try{n=navigator.languages||[navigator.language]}catch(e){}for(var i=0;i<n.length;i++){var p=String(n[i]).split("-")[0].toLowerCase();if(L.indexOf(p)>=0){l=p;break}}}d.lang=l})();`;
