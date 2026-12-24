/**
 * Response shapes of the join endpoints (M17): /datasets/join/keys and
 * /datasets/join. Field names mirror backend/app/schemas/explore.py.
 * Every count and share is computed by the backend; shares are 4-dp
 * decimal strings (0-1), the browser only formats them.
 */
import { isProfileResponse, type ProfileResponse } from "./exploreTypes";

export interface UnmatchedKey {
  value: string;
  rows: number;
}

export interface JoinSummary {
  main_key: string;
  lookup_key: string;
  lookup_filename: string;
  main_rows: number;
  matched_rows: number;
  match_share: string;
  unmatched_rows: number;
  unmatched_examples: UnmatchedKey[];
  unused_lookup_rows: number;
  added_columns: string[];
  /** Lookup column -> its name in the joined table, when it clashed. */
  renamed: Record<string, string>;
}

export interface JoinSuggestion {
  main_key: string;
  lookup_key: string;
  matched_rows: number;
  /** Main rows with a key value. */
  main_rows: number;
  match_share: string;
  lookup_unique: boolean;
}

export interface JoinKeysResponse {
  suggestions: JoinSuggestion[];
}

export interface JoinResponse extends ProfileResponse {
  join: JoinSummary;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSuggestion(value: unknown): value is JoinSuggestion {
  return (
    isObject(value) &&
    typeof value.main_key === "string" &&
    typeof value.lookup_key === "string" &&
    typeof value.matched_rows === "number" &&
    typeof value.main_rows === "number" &&
    typeof value.match_share === "string" &&
    typeof value.lookup_unique === "boolean"
  );
}

export function isJoinKeysResponse(value: unknown): value is JoinKeysResponse {
  return isObject(value) && Array.isArray(value.suggestions) && value.suggestions.every(isSuggestion);
}

function isJoinSummary(value: unknown): value is JoinSummary {
  return (
    isObject(value) &&
    typeof value.main_key === "string" &&
    typeof value.lookup_key === "string" &&
    typeof value.lookup_filename === "string" &&
    typeof value.main_rows === "number" &&
    typeof value.matched_rows === "number" &&
    typeof value.match_share === "string" &&
    typeof value.unmatched_rows === "number" &&
    Array.isArray(value.unmatched_examples) &&
    typeof value.unused_lookup_rows === "number" &&
    Array.isArray(value.added_columns) &&
    isObject(value.renamed)
  );
}

export function isJoinResponse(value: unknown): value is JoinResponse {
  return isObject(value) && isProfileResponse(value) && isJoinSummary(value.join);
}

/** One table of a join: a File the client already knows (token or sample id), plus its sheet. */
export interface JoinSide {
  file: File;
  sheet?: string | null;
}

/** How to build a joined table again when the server has forgotten it. */
export interface JoinRecipe {
  main: JoinSide;
  lookup: JoinSide;
  mainKey: string;
  lookupKey: string;
}
