import {
  isApiErrorResponse,
  isDatasetAnalysisResponse,
  isDatasetValidationResponse,
  isHealthResponse,
  type AnalysisFilters,
  type ColumnMapping,
  type DatasetAnalysisResponse,
  type DatasetValidationResponse,
  type HealthResponse,
} from "./types";
import {
  isExploreResponse,
  isProfileResponse,
  type ExploreResponse,
  type FilterClause,
  type KindOverrides,
  type ProfileResponse,
} from "./exploreTypes";
import { isQueryResponse, type AskQuery, type QueryResponse } from "./askTypes";
import { isDashboardPack, type DashboardPack } from "./dashboardTypes";
import type { Locale } from "@/lib/i18n/locale";
import { calculatedFor, dropToken, joinFor, rememberJoin, rememberToken, sampleFor, tokenFor } from "./tableTokens";
import {
  isJoinKeysResponse,
  isJoinResponse,
  type JoinKeysResponse,
  type JoinRecipe,
  type JoinResponse,
  type JoinSide,
} from "./joinTypes";
import type { Calculated } from "@/lib/calculated/types";
import type { TableSampleId } from "@/lib/explore/samples";

/**
 * Base URL of the Nodux Studio backend.
 * NEXT_PUBLIC_ variables are inlined at build time (see frontend/.env.example).
 */
export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000"
).replace(/\/+$/, "");

const API_PREFIX = "/api/v1";
const DEFAULT_TIMEOUT_MS = 5000;
// Uploads send up to a few megabytes and the backend checks every row.
const UPLOAD_TIMEOUT_MS = 60_000;

export type ErrorDetails = { field: string; message: string }[];

/** The details list of an error body, or null when it is not a clean list. */
function readDetails(raw: unknown): ErrorDetails | null {
  if (!Array.isArray(raw)) return null;
  const clean = raw.every(
    (d: unknown) =>
      typeof d === "object" &&
      d !== null &&
      typeof (d as Record<string, unknown>).field === "string" &&
      typeof (d as Record<string, unknown>).message === "string",
  );
  return clean ? (raw as ErrorDetails) : null;
}

/** Error raised for any failed API call, with a code the UI can switch on. */
export class ApiError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number | null = null,
    public readonly details: ErrorDetails | null = null,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function requestJson(
  path: string,
  init: { method: "GET" | "POST"; body?: FormData; timeoutMs?: number },
  signal?: AbortSignal,
): Promise<unknown> {
  const timeout = AbortSignal.timeout(init.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;

  let response: Response;
  try {
    // A FormData body sets its own multipart Content-Type with the boundary.
    response = await fetch(`${API_BASE_URL}${API_PREFIX}${path}`, {
      method: init.method,
      headers: { Accept: "application/json" },
      body: init.body,
      cache: "no-store",
      signal: combined,
    });
  } catch (cause) {
    if (signal?.aborted) throw cause;
    if (timeout.aborted) throw new ApiError("timeout", "The backend did not answer in time.");
    // Network failure, backend down, or blocked by CORS: the browser hides which one.
    throw new ApiError("unreachable", "The backend could not be reached.");
  }

  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    if (isApiErrorResponse(body)) {
      throw new ApiError(
        body.error.code,
        body.error.message,
        response.status,
        readDetails(body.error.details),
      );
    }
    throw new ApiError("http_error", `Unexpected status ${response.status}.`, response.status);
  }
  return body;
}

export async function getHealth(signal?: AbortSignal): Promise<HealthResponse> {
  const body = await requestJson("/health", { method: "GET" }, signal);
  if (!isHealthResponse(body)) {
    throw new ApiError("invalid_response", "The backend answer does not match the contract.");
  }
  return body;
}

/**
 * Send a CSV file for validation. Nothing is stored on the server.
 * Pass a mapping to override the detected column mapping.
 */
export async function validateDataset(
  file: File,
  mapping?: ColumnMapping,
  signal?: AbortSignal,
): Promise<DatasetValidationResponse> {
  const form = new FormData();
  form.append("file", file);
  if (mapping) form.append("mapping", JSON.stringify(mapping));
  const body = await requestJson(
    "/datasets/validate",
    { method: "POST", body: form, timeoutMs: UPLOAD_TIMEOUT_MS },
    signal,
  );
  if (!isDatasetValidationResponse(body)) {
    throw new ApiError("invalid_response", "The backend answer does not match the contract.");
  }
  return body;
}

type AnalysisOptions = { mapping?: ColumnMapping; filters?: Partial<AnalysisFilters> };

