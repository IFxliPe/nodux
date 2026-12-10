import { afterEach, describe, expect, it, vi } from "vitest";

import { askDataset, dashboardPack, exportExplore, reportFilename, tableForm } from "./client";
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

  it("rejects a body that is not a pack", async () => {
    stubFetch({ facts: {} });
    await expect(dashboardPack(file, { sheet: null, overrides: {} })).rejects.toMatchObject({
      code: "invalid_response",
    });
  });
});
