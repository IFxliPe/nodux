/**
 * Sentences for dashboard blocks: the finding parameters from lib/pack,
 * formatted for the locale and poured into the en/es/fr templates. Pure,
 * so the same slice always gives the same words. Numbers are the exact
 * strings lib/pack built; nothing here computes a business figure.
 */
import type { CubeDimension, DashboardPack, DatasetFacts } from "@/lib/api/dashboardTypes";
import type { BlockState } from "@/lib/dashboard/state";
import { formatCount, formatDate, formatMoney, formatMonth, formatNumber, formatPercent } from "@/lib/format";
import { fill, type AppMessages } from "@/lib/i18n/app";
import type { Locale } from "@/lib/i18n/locale";
import { codeKind, total, type PackCube, type Slice } from "@/lib/pack/cube";
import {
  associationFinding,
  blockParts,
  distributionFinding,
  rankFinding,
  shareFinding,
  trendFinding,
  type CandidateParts,
} from "@/lib/pack/findings";

export type Grain = DatasetFacts["grain"];

export interface BlockWord {
  column: string;
  code: number;
  text: string;
}

export interface BlockText {
  title: string;
  why: string;
  source: string;
  words: BlockWord[];
  /** true when the slice leaves nothing to say (title = findings.empty). */
  empty: boolean;
  /** true when the chart shows all rows whatever the filters. */
  allRows: boolean;
}

/** A value label; Other and missing are named, never looked up. */
export function labelText(t: AppMessages, locale: Locale, dim: CubeDimension, code: number, grain: Grain): string {
  const kind = codeKind(dim, code);
  if (kind === "missing") return t.dashboard.missing;
  if (kind === "other") return fill(t.dashboard.other, { count: formatCount(dim.other_distinct, locale) });
  const value = dim.values[code] ?? "";
  if (dim.kind === "time") {
    if (grain === "month") return formatMonth(value, locale);
    if (grain === "day") return formatDate(value, locale);
  }
  return value;
}

/** Exact decimal text with the locale separators. */
export function numberText(value: string | null, locale: Locale): string {
  return value === null ? "—" : formatMoney(value, locale);
}

/** "+0.42" / "-0.42" / "0.00": the sign is part of a gap. */
export function signedText(value: string | null, locale: Locale): string {
  if (value === null) return "—";
  const zero = /^-?0(\.0+)?$/.test(value);
  return `${!zero && !value.startsWith("-") ? "+" : ""}${formatMoney(zero ? value.replace("-", "") : value, locale)}`;
}

function absText(value: string | null, locale: Locale): string {
  return numberText(value === null ? null : value.replace(/^-/, ""), locale);
}

function dimOf(cube: PackCube, column: string | null): CubeDimension | null {
  if (column === null) return null;
  const index = cube.dimIndex.get(column);
  return index === undefined ? null : cube.dims[index];
}

