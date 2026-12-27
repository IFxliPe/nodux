import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ApiError,
  askDataset,
  dashboardPack,
  exploreDataset,
  exportExplore,
  forgetTable,
  joinKeys,
  joinTables,
  profileDataset,
  reportFilename,
  tableForm,
} from "./client";
import { calculatedFor, joinFor, rememberCalculated, rememberSample, rememberToken, sampleFor, tokenFor } from "./tableTokens";
import { fixtureCase } from "@/lib/pack/fixtures";

describe("reportFilename", () => {
  it("reads the plain file name the backend sends", () => {
    expect(reportFilename('attachment; filename="sales-2025-summary.csv"')).toBe(
      "sales-2025-summary.csv",
    );
  });

  it("falls back when the header is missing or unexpected", () => {
    expect(reportFilename(null)).toBe("nodux-studio-summary.csv");
    expect(reportFilename("attachment")).toBe("nodux-studio-summary.csv");
    expect(reportFilename('attachment; filename="../x/evil.csv"')).toBe("nodux-studio-summary.csv");
  });
});

describe("tableForm", () => {
  const file = new File(["a,b\n1,2"], "t.csv", { type: "text/csv" });

  it("sends only the file when no option is set", () => {
    const form = tableForm(file, {});
    expect([...form.keys()]).toEqual(["file"]);
  });

  it("sends sheet, overrides and filters as form fields", () => {
    const form = tableForm(file, {
      sheet: "Data",
      overrides: { age: "category" },
      filters: [{ column: "country", op: "eq", value: "Germany" }],
    });
    expect(form.get("sheet")).toBe("Data");
    expect(JSON.parse(form.get("overrides") as string)).toEqual({ age: "category" });
    expect(JSON.parse(form.get("filters") as string)).toEqual([
      { column: "country", op: "eq", value: "Germany" },
    ]);
  });

  it("sends the sample id instead of the file when there is no token", () => {
    const form = tableForm(file, { sheet: "Survey" }, undefined, "messy");
    expect([...form.keys()]).toEqual(["sample", "sheet"]);
    expect(form.get("sample")).toBe("messy");
  });

  it("a token wins over the sample id", () => {
    const form = tableForm(file, {}, "tok_aaaaaaaaaaaaaaaaaa", "messy");
    expect([...form.keys()]).toEqual(["table_token"]);
  });

  it("sends the list of the File", () => {
    const own = new File(["a"], "own.csv");
    const list = [{ type: "formula", name: "x", formula: "a*2" }] as const;
    expect(calculatedFor(own)).toEqual([]);
    rememberCalculated(own, [...list]);
    expect(JSON.parse(tableForm(own, {}).get("calculated") as string)).toEqual(list);
    expect(tableForm(file, {}).has("calculated")).toBe(false);
    rememberCalculated(own, []);
    expect(tableForm(own, {}).has("calculated")).toBe(false);
  });

  it("explicit list wins, [] sends nothing", () => {
    const own = new File(["a"], "own.csv");
    rememberCalculated(own, [{ type: "formula", name: "x", formula: "a*2" }]);
    const other = [{ type: "formula", name: "y", formula: "a*3" } as const];
    expect(JSON.parse(tableForm(own, { calculated: other }).get("calculated") as string)).toEqual(other);
    expect(tableForm(own, { calculated: [] }).has("calculated")).toBe(false);
  });

  it("omits empty overrides and filters", () => {
    const form = tableForm(file, { sheet: null, overrides: {}, filters: [] });
    expect([...form.keys()]).toEqual(["file"]);
  });
});

