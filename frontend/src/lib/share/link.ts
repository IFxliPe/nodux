/**
 * A Dashboard view in a link: `/upload?sample=<id>#view=<token>`. The token
 * is `1.` (format version) + base64url of deflate-raw JSON. Browsers do not
 * send the fragment to a server. It holds layout, filters, questions,
 * notes and the formulas of calculated columns, never rows. A link is untrusted input: whatever is wrong with it,
 * `decodeView` answers null, and the state inside still goes through
 * `readState` once there is a pack to check it against.
 */
import type { DashboardPack } from "@/lib/api/dashboardTypes";
import type { ColumnKind, KindOverrides } from "@/lib/api/exploreTypes";
import { isCalculatedList, type Calculated } from "@/lib/calculated/types";
import type { DashboardState } from "@/lib/dashboard/state";
import { storedNames, toStored } from "@/lib/dashboard/storage";
import { sampleHref, type SampleId } from "@/lib/explore/samples";

/** Longest token written or read; chat apps cut longer links. */
export const LINK_MAX_CHARS = 8000;
/** The reader stops unpacking here: a short token can hold megabytes. */
export const INFLATE_MAX_BYTES = 200_000;
const FILENAME_MAX_CHARS = 200;
const VERSION = "1.";
const HASH_PREFIX = "#view=";

const KINDS: Record<ColumnKind, true> = {
  number: true,
  integer: true,
  date: true,
  datetime: true,
  boolean: true,
  category: true,
  text: true,
  id: true,
  empty: true,
  constant: true,
};

export interface SharedView {
  /** 32 hex characters, as in `pack.facts.fingerprint`. */
  fingerprint: string;
  filename: string;
  sheet: string | null;
  overrides: KindOverrides;
  /** The key columns of the view, readable before a pack exists. */
  keys: string[] | null;
  /** Its measures, likewise (M21). */
  measures: string[] | null;
  /** Calculated columns of the view (M20): their shape is checked, the rest is the backend's. */
  calculated: Calculated[];
  /** Not validated yet: `readState` does it against the pack. */
  state: unknown;
}

export type EncodeResult = { token: string } | { error: "too_long" | "unsupported" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOverrides(value: unknown): value is KindOverrides {
  return isRecord(value) && Object.values(value).every((kind) => typeof kind === "string" && Object.hasOwn(KINDS, kind));
}

function toBase64Url(bytes: Uint8Array): string {
  const binary = Array.from(bytes, (byte) => String.fromCharCode(byte)).join("");
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

/** Every byte of the stream, or null (and the stream is dropped) past the limit. */
async function readAll(stream: ReadableStream<Uint8Array>, limit: number): Promise<Uint8Array<ArrayBuffer> | null> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk, at);
    at += chunk.length;
  }
  return all;
}

/** The link token of what is on screen now. */
export async function encodeView({
  pack,
  overrides,
  state,
  notes,
  calculated,
}: {
  pack: DashboardPack;
  overrides: KindOverrides;
  state: DashboardState;
  notes: boolean;
  calculated: Calculated[];
}): Promise<EncodeResult> {
  const stored = toStored(state);
  const json = JSON.stringify({
    f: pack.facts.fingerprint,
    n: pack.facts.filename.slice(0, FILENAME_MAX_CHARS),
    s: pack.facts.sheet,
    o: overrides,
    d: notes ? stored : { ...stored, notes: [] },
    // left out when empty: links without calculated columns stay as in M19
    ...(calculated.length > 0 ? { c: calculated } : {}),
  });
  const bytes = new TextEncoder().encode(json);
  // its reader would refuse it, however well it compresses
  if (bytes.length > INFLATE_MAX_BYTES) return { error: "too_long" };
  try {
    const packed = await readAll(new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw")), LINK_MAX_CHARS);
    const token = packed && VERSION + toBase64Url(packed);
    return token && token.length <= LINK_MAX_CHARS ? { token } : { error: "too_long" };
  } catch {
    return { error: "unsupported" };
  }
}

/** The view in a token, or null when it cannot be read (cut off, another
 * version, not ours, too big, or a browser without DecompressionStream). */
export async function decodeView(token: string): Promise<SharedView | null> {
  if (token.length > LINK_MAX_CHARS || !token.startsWith(VERSION)) return null;
  const body = token.slice(VERSION.length);
  if (!/^[A-Za-z0-9_-]+$/.test(body)) return null;
  try {
    const stream = new Blob([fromBase64Url(body)]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    const bytes = await readAll(stream, INFLATE_MAX_BYTES);
    if (!bytes) return null;
    const raw: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!isRecord(raw)) return null;
    const { f, n, s, o, d, c = [] } = raw;
    if (typeof f !== "string" || !/^[0-9a-f]{32}$/.test(f) || typeof n !== "string") return null;
    if ((s !== null && typeof s !== "string") || !isOverrides(o) || !isRecord(d)) return null;
    if (!isCalculatedList(c)) return null;
    return {
      fingerprint: f,
      filename: n.slice(0, FILENAME_MAX_CHARS),
      sheet: s,
      overrides: o,
      keys: storedNames(d.keys),
      measures: storedNames(d.measures),
      calculated: c,
      state: d,
    };
  } catch {
    return null;
  }
}

/** The token in `location.hash` ("" when the link was cut right there), or
 * null when the fragment is not a shared view. */
export function tokenFromHash(hash: string): string | null {
  return hash.startsWith(HASH_PREFIX) ? hash.slice(HASH_PREFIX.length) : null;
}

export function shareUrl(origin: string, sample: SampleId | null, token: string): string {
  return `${origin}${sample ? sampleHref(sample) : "/upload"}${HASH_PREFIX}${token}`;
}