function analysisForm(file: File, { mapping, filters }: AnalysisOptions): FormData {
  const form = new FormData();
  form.append("file", file);
  if (mapping) form.append("mapping", JSON.stringify(mapping));
  if (filters?.date_from) form.append("date_from", filters.date_from);
  if (filters?.date_to) form.append("date_to", filters.date_to);
  if (filters?.categories?.length) form.append("categories", JSON.stringify(filters.categories));
  return form;
}

/**
 * Send a CSV file and get revenue, cost, gross profit and gross margin,
 * computed by the backend. Nothing is stored on the server.
 */
export async function analyzeDataset(
  file: File,
  options: AnalysisOptions = {},
  signal?: AbortSignal,
): Promise<DatasetAnalysisResponse> {
  const body = await requestJson(
    "/datasets/analyze",
    { method: "POST", body: analysisForm(file, options), timeoutMs: UPLOAD_TIMEOUT_MS },
    signal,
  );
  if (!isDatasetAnalysisResponse(body)) {
    throw new ApiError("invalid_response", "The backend answer does not match the contract.");
  }
  return body;
}

const FALLBACK_REPORT_NAME = "nodux-studio-summary.csv";

/** Download name from a Content-Disposition header, if it has a plain one. */
export function reportFilename(header: string | null, fallback = FALLBACK_REPORT_NAME): string {
  const match = header?.match(/filename="([A-Za-z0-9_.-]+)"/);
  return match ? match[1] : fallback;
}

/**
 * Same analysis as analyzeDataset, returned by the backend as a CSV report
 * (formula-safe for spreadsheets). Nothing is stored on the server.
 */
export async function exportSummary(
  file: File,
  options: AnalysisOptions = {},
  signal?: AbortSignal,
): Promise<{ blob: Blob; filename: string }> {
  return downloadCsv("/datasets/export", analysisForm(file, options), FALLBACK_REPORT_NAME, signal);
}

