/** How /upload asks for calculated columns. No React here, so it is unit-tested. */
import { ApiError } from "@/lib/api/client";
import type { ColumnProfile, ProfileResponse } from "@/lib/api/exploreTypes";
import { finestGrain } from "@/lib/explore/dates";

import { CALCULATED_MAX, type Calculated, type DatePart } from "./types";

export type FetchProfile = (calculated: Calculated[]) => Promise<ProfileResponse>;

/** The number and date columns a definition can use, without those in `except`. */
export function columnSources(
  profile: ProfileResponse,
  except: string[] = [],
): { numbers: ColumnProfile[]; dates: ColumnProfile[] } {
  const usable = profile.columns.filter((c) => !except.includes(c.name));
  return {
    numbers: usable.filter((c) => c.kind === "number" || c.kind === "integer"),
    dates: usable.filter((c) => c.kind === "date" || c.kind === "datetime"),
  };
}

/** The parts a date column has: a year column has years only. */
export function partsFor(column: ColumnProfile): DatePart[] {
  const finest = finestGrain(column);
  if (finest === "year") return ["year"];
  const parts: DatePart[] = ["year", "quarter", "month"];
  if (finest === "day") parts.push("weekday");
  if (column.kind === "datetime") parts.push("hour");
  return parts;
}

/** The backend knows calculated columns (v0.15.0) and the file has something to make one from. */
export function canCalculate(profile: ProfileResponse): boolean {
  const { numbers, dates } = columnSources(profile);
  return typeof profile.fingerprint === "string" && numbers.length + dates.length > 0;
}

/**
 * The profile of a table, then again with the columns that go with its
 * fingerprint. When the backend refuses them (the types of the file have
 * changed), the plain profile stays and `refused` says so.
 */
export async function profileWithSaved(
  fetchProfile: FetchProfile,
  load: (fingerprint: string) => Calculated[],
): Promise<{ profile: ProfileResponse; calculated: Calculated[]; refused: boolean }> {
  const profile = await fetchProfile([]);
  const saved = typeof profile.fingerprint === "string" ? load(profile.fingerprint) : [];
  if (saved.length === 0) return { profile, calculated: [], refused: false };
  try {
    return { profile: await fetchProfile(saved), calculated: saved, refused: false };
  } catch (error) {
    if (error instanceof ApiError && error.code === "invalid_calculated") {
      return { profile, calculated: [], refused: true };
    }
    throw error;
  }
}

/** After a join: the columns of the main table, then those the joined table had before. */
export function mergeLists(present: Calculated[], saved: Calculated[]): Calculated[] {
  const names = new Set(present.map((c) => c.name.toLowerCase()));
  return [...present, ...saved.filter((c) => !names.has(c.name.toLowerCase()))].slice(0, CALCULATED_MAX);
}
