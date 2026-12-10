"use client";

import { useEffect, useMemo, useState } from "react";

import { exploreDataset } from "@/lib/api/client";
import type { AssociationData, DatasetFacts } from "@/lib/api/dashboardTypes";
import type { ExploreResponse, KindOverrides } from "@/lib/api/exploreTypes";
import { toClauses } from "@/lib/pack/clauses";
import { sliceKey, type PackCube, type Slice } from "@/lib/pack/cube";

import type { FilteredAssociation } from "./blockText";

/** all = no filters (pack rho); unsupported = Other/missing in the filter. */
export type AssociationStatus = "all" | "loading" | "ready" | "unsupported" | "failed";

export interface DashboardSource {
  file: File;
  sheet: string | null;
  overrides: KindOverrides;
}

/** Filtered rho of one pair from an /explore answer; n is the pair's n when
 * listed in top_pairs, else the filtered row count. */
export function pairRho(explore: ExploreResponse, pair: AssociationData): FilteredAssociation {
  const r = explore.relationships;
  const i = r.measures.indexOf(pair.a);
  const j = r.measures.indexOf(pair.b);
  const value = i === -1 || j === -1 ? null : (r.spearman[i]?.[j] ?? null);
  const listed = r.top_pairs.find(
    (p) => p.method === "spearman" && ((p.a === pair.a && p.b === pair.b) || (p.a === pair.b && p.b === pair.a)),
  );
  return { value, n: listed?.n ?? explore.overview.rows };
}

/** The association block is the only one that follows filters through the
 * network: one /explore call per slice, shared by every association block. */
export function useAssociation(
  source: DashboardSource,
  cube: PackCube,
  slice: Slice,
  grain: DatasetFacts["grain"],
  active: boolean,
): { status: AssociationStatus; explore: ExploreResponse | null } {
  const key = sliceKey(slice);
  const clauses = useMemo(() => toClauses(cube, slice, grain), [cube, grain, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const filtered = Object.keys(slice.where).length > 0 || slice.time !== null;
  const wanted = active && filtered && clauses !== null;
  const [result, setResult] = useState<{ key: string; source: DashboardSource; explore: ExploreResponse | null } | null>(null);
  const { file, sheet, overrides } = source;

  useEffect(() => {
    if (!wanted || clauses === null) return;
    const controller = new AbortController();
    exploreDataset(file, { sheet, overrides, filters: clauses }, controller.signal)
      .then((explore) => setResult({ key, source: { file, sheet, overrides }, explore }))
      .catch(() => {
        if (!controller.signal.aborted) setResult({ key, source: { file, sheet, overrides }, explore: null });
      });
    return () => controller.abort();
  }, [wanted, clauses, file, sheet, overrides, key]);

  if (!active || !filtered) return { status: "all", explore: null };
  if (clauses === null) return { status: "unsupported", explore: null };
  const current =
    result && result.key === key && result.source.file === file && result.source.sheet === sheet && result.source.overrides === overrides
      ? result
      : null;
  if (!current) return { status: "loading", explore: null };
  return current.explore ? { status: "ready", explore: current.explore } : { status: "failed", explore: null };
}
