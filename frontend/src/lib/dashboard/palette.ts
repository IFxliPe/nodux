/**
 * Ctrl+K palette search: accent- and case-folded subsequence matching with
 * bonuses for word starts and runs. Pure, so it is unit-tested; the
 * dashboard builds the items and the component shows them.
 */

export type PaletteGroup = "actions" | "blocks" | "values" | "add" | "ask";

export interface PaletteItem {
  id: string;
  group: PaletteGroup;
  label: string;
  run(): void;
}

export const GROUP_ORDER: PaletteGroup[] = ["actions", "blocks", "values", "add", "ask"];
export const PALETTE_LIMIT = 40;

export function fold(text: string): string {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

const WORD_EDGE = /[\s:_\-/.,·(“"«]/;

/** Subsequence score with the first letter at `start`, or null. */
function scoreFrom(q: string, t: string, start: number, letters: number): number | null {
  let total = 0;
  let at = start - 1;
  let run = 0;
  for (const ch of q) {
    if (ch === " ") continue;
    const next = t.indexOf(ch, at + 1);
    if (next === -1) return null;
    // letters scattered over a long label are noise, not a match
    if (next - start + 1 > letters * 3) return null;
    run = next === at + 1 ? run + 1 : 0;
    total += 1 + run * 2 + (next === 0 || WORD_EDGE.test(t[next - 1]) ? 3 : 0) - Math.min(3, (next - at - 1) / 4);
    at = next;
  }
  return total;
}

/** Higher is better; null when the query is not a subsequence of the text. */
export function score(query: string, text: string): number | null {
  const q = fold(query).replace(/\s+/g, " ").trim();
  if (q === "") return 0;
  const t = fold(text);
  const exact = t.indexOf(q);
  if (exact !== -1) return 1000 - exact + (exact === 0 || WORD_EDGE.test(t[exact - 1]) ? 200 : 0);
  const letters = q.replace(/ /g, "").length;
  let best: number | null = null;
  for (let start = t.indexOf(q[0]); start !== -1; start = t.indexOf(q[0], start + 1)) {
    const s = scoreFrom(q, t, start, letters);
    if (s !== null && (best === null || s > best)) best = s;
  }
  return best;
}

/** Items for the query, best first; ties keep group order then input
 * order. An empty query lists actions and blocks only. */
export function rank(items: PaletteItem[], query: string, limit = PALETTE_LIMIT): PaletteItem[] {
  const rankOf = (g: PaletteGroup) => GROUP_ORDER.indexOf(g);
  if (query.trim() === "") {
    return items
      .filter((i) => i.group === "actions" || i.group === "blocks")
      .sort((a, b) => rankOf(a.group) - rankOf(b.group))
      .slice(0, limit);
  }
  const scored: { item: PaletteItem; s: number; i: number }[] = [];
  items.forEach((item, i) => {
    if (item.group === "ask") return;
    const s = score(query, item.label);
    if (s !== null) scored.push({ item, s, i });
  });
  scored.sort((a, b) => b.s - a.s || rankOf(a.item.group) - rankOf(b.item.group) || a.i - b.i);
  const found = scored.slice(0, limit).map((x) => x.item);
  // "Ask: …" always closes the list, so Enter on a question asks it
  return [...found, ...items.filter((i) => i.group === "ask")];
}
