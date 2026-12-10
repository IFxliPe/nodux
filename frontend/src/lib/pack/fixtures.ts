/**
 * Test-only loader for the parity fixtures written by
 * backend/scripts/make_pack_fixtures.py. Read with fs, not imported, so
 * tsc does not infer a type for the 380 KB JSON.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { DashboardPack } from "@/lib/api/dashboardTypes";

export interface FixtureGroup {
  rows: number;
  mean: string | null;
  share: string;
}

export interface FixtureCheck {
  covers: string[];
  where: Record<string, number[]>;
  time_range: [number, number] | null;
  rows: number;
  sums: Record<string, string>;
  means: Record<string, string | null>;
  group_by: { dimension: string; measure: string; rows: Record<string, FixtureGroup> };
  gap?: string;
  drivers?: Record<string, Record<string, string>>;
}

/** Python's what-if answers for one group (simulate.test.ts). */
export interface FixtureSimulation {
  measure: string;
  dimension: string;
  code: number;
  where: Record<string, number[]>;
  now: string;
  average: Record<string, string>;
  size: Record<string, string>;
}

export interface FixtureCase {
  sample: string;
  pack: DashboardPack;
  checks: FixtureCheck[];
  simulations: FixtureSimulation[];
}

export function loadFixtures(): FixtureCase[] {
  const path = fileURLToPath(new URL("./__fixtures__/packs.json", import.meta.url));
  return (JSON.parse(readFileSync(path, "utf-8")) as { cases: FixtureCase[] }).cases;
}

export function fixtureCase(sample: "retail" | "survey" | "edge"): FixtureCase {
  const cases = loadFixtures();
  return cases[{ retail: 0, survey: 1, edge: 2 }[sample]];
}