/** "country: Germany, Spain · submitted_at: Jun 2026 – Jul 2026" or null. */
export function filtersText(t: AppMessages, locale: Locale, pack: DashboardPack, cube: PackCube, slice: Slice): string | null {
  const grain = pack.facts.grain;
  const parts: string[] = [];
  const time = cube.dims[0]?.kind === "time" ? cube.dims[0] : null;
  if (slice.time !== null && time) {
    const from = labelText(t, locale, time, slice.time[0], grain);
    const to = labelText(t, locale, time, slice.time[1], grain);
    parts.push(
      fill(t.dashboard.filterLine, {
        column: time.column,
        values: slice.time[0] === slice.time[1] ? from : fill(t.dashboard.timeRange, { from, to }),
      }),
    );
  }
  for (const [column, codes] of Object.entries(slice.where)) {
    const dim = dimOf(cube, column);
    if (!dim) continue;
    const values = codes.map((c) => labelText(t, locale, dim, c, grain)).join(", ");
    parts.push(fill(t.dashboard.filterLine, { column, values }));
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

/** Filtered ρ for the association block (Task 6 fetches it); null = all rows. */
export type FilteredAssociation = { value: number | null; n: number } | null;

export function blockText(
  t: AppMessages,
  locale: Locale,
  pack: DashboardPack,
  cube: PackCube,
  block: BlockState,
  slice: Slice,
  association: FilteredAssociation = null,
  view: CandidateParts | null = null,
): BlockText {
  const f = t.findings;
  const grain = pack.facts.grain;
  const parts = view ?? blockParts(pack, block.id);
  const rows = total(cube, slice).rows;
  const filters = filtersText(t, locale, pack, cube, slice);
  const rowsText = formatCount(rows, locale);
  let allRows = false;
  const words: BlockWord[] = [];
  const label = (column: string, code: number): string => {
    const dim = dimOf(cube, column);
    const text = dim ? labelText(t, locale, dim, code, grain) : String(code);
    if (dim && codeKind(dim, code) !== "missing" && !words.some((w) => w.column === column && w.code === code)) {
      words.push({ column, code, text });
    }
    return text;
  };

  let title: string | null = null;
  let why = "";
  if (rows > 0 || parts.type === "association") {
    switch (parts.type) {
      case "rank_bars": {
        if (!parts.measure || !parts.dimension) break;
        const r = rankFinding(cube, slice, parts.measure, parts.dimension, block.agg);
        if (!r.top || !r.bottom) break;
        const top = label(parts.dimension, r.top.code);
        title = fill(f.rank.title[block.agg], { top, measure: parts.measure });
        why = fill(f.rank.why, {
          top,
          gap: absText(r.top.gap, locale),
          average: numberText(r.average, locale),
          bottom: label(parts.dimension, r.bottom.code),
          bottomValue: numberText(r.bottom.value, locale),
        });
        break;
      }
      case "trend": {
        const time = cube.dims[0]?.kind === "time" ? cube.dims[0] : null;
        if (!time) break;
        const r = trendFinding(cube, slice, parts.measure, block.agg);
        if (r.first === null || r.last === null || r.best === null || r.worst === null) break;
        const measure = parts.measure ?? f.rowsMeasure;
        const direction = r.direction ?? "flat";
        if (direction === "flat") {
          title = fill(f.trend.title.flat, { measure, value: numberText(r.points[r.last].value, locale) });
        } else {
          title = fill(f.trend.title[direction], {
            measure,
            change: absText(r.change, locale),
            first: label(time.column, r.first),
            last: label(time.column, r.last),
          });
        }
        why = fill(f.trend.why, { best: label(time.column, r.best), worst: label(time.column, r.worst) });
        break;
      }
      case "share": {
        if (!parts.dimension) break;
        const r = shareFinding(cube, slice, parts.dimension);
        if (!r.top) break;
        const real = r.groups.filter((g) => g.code !== -1);
        const bottom = real[real.length - 1];
        title = fill(f.share.title, { top: label(parts.dimension, r.top.code), share: formatPercent(r.top.share, locale) });
        why = fill(f.share.why, {
          count: formatCount(real.length, locale),
          bottom: label(parts.dimension, bottom.code),
          bottomShare: formatPercent(bottom.share, locale),
        });
        break;
      }
      case "distribution": {
        if (!parts.measure) break;
        const r = distributionFinding(pack, cube, slice, parts.measure);
        if (r.source === "cube") {
          if (!r.mode) break;
          title = fill(f.distribution.title.scale, { measure: parts.measure, mode: label(parts.measure, r.mode.code) });
        } else {
          if (r.median === null || (r.sliceMean === null && cube.measureIndex.has(parts.measure))) break;
          allRows = true;
          title = fill(f.distribution.title.histogram, {
            measure: parts.measure,
            median: formatNumber(r.median, 2, locale),
          });
        }
        why = fill(f.distribution.why, {
          sliceMean: numberText(r.sliceMean, locale),
          allMean: numberText(r.allMean, locale),
        });
        break;
      }
      case "association": {
        const data = pack.associations.find((a) => a.a === parts.measure && a.b === parts.second);
        if (!data) break;
        const filtered = filters !== null ? association : null;
        const r = associationFinding(data, filtered);
        allRows = !r.filtered;
        title = fill(f.association.title, { a: data.a, b: data.b });
        why = fill(f.association.why, {
          strength: f.association.strength[r.strength],
          direction: f.association.direction[r.direction],
          value: formatNumber(r.value, 2, locale),
          n: formatCount(r.n, locale),
        });
        break;
      }
      case "overview":
        title = fill(f.overview.title, {
          rows: rowsText,
          columns: formatCount(pack.facts.columns, locale),
        });
        why = f.overview.why;
        break;
    }
  }

  const empty = title === null;
  let source: string;
  if (allRows && filters !== null) source = t.dashboard.allRowsNote;
  else if (filters === null) source = fill(t.dashboard.sourceAll, { rows: rowsText });
  else source = fill(t.dashboard.source, { rows: rowsText, filters });
  return { title: title ?? f.empty, why: empty ? "" : why, source, words: empty ? [] : words, empty, allRows };
}
