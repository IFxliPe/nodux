import { afterEach, describe, expect, it, vi } from "vitest";

import { askDataset, reportFilename, tableForm } from "./client";

describe("reportFilename", () => {
  it("reads the plain file name the backend sends", () => {
    expect(reportFilename('attachment; filename="sales-2025-summary.csv"')).toBe(
      "sales-2025-summary.csv",
    );
  });

  it("falls back when the header is missing or unexpected", () => {
    expect(reportFilename(null)).toBe("nexus-bi-summary.csv");
    expect(reportFilename("attachment")).toBe("nexus-bi-summary.csv");
    expect(reportFilename('attachment; filename="../x/evil.csv"')).toBe("nexus-bi-summary.csv");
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
