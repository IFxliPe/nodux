/**
 * The calculated columns of a file in localStorage: definitions, never
 * values. Guarded like the dashboard storage: private mode, quota errors and
 * foreign entries read as "none".
 */
import { isCalculatedList, type Calculated } from "./types";

export const COLUMNS_PREFIX = "nodux-columns:";

export function loadCalculated(fingerprint: string): Calculated[] {
  try {
    const text = localStorage.getItem(COLUMNS_PREFIX + fingerprint);
    const raw: unknown = text === null ? [] : JSON.parse(text);
    return isCalculatedList(raw) ? raw : [];
  } catch {
    return [];
  }
}

export function saveCalculated(fingerprint: string, list: Calculated[]): void {
  try {
    if (list.length === 0) localStorage.removeItem(COLUMNS_PREFIX + fingerprint);
    else localStorage.setItem(COLUMNS_PREFIX + fingerprint, JSON.stringify(list));
  } catch {
    // private mode or quota: the columns work until the page is closed
  }
}