describe("askDataset", () => {
  const file = new File(["a,b\n1,2"], "t.csv", { type: "text/csv" });
  const answer = {
    status: "needs_builder",
    query: null,
    draft: { agg: null, column: null, group_by: [], time_grain: null, filters: [], sort: null, limit: null },
    interpretation: null,
    confidence: 0,
    language: "en",
    recognised: [],
    unknown: ["hello"],
    result: null,
    chart_hint: null,
  };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubFetch(body: unknown) {
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(
      async () => new Response(JSON.stringify(body), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  function sentForm(fetchMock: ReturnType<typeof stubFetch>): FormData {
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    return init.body as FormData;
  }

  it("sends the question and the explorer filters", async () => {
    const fetchMock = stubFetch(answer);
    const filters = [{ column: "country", op: "eq" as const, value: "Colombia" }];
    await expect(askDataset(file, { filters }, { text: "hello" })).resolves.toEqual(answer);
    const url = fetchMock.mock.calls[0][0] as string;
    expect(url.endsWith("/api/v1/datasets/query")).toBe(true);
    const form = sentForm(fetchMock);
    expect(form.get("text")).toBe("hello");
    expect(form.get("query")).toBe(null);
    expect(JSON.parse(form.get("filters") as string)).toEqual(filters);
  });

  it("sends a builder query as JSON", async () => {
    const fetchMock = stubFetch(answer);
    const query = {
      measure: { agg: "count" as const, column: null },
      group_by: ["channel"],
      time_grain: null,
      filters: [],
      sort: null,
      limit: null,
    };
    await askDataset(file, {}, { query });
    const form = sentForm(fetchMock);
    expect(JSON.parse(form.get("query") as string)).toEqual(query);
    expect(form.get("text")).toBe(null);
  });

  it("rejects a body that is not a query response", async () => {
    stubFetch({ hello: "world" });
    await expect(askDataset(file, {}, { text: "hi" })).rejects.toMatchObject({
      code: "invalid_response",
    });
  });
});

describe("exportExplore", () => {
  const file = new File(["a,b\n1,2"], "t.csv", { type: "text/csv" });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubFetch(response: Response) {
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(
      async () => response,
    );
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  it("sends the locale and the filters and reads the file name", async () => {
    const fetchMock = stubFetch(
      new Response("\ufeffa,b", {
        status: 200,
        headers: { "Content-Disposition": 'attachment; filename="t-explore.csv"' },
      }),
    );
    const filters = [{ column: "country", op: "eq" as const, value: "Colombia" }];
    const { filename, blob } = await exportExplore(file, { filters, sheet: "S1" }, "es");
    expect(filename).toBe("t-explore.csv");
    expect(blob.size).toBeGreaterThan(0);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url.endsWith("/api/v1/datasets/explore/export")).toBe(true);
    const form = init?.body as FormData;
    expect(form.get("locale")).toBe("es");
    expect(form.get("sheet")).toBe("S1");
    expect(JSON.parse(form.get("filters") as string)).toEqual(filters);
  });

  it("falls back to a generic explorer file name", async () => {
    stubFetch(new Response("a,b", { status: 200 }));
    await expect(exportExplore(file, {}, "en")).resolves.toMatchObject({
      filename: "nodux-explore.csv",
    });
  });

  it("turns a backend error into an ApiError with its code", async () => {
    stubFetch(
      new Response(
        JSON.stringify({ error: { code: "invalid_locale", message: "bad", details: null } }),
        { status: 422 },
      ),
    );
    await expect(exportExplore(file, {}, "en")).rejects.toMatchObject({
      code: "invalid_locale",
      status: 422,
    });
  });
});

describe("dashboardPack", () => {
  const file = new File(["a,b\n1,2"], "t.csv", { type: "text/csv" });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubFetch(body: unknown) {
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(
      async () => new Response(JSON.stringify(body), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  it("posts the file, sheet and overrides and returns the pack", async () => {
    const pack = fixtureCase("survey").pack;
    const fetchMock = stubFetch(pack);
    const result = await dashboardPack(file, { sheet: "Data", overrides: { age: "category" } });
    expect(result.facts.fingerprint).toBe(pack.facts.fingerprint);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url.endsWith("/api/v1/datasets/dashboard")).toBe(true);
    const form = (init as RequestInit).body as FormData;
    expect(form.get("file")).toBeInstanceOf(File);
    expect(form.get("sheet")).toBe("Data");
    expect(JSON.parse(form.get("overrides") as string)).toEqual({ age: "category" });
    expect(form.get("filters")).toBe(null);
  });

  it("sends keys as JSON, in the chosen order", async () => {
    const fetchMock = stubFetch(fixtureCase("survey").pack);
    await dashboardPack(file, { sheet: null, overrides: {}, keys: ["country", "channel"] });
    const form = fetchMock.mock.calls[0][1]?.body as FormData;
    expect(JSON.parse(form.get("keys") as string)).toEqual(["country", "channel"]);
  });

  it("sends measures as JSON, in the chosen order, and leaves them out when automatic", async () => {
    let fetchMock = stubFetch(fixtureCase("survey").pack);
    await dashboardPack(file, { sheet: null, overrides: {}, measures: ["nps", "age"] });
    const form = fetchMock.mock.calls[0][1]?.body as FormData;
    expect(JSON.parse(form.get("measures") as string)).toEqual(["nps", "age"]);
    fetchMock = stubFetch(fixtureCase("survey").pack);
    await dashboardPack(file, { sheet: null, overrides: {}, measures: null });
    expect((fetchMock.mock.calls[0][1]?.body as FormData).has("measures")).toBe(false);
  });

  it("leaves keys out when empty or null", async () => {
    for (const keys of [[], null, undefined]) {
      const fetchMock = stubFetch(fixtureCase("survey").pack);
      await dashboardPack(file, { sheet: null, overrides: {}, keys });
      const form = fetchMock.mock.calls[0][1]?.body as FormData;
      expect(form.has("keys")).toBe(false);
    }
  });

  it("rejects a body that is not a pack", async () => {
    stubFetch({ facts: {} });
    await expect(dashboardPack(file, { sheet: null, overrides: {} })).rejects.toMatchObject({
      code: "invalid_response",
    });
  });
});

describe("table token", () => {
  const TOKEN = "tok_aaaaaaaaaaaaaaaaaa";
  const NEW_TOKEN = "tok_bbbbbbbbbbbbbbbbbb";
  const profile = { filename: "t.csv", rows: 1, columns: [], sheets: [] };
  const explore = {
    profile,
    overview: {},
    relationships: {},
    insights: [],
    limitations: [],
  };
  const answer = {
    status: "needs_builder",
    query: null,
    draft: { agg: null, column: null, group_by: [], time_grain: null, filters: [], sort: null, limit: null },
    interpretation: null,
    confidence: 0,
    language: "en",
    recognised: [],
    unknown: [],
    result: null,
    chart_hint: null,
  };
  const expired = { error: { code: "table_expired", message: "Send the file again.", details: null } };
  const options = {
    sheet: "Data",
    overrides: { age: "category" as const },
    filters: [{ column: "country", op: "eq" as const, value: "Germany" }],
  };

  function newFile() {
    return new File(["a,b\n1,2"], "t.csv", { type: "text/csv" });
  }

  function stubSequence(...replies: Array<{ status: number; body: unknown; csv?: boolean }>) {
    let call = 0;
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => {
      const reply = replies[Math.min(call++, replies.length - 1)];
      if (reply.csv && reply.status === 200) {
        return new Response("a,b\n", {
          status: 200,
          headers: { "content-disposition": 'attachment; filename="t-explore.csv"' },
        });
      }
      return new Response(JSON.stringify(reply.body), { status: reply.status });
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  function formOf(fetchMock: ReturnType<typeof stubSequence>, index: number): FormData {
    return (fetchMock.mock.calls[index][1] as RequestInit).body as FormData;
  }

  function otherFields(form: FormData): Array<[string, FormDataEntryValue]> {
    return [...form.entries()].filter(([key]) => key !== "file" && key !== "table_token");
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends table_token instead of the file once a token is known", async () => {
    const file = newFile();
    const fetchMock = stubSequence(
      { status: 200, body: { ...profile, table_token: TOKEN, table_expires_in: 900 } },
      { status: 200, body: { ...explore, table_token: TOKEN, table_expires_in: 900 } },
    );
    await profileDataset(file);
    expect(tokenFor(file)).toBe(TOKEN);
    await exploreDataset(file, options);
    const form = formOf(fetchMock, 1);
    expect(form.get("table_token")).toBe(TOKEN);
    expect(form.get("file")).toBe(null);
    expect(form.get("sheet")).toBe("Data");
    expect(form.get("overrides")).not.toBe(null);
    expect(form.get("filters")).not.toBe(null);
    expect(fetchMock.mock.calls[1][0]).not.toContain("table_token");
  });

  it("retry keeps every form field", async () => {
    const file = newFile();
    rememberToken(file, TOKEN);
    const fetchMock = stubSequence(
      { status: 410, body: expired },
      { status: 200, body: { ...answer, table_token: NEW_TOKEN, table_expires_in: 900 } },
    );
    await askDataset(file, options, { text: "average age" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const first = formOf(fetchMock, 0);
    const second = formOf(fetchMock, 1);
    expect(first.get("table_token")).toBe(TOKEN);
    expect(second.get("table_token")).toBe(null);
    expect(second.get("file")).toBeInstanceOf(File);
    expect(otherFields(second)).toEqual(otherFields(first));
    expect(otherFields(second).map(([key]) => key)).toEqual(["sheet", "overrides", "filters", "text"]);
    expect(tokenFor(file)).toBe(NEW_TOKEN);
  });

  it("a sample file sends sample=<id>, never the bytes", async () => {
    const file = newFile();
    rememberSample(file, "survey");
    expect(sampleFor(file)).toBe("survey");
    const fetchMock = stubSequence({ status: 200, body: { ...profile, table_token: TOKEN, table_expires_in: 900 } });
    await profileDataset(file);
    const form = formOf(fetchMock, 0);
    expect(form.get("sample")).toBe("survey");
    expect(form.get("file")).toBe(null);
    expect(tokenFor(file)).toBe(TOKEN);
  });

  it("410 on a sample token resends sample=<id>, not the file", async () => {
    const file = newFile();
    rememberSample(file, "messy");
    rememberToken(file, TOKEN);
    const fetchMock = stubSequence(
      { status: 410, body: expired },
      { status: 200, body: { ...explore, table_token: NEW_TOKEN, table_expires_in: 900 } },
    );
    await exploreDataset(file, options);
    const second = formOf(fetchMock, 1);
    expect(second.get("sample")).toBe("messy");
    expect(second.get("file")).toBe(null);
    expect(second.get("table_token")).toBe(null);
    expect(second.get("filters")).not.toBe(null);
    expect(tokenFor(file)).toBe(NEW_TOKEN);
  });

  it("a file never remembered as a sample never sends sample", async () => {
    const file = newFile();
    rememberToken(file, TOKEN);
    const fetchMock = stubSequence(
      { status: 410, body: expired },
      { status: 200, body: { ...explore, table_token: NEW_TOKEN, table_expires_in: 900 } },
    );
    await exploreDataset(file, options);
    expect(sampleFor(file)).toBe(undefined);
    for (const index of [0, 1]) expect(formOf(fetchMock, index).get("sample")).toBe(null);
    expect(formOf(fetchMock, 1).get("file")).toBeInstanceOf(File);
  });

  it("no retry on other errors", async () => {
    const file = newFile();
    rememberToken(file, TOKEN);
    const fetchMock = stubSequence({
      status: 422,
      body: { error: { code: "invalid_filter", message: "Bad filter.", details: null } },
    });
    await expect(exploreDataset(file, options)).rejects.toMatchObject({ code: "invalid_filter" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(tokenFor(file)).toBe(TOKEN);
  });

  it("aborted request does not retry or store a token", async () => {
    const file = newFile();
    rememberToken(file, TOKEN);
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const controller = new AbortController();
    const pending = profileDataset(file, {}, controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(tokenFor(file)).toBe(TOKEN);
  });

  it("null table_token drops the stored token", async () => {
    const file = newFile();
    rememberToken(file, TOKEN);
    stubSequence({ status: 200, body: { ...profile, table_token: null, table_expires_in: null } });
    await profileDataset(file);
    expect(tokenFor(file)).toBe(undefined);
  });

  it("export uses the token and retries with the file on 410", async () => {
    const file = newFile();
    rememberToken(file, TOKEN);
    const fetchMock = stubSequence({ status: 410, body: expired }, { status: 200, body: null, csv: true });
    const result = await exportExplore(file, options, "fr");
    expect(result.filename).toBe("t-explore.csv");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(formOf(fetchMock, 0).get("table_token")).toBe(TOKEN);
    expect(formOf(fetchMock, 0).get("locale")).toBe("fr");
    expect(formOf(fetchMock, 1).get("file")).toBeInstanceOf(File);
    expect(formOf(fetchMock, 1).get("locale")).toBe("fr");
    // An export never creates a server entry, so no token is stored.
    expect(tokenFor(file)).toBe(undefined);
  });

  it("forgetTable posts the token with keepalive and drops it", () => {
    const file = newFile();
    const fetchMock = stubSequence({ status: 204, body: null });
    forgetTable(file);
    expect(fetchMock).not.toHaveBeenCalled();
    rememberToken(file, TOKEN);
    forgetTable(file);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url.endsWith("/api/v1/datasets/table/forget")).toBe(true);
    expect((init as RequestInit).keepalive).toBe(true);
    expect(((init as RequestInit).body as FormData).get("table_token")).toBe(TOKEN);
    expect(tokenFor(file)).toBe(undefined);
  });
});

describe("join", () => {
  const MAIN_TOKEN = "tok_main_aaaaaaaaaaaa";
  const LOOKUP_TOKEN = "tok_look_aaaaaaaaaaaa";
  const JOINED_TOKEN = "tok_join_aaaaaaaaaaaa";
  const NEW_JOINED = "tok_join_bbbbbbbbbbbb";
  const expired = { error: { code: "table_expired", message: "Send the file again.", details: null } };
  const summary = {
    main_key: "country",
    lookup_key: "country",
    lookup_filename: "nodux-countries-lookup-synthetic.csv",
    main_rows: 600,
    matched_rows: 559,
    match_share: "0.9317",
    unmatched_rows: 41,
    unmatched_examples: [{ value: "Canada", rows: 41 }],
    unused_lookup_rows: 1,
    added_columns: ["region"],
    renamed: {},
  };
  const joined = (token: string) => ({
    filename: "survey+countries.csv",
    file_type: "csv",
    sheets: [],
    sheet: null,
    rows: 600,
    columns_count: 12,
    duplicate_rows: 0,
    columns: [],
    warnings: [],
    notices: [],
    sales_template: null,
    table_token: token,
    table_expires_in: 900,
    join: summary,
  });
  const suggestions = {
    suggestions: [
      { main_key: "country", lookup_key: "country", matched_rows: 559, main_rows: 600, match_share: "0.9317", lookup_unique: true },
    ],
  };

  function stub(...replies: Array<{ status: number; body: unknown }>) {
    let call = 0;
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => {
      const reply = replies[Math.min(call++, replies.length - 1)];
      return new Response(JSON.stringify(reply.body), { status: reply.status });
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }
  const urlOf = (m: ReturnType<typeof stub>, i: number) => m.mock.calls[i][0];
  const formOf = (m: ReturnType<typeof stub>, i: number) => (m.mock.calls[i][1] as RequestInit).body as FormData;
  const csv = (name: string) => new File(["a,b\n1,2"], name, { type: "text/csv" });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends tokens for both sides", async () => {
    const main = csv("main.csv");
    const lookup = csv("lookup.csv");
    rememberToken(main, MAIN_TOKEN);
    rememberToken(lookup, LOOKUP_TOKEN);
    const fetchMock = stub({ status: 200, body: suggestions });
    const answer = await joinKeys({ file: main }, { file: lookup, sheet: "Countries" });
    expect(answer.suggestions[0].match_share).toBe("0.9317");
    expect(urlOf(fetchMock, 0)).toMatch(/\/datasets\/join\/keys$/);
    const form = formOf(fetchMock, 0);
    expect(form.get("main_token")).toBe(MAIN_TOKEN);
    expect(form.get("lookup_token")).toBe(LOOKUP_TOKEN);
    expect(form.get("lookup_sheet")).toBe("Countries");
    expect(form.get("main_key")).toBe(null);
    expect(form.get("file")).toBe(null);
  });

  it("scores one chosen pair", async () => {
    const main = csv("main.csv");
    const lookup = csv("lookup.csv");
    rememberToken(main, MAIN_TOKEN);
    rememberToken(lookup, LOOKUP_TOKEN);
    const fetchMock = stub({ status: 200, body: suggestions });
    await joinKeys({ file: main }, { file: lookup }, { mainKey: "country", lookupKey: "name" });
    const form = formOf(fetchMock, 0);
    expect(form.get("main_key")).toBe("country");
    expect(form.get("lookup_key")).toBe("name");
  });

  it("sends sample ids for sample sides", async () => {
    const main = csv("nodux-survey-sample-synthetic.csv");
    const lookup = csv("nodux-countries-lookup-synthetic.csv");
    rememberSample(main, "survey");
    rememberSample(lookup, "countries");
    const fetchMock = stub({ status: 200, body: joined(JOINED_TOKEN) });
    const { file, profile } = await joinTables({ main: { file: main }, lookup: { file: lookup }, mainKey: "country", lookupKey: "country" });
    const form = formOf(fetchMock, 0);
    expect(urlOf(fetchMock, 0)).toMatch(/\/datasets\/join$/);
    expect(form.get("main_sample")).toBe("survey");
    expect(form.get("lookup_sample")).toBe("countries");
    expect(form.get("main_key")).toBe("country");
    expect(form.get("lookup_key")).toBe("country");
    expect(file.name).toBe("survey+countries.csv");
    expect(file.size).toBe(0);
    expect(tokenFor(file)).toBe(JOINED_TOKEN);
    expect(joinFor(file)?.mainKey).toBe("country");
    expect(profile.join.matched_rows).toBe(559);
  });

  it("profiles a side without token first", async () => {
    const main = csv("main.csv");
    const lookup = csv("lookup.csv");
    rememberToken(main, MAIN_TOKEN);
    const fetchMock = stub(
      { status: 200, body: { filename: "lookup.csv", rows: 5, columns: [], sheets: [], table_token: LOOKUP_TOKEN, table_expires_in: 900 } },
      { status: 200, body: suggestions },
    );
    await joinKeys({ file: main }, { file: lookup });
    expect(urlOf(fetchMock, 0)).toMatch(/\/datasets\/profile$/);
    expect(formOf(fetchMock, 0).get("file")).toBeInstanceOf(File);
    expect(formOf(fetchMock, 1).get("lookup_token")).toBe(LOOKUP_TOKEN);
  });

  it("join form has no calculated, and neither has the profile of a side", async () => {
    const main = csv("main.csv");
    const lookup = csv("lookup.csv");
    rememberCalculated(main, [{ type: "formula", name: "x", formula: "a*2" }]);
    rememberToken(lookup, LOOKUP_TOKEN);
    const fetchMock = stub(
      { status: 200, body: { filename: "main.csv", rows: 5, columns: [], sheets: [], table_token: MAIN_TOKEN } },
      { status: 200, body: suggestions },
    );
    await joinKeys({ file: main }, { file: lookup });
    expect(formOf(fetchMock, 0).has("calculated")).toBe(false);
    expect(formOf(fetchMock, 1).get("main_token")).toBe(MAIN_TOKEN);
    expect(formOf(fetchMock, 1).has("calculated")).toBe(false);
  });

  it("re-profiles an expired side and retries once", async () => {
    const main = csv("main.csv");
    const lookup = csv("lookup.csv");
    rememberToken(main, MAIN_TOKEN);
    rememberToken(lookup, LOOKUP_TOKEN);
    const fetchMock = stub(
      { status: 410, body: expired },
      { status: 200, body: { filename: "main.csv", rows: 5, columns: [], sheets: [], table_token: "tok_main_cccccccccccc" } },
      { status: 200, body: { filename: "lookup.csv", rows: 5, columns: [], sheets: [], table_token: "tok_look_cccccccccccc" } },
      { status: 200, body: suggestions },
    );
    await joinKeys({ file: main }, { file: lookup });
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(formOf(fetchMock, 1).get("file")).toBeInstanceOf(File);
    expect(formOf(fetchMock, 3).get("main_token")).toBe("tok_main_cccccccccccc");
    expect(formOf(fetchMock, 3).get("lookup_token")).toBe("tok_look_cccccccccccc");
  });

  it("rebuilds a joined table on 410", async () => {
    const main = csv("main.csv");
    const lookup = csv("lookup.csv");
    rememberSample(main, "survey");
    rememberSample(lookup, "countries");
    const recipe = { main: { file: main }, lookup: { file: lookup }, mainKey: "country", lookupKey: "country" };
    stub({ status: 200, body: joined(JOINED_TOKEN) });
    const { file } = await joinTables(recipe);
    const explore = { profile: joined(NEW_JOINED), overview: {}, relationships: {}, insights: [], limitations: [], table_token: NEW_JOINED };
    const fetchMock = stub(
      { status: 410, body: expired },
      { status: 200, body: joined(NEW_JOINED) },
      { status: 200, body: explore },
    );
    await exploreDataset(file, { sheet: "Survey" });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(formOf(fetchMock, 0).get("table_token")).toBe(JOINED_TOKEN);
    expect(urlOf(fetchMock, 1)).toMatch(/\/datasets\/join$/);
    expect(formOf(fetchMock, 2).get("table_token")).toBe(NEW_JOINED);
    expect(formOf(fetchMock, 2).get("file")).toBe(null);
    expect(tokenFor(file)).toBe(NEW_JOINED);
    expect(joinFor(file)).toBe(recipe);
  });

  it("joinTables rejects an invalid answer", async () => {
    const main = csv("main.csv");
    const lookup = csv("lookup.csv");
    rememberSample(main, "survey");
    rememberSample(lookup, "countries");
    stub({ status: 200, body: { filename: "x.csv", rows: 1, columns: [], sheets: [] } });
    await expect(
      joinTables({ main: { file: main }, lookup: { file: lookup }, mainKey: "country", lookupKey: "country" }),
    ).rejects.toMatchObject({ code: "invalid_response" });
  });

  it("joinKeys rejects an invalid answer", async () => {
    const main = csv("main.csv");
    const lookup = csv("lookup.csv");
    rememberSample(main, "survey");
    rememberSample(lookup, "countries");
    stub({ status: 200, body: { suggestions: [{ main_key: 1 }] } });
    await expect(joinKeys({ file: main }, { file: lookup })).rejects.toMatchObject({ code: "invalid_response" });
  });
});

describe("ApiError details", () => {
  const file = new File(["a,b\n1,2"], "t.csv", { type: "text/csv" });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function failWith(details: unknown): Promise<ApiError> {
    vi.stubGlobal("fetch", async () =>
      new Response(JSON.stringify({ error: { code: "invalid_keys", message: "bad", details } }), {
        status: 422,
      }),
    );
    const error = await dashboardPack(file, { sheet: null, overrides: {} }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    return error as ApiError;
  }

  it("keeps the error details", async () => {
    const details = [
      { field: "column", message: "region" },
      { field: "column", message: "city" },
    ];
    expect((await failWith(details)).details).toEqual(details);
  });

  it("reads details as null when missing or malformed", async () => {
    for (const details of [null, undefined, "region", {}, [{ field: "column" }], [{ field: 1, message: "x" }]]) {
      expect((await failWith(details)).details).toBe(null);
    }
  });
});