/** POST a form and return the CSV attachment the backend answers with. */
async function downloadCsv(
  path: string,
  body: FormData,
  fallbackName: string,
  signal?: AbortSignal,
): Promise<{ blob: Blob; filename: string }> {
  const timeout = AbortSignal.timeout(UPLOAD_TIMEOUT_MS);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${API_PREFIX}${path}`, {
      method: "POST",
      headers: { Accept: "text/csv, application/json" },
      body,
      cache: "no-store",
      signal: combined,
    });
  } catch (cause) {
    if (signal?.aborted) throw cause;
    if (timeout.aborted) throw new ApiError("timeout", "The backend did not answer in time.");
    throw new ApiError("unreachable", "The backend could not be reached.");
  }
  if (!response.ok) {
    const errorBody: unknown = await response.json().catch(() => null);
    if (isApiErrorResponse(errorBody)) {
      throw new ApiError(errorBody.error.code, errorBody.error.message, response.status);
    }
    throw new ApiError("http_error", `Unexpected status ${response.status}.`, response.status);
  }
  const blob = await response.blob();
  return { blob, filename: reportFilename(response.headers.get("content-disposition"), fallbackName) };
}

export interface TableOptions {
  sheet?: string | null;
  overrides?: KindOverrides;
  filters?: FilterClause[];
  /** Left out: the ones remembered for the file. An empty list sends none. */
  calculated?: Calculated[];
}

/**
 * Multipart form for the generic endpoints. The table goes as, in order of
 * preference: the server table token, the public sample id, the file.
 * Empty options are left out.
 */
export function tableForm(
  file: File,
  { sheet, overrides, filters, calculated = calculatedFor(file) }: TableOptions,
  token?: string,
  sample?: TableSampleId,
): FormData {
  const form = new FormData();
  if (token) form.append("table_token", token);
  else if (sample) form.append("sample", sample);
  else form.append("file", file);
  if (sheet) form.append("sheet", sheet);
  if (overrides && Object.keys(overrides).length > 0) {
    form.append("overrides", JSON.stringify(overrides));
  }
  if (filters && filters.length > 0) form.append("filters", JSON.stringify(filters));
  if (calculated.length > 0) form.append("calculated", JSON.stringify(calculated));
  return form;
}

type TableBuild = (token: string | undefined, sample: TableSampleId | undefined) => FormData;

/**
 * Send a generic-endpoint form, with the file's table token when one is
 * known (else the sample id for a public sample). If the server no longer has
 * the table (410 table_expired), drop the token and send the same form with
 * the sample id or the file, once. A joined table (M17) has no bytes: it is
 * joined again from its recipe, and the form goes with the new token. Any
 * other error, or an abort, is rethrown as is.
 */
async function sendWithTable<T>(
  file: File,
  build: TableBuild,
  send: (form: FormData) => Promise<T>,
): Promise<T> {
  const token = tokenFor(file);
  const sample = sampleFor(file);
  try {
    return await send(build(token, sample));
  } catch (error) {
    const expired = error instanceof ApiError && error.status === 410 && error.code === "table_expired";
    if (!token || !expired) throw error;
    dropToken(file);
    if (joinFor(file)) {
      await rejoin(file);
      return send(build(tokenFor(file), undefined));
    }
    return send(build(undefined, sample));
  }
}

/** POST a generic-endpoint form, check the JSON answer and keep its table token. */
async function tableJson<T extends { table_token?: string | null }>(
  path: string,
  file: File,
  build: TableBuild,
  isValid: (value: unknown) => value is T,
  signal?: AbortSignal,
): Promise<T> {
  const body = await sendWithTable(file, build, (form) =>
    requestJson(path, { method: "POST", body: form, timeoutMs: UPLOAD_TIMEOUT_MS }, signal),
  );
  if (!isValid(body)) {
    throw new ApiError("invalid_response", "The backend answer does not match the contract.");
  }
  rememberToken(file, body.table_token);
  return body;
}

/**
 * Tell the server it can drop this file's table now (new file chosen, page
 * left). Best effort: errors are ignored, and the server forgets it anyway
 * after a while.
 */
export function forgetTable(file: File): void {
  const token = tokenFor(file);
  if (!token) return;
  dropToken(file);
  const form = new FormData();
  form.append("table_token", token);
  try {
    // keepalive lets the request finish while the page unloads.
    void fetch(`${API_BASE_URL}${API_PREFIX}/datasets/table/forget`, {
      method: "POST",
      body: form,
      cache: "no-store",
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    // fetch itself can throw synchronously (keepalive quota): nothing to do.
  }
}

/** Column profile of any CSV or XLSX table. The server keeps it in memory for a while. */
export async function profileDataset(
  file: File,
  options: TableOptions = {},
  signal?: AbortSignal,
): Promise<ProfileResponse> {
  return tableJson("/datasets/profile", file, (token, sample) => tableForm(file, options, token, sample), isProfileResponse, signal);
}

/** Profile plus overview, relationships, groups, time series and insights. */
export async function exploreDataset(
  file: File,
  options: TableOptions = {},
  signal?: AbortSignal,
): Promise<ExploreResponse> {
  return tableJson("/datasets/explore", file, (token, sample) => tableForm(file, options, token, sample), isExploreResponse, signal);
}

/** A typed question, or a query from the guided builder. */
export type AskInput = { text: string } | { query: AskQuery };

/** Ask a question about any CSV or XLSX table (docs/ASK.md). */
export async function askDataset(
  file: File,
  options: TableOptions,
  ask: AskInput,
  signal?: AbortSignal,
): Promise<QueryResponse> {
  const build: TableBuild = (token, sample) => {
    const form = tableForm(file, options, token, sample);
    if ("text" in ask) form.append("text", ask.text);
    else form.append("query", JSON.stringify(ask.query));
    return form;
  };
  return tableJson("/datasets/query", file, build, isQueryResponse, signal);
}

/**
 * The explorer view (same file, sheet, overrides and filters) as a CSV
 * report built by the backend, with headers in the given language.
 */
export async function exportExplore(
  file: File,
  options: TableOptions,
  locale: Locale,
  signal?: AbortSignal,
): Promise<{ blob: Blob; filename: string }> {
  // The export uses a known token but never creates one on the server.
  const build: TableBuild = (token, sample) => {
    const form = tableForm(file, options, token, sample);
    form.append("locale", locale);
    return form;
  };
  return sendWithTable(file, build, (form) =>
    downloadCsv("/datasets/explore/export", form, "nodux-explore.csv", signal),
  );
}

/** The dashboard pack (M14a): exact cube, layout and KPIs for one file. */
export async function dashboardPack(
  file: File,
  options: {
    sheet: string | null;
    overrides: KindOverrides;
    keys?: string[] | null;
    measures?: string[] | null;
  },
  signal?: AbortSignal,
): Promise<DashboardPack> {
  const tableOptions = { sheet: options.sheet, overrides: options.overrides };
  return tableJson(
    "/datasets/dashboard",
    file,
    (token, sample) => {
      const form = tableForm(file, tableOptions, token, sample);
      // a part left out = the automatic pick
      for (const part of ["keys", "measures"] as const) {
        const names = options[part];
        if (names && names.length > 0) form.append(part, JSON.stringify(names));
      }
      return form;
    },
    isDashboardPack,
    signal,
  );
}

// ---------------------------------------------------------------- join (M17)

function isExpired(error: unknown): boolean {
  return error instanceof ApiError && error.status === 410 && error.code === "table_expired";
}

/**
 * How one join side goes to the server: its token, else its sample id. A
 * file the server has never seen is profiled first to get a token.
 */
async function sideRef(
  side: JoinSide,
  signal?: AbortSignal,
): Promise<{ token?: string; sample?: TableSampleId }> {
  const token = tokenFor(side.file);
  if (token) return { token };
  const sample = sampleFor(side.file);
  if (sample) return { sample };
  // a join reads the columns of the file only
  await profileDataset(side.file, { sheet: side.sheet ?? null, calculated: [] }, signal);
  const fresh = tokenFor(side.file);
  if (!fresh) {
    throw new ApiError(
      "join_needs_cache",
      "Joining files needs the in-memory table cache, which is off on this server.",
    );
  }
  return { token: fresh };
}

async function joinForm(
  main: JoinSide,
  lookup: JoinSide,
  pair: { mainKey: string; lookupKey: string } | undefined,
  signal?: AbortSignal,
): Promise<FormData> {
  const form = new FormData();
  for (const [name, side] of [["main", main], ["lookup", lookup]] as const) {
    const ref = await sideRef(side, signal);
    if (ref.token) form.append(`${name}_token`, ref.token);
    else if (ref.sample) form.append(`${name}_sample`, ref.sample);
    if (side.sheet) form.append(`${name}_sheet`, side.sheet);
  }
  if (pair) {
    form.append("main_key", pair.mainKey);
    form.append("lookup_key", pair.lookupKey);
  }
  return form;
}

/**
 * POST a join form. The 410 answer does not say which side expired, so on
 * table_expired both sides drop their tokens, are profiled again (samples
 * never expire) and the call is sent once more.
 */
async function sendJoin(
  path: string,
  main: JoinSide,
  lookup: JoinSide,
  pair: { mainKey: string; lookupKey: string } | undefined,
  signal?: AbortSignal,
): Promise<unknown> {
  const send = async () =>
    requestJson(
      path,
      { method: "POST", body: await joinForm(main, lookup, pair, signal), timeoutMs: UPLOAD_TIMEOUT_MS },
      signal,
    );
  try {
    return await send();
  } catch (error) {
    if (!isExpired(error)) throw error;
    dropToken(main.file);
    dropToken(lookup.file);
    return send();
  }
}

/** Key pairs to join `lookup` onto `main` (top 3), or the score of one chosen pair. */
export async function joinKeys(
  main: JoinSide,
  lookup: JoinSide,
  pair?: { mainKey: string; lookupKey: string },
  signal?: AbortSignal,
): Promise<JoinKeysResponse> {
  const body = await sendJoin("/datasets/join/keys", main, lookup, pair, signal);
  if (!isJoinKeysResponse(body)) {
    throw new ApiError("invalid_response", "The backend answer does not match the contract.");
  }
  return body;
}

async function joinResponse(recipe: JoinRecipe, signal?: AbortSignal): Promise<JoinResponse> {
  const pair = { mainKey: recipe.mainKey, lookupKey: recipe.lookupKey };
  const body = await sendJoin("/datasets/join", recipe.main, recipe.lookup, pair, signal);
  if (!isJoinResponse(body) || !body.table_token) {
    throw new ApiError("invalid_response", "The backend answer does not match the contract.");
  }
  return body;
}

/**
 * Add the lookup columns to the main table. The joined table lives on the
 * server: the client gets an empty File named like it, holding the new
 * token and the recipe, and passes that File to every other call.
 */
export async function joinTables(
  recipe: JoinRecipe,
  signal?: AbortSignal,
): Promise<{ file: File; profile: JoinResponse }> {
  const profile = await joinResponse(recipe, signal);
  const type = profile.filename.toLowerCase().endsWith(".xlsx")
    ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    : "text/csv";
  const file = new File([], profile.filename, { type });
  rememberToken(file, profile.table_token);
  rememberJoin(file, recipe);
  return { file, profile };
}

// Calls that hit 410 together share one rejoin.
const rejoining = new WeakMap<File, Promise<void>>();

/** Join a forgotten joined table again and put the new token on the same File. */
function rejoin(file: File): Promise<void> {
  const running = rejoining.get(file);
  if (running) return running;
  const recipe = joinFor(file);
  if (!recipe) return Promise.reject(new ApiError("table_expired", "The joined table expired."));
  const task = joinResponse(recipe)
    .then((profile) => rememberToken(file, profile.table_token))
    .finally(() => rejoining.delete(file));
  rejoining.set(file, task);
  return task;
}

/** Drop the lookup table of a join from the server (section closed, main file changed). */
export function forgetJoinSides(recipe: JoinRecipe): void {
  forgetTable(recipe.lookup.file);
}
