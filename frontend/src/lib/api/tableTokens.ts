import type { SampleId } from "@/lib/explore/samples";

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
const samples = new WeakMap<File, SampleId>();

export function rememberSample(file: File, id: SampleId): void {
  samples.set(file, id);
}

export function sampleFor(file: File): SampleId | undefined {
  return samples.get(file);
}
