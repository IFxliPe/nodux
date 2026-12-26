import type { Calculated } from "@/lib/calculated/types";
import type { TableSampleId } from "@/lib/explore/samples";
import type { JoinRecipe } from "./joinTypes";

/**
 * Server table tokens, one per File object (M15a).
 *
 * After the first upload of a file, the generic endpoints answer with a
 * `table_token`: the server keeps the parsed table in memory for a while,
 * and later calls send the token instead of the file. A WeakMap keyed by
 * the File keeps callers unchanged (they still pass the File) and lets a
 * dropped File take its token with it.
 */
const tokens = new WeakMap<File, string>();

export function tokenFor(file: File): string | undefined {
  return tokens.get(file);
}

/** Store the token from an answer; null or undefined deletes it. */
export function rememberToken(file: File, token: string | null | undefined): void {
  if (typeof token === "string" && token) tokens.set(file, token);
  else tokens.delete(file);
}

export function dropToken(file: File): void {
  tokens.delete(file);
}

/**
 * Files that are one of the public samples (M15c). The server keeps those
 * parsed for good, so the client sends `sample=<id>` instead of the bytes,
 * also when a token has expired. Only files made by "Try ..." are marked:
 * an uploaded file named like a sample is always sent as a file.
 */
const samples = new WeakMap<File, TableSampleId>();

export function rememberSample(file: File, id: TableSampleId): void {
  samples.set(file, id);
}

export function sampleFor(file: File): TableSampleId | undefined {
  return samples.get(file);
}

/**
 * Joined tables (M17). A joined table is a server-side table only: the
 * client holds it as an empty File named like the join, whose token comes
 * from /datasets/join. The recipe lets the client join again when that
 * token expires, then move the new token onto the same File.
 */
const joins = new WeakMap<File, JoinRecipe>();

export function rememberJoin(file: File, recipe: JoinRecipe): void {
  joins.set(file, recipe);
}

export function joinFor(file: File): JoinRecipe | undefined {
  return joins.get(file);
}

/**
 * Calculated columns (M20) of the table on screen. Kept per File like the
 * token, so every generic call sends them and callers do not have to.
 */
const calculated = new WeakMap<File, Calculated[]>();
const NONE: Calculated[] = [];

export function rememberCalculated(file: File, list: Calculated[]): void {
  calculated.set(file, list);
}

/** The same array until it is remembered again. */
export function calculatedFor(file: File): Calculated[] {
  return calculated.get(file) ?? NONE;
}
