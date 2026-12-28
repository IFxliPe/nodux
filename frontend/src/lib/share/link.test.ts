import { deflateRawSync, inflateRawSync } from "node:zlib";

import { afterEach, describe, expect, it, vi } from "vitest";

import { autoState, NOTE_MAX_CHARS, NOTES_MAX, type DashboardState, type Note, type Pin } from "@/lib/dashboard/state";
import { readState, toStored } from "@/lib/dashboard/storage";
import { fixtureCase } from "@/lib/pack/fixtures";

import { decodeView, encodeView, LINK_MAX_CHARS, shareUrl, tokenFromHash } from "./link";

const pack = fixtureCase("survey").pack;
const auto = autoState(pack);

afterEach(() => {
  vi.unstubAllGlobals();
});

function note(id: string, text: string): Note {
  return { id, blockId: auto.blocks[0].id, column: null, code: null, text };
}

function edited(): DashboardState {
  return {
    ...auto,
    blocks: auto.blocks.map((b, i) => (i === 1 ? { ...b, hidden: true } : b)),
    where: { country: [3], gender: [-1, 0] },
    time: [1, 2],
    drill: { blockId: "share:-:country:-", steps: [{ dimension: "country", code: 3, by: "gender" }] },
    notes: [note("n1", 'é "<b>" 日本 🙂')],
    keys: ["subscribed", "gender", "country"],
    measures: ["age"],
  };
}

async function tokenOf(state: DashboardState, notes = true): Promise<string> {
  const result = await encodeView({ pack, overrides: { age: "category" }, state, notes, calculated: [] });
  if (!("token" in result)) throw new Error(result.error);
  return result.token;
}

/** A token around any text, made without the code under test. */
const wrap = (text: string) => `1.${deflateRawSync(Buffer.from(text)).toString("base64url")}`;

const payload = (change: Record<string, unknown> = {}) =>
  wrap(JSON.stringify({ f: pack.facts.fingerprint, n: "a.csv", s: null, o: {}, d: {}, ...change }));

describe("encodeView and decodeView", () => {
  it("round trip keeps the view", async () => {
    const state = edited();
    const view = (await decodeView(await tokenOf(state)))!;
    expect(view).toMatchObject({
      fingerprint: pack.facts.fingerprint,
      filename: pack.facts.filename,
      sheet: pack.facts.sheet,
      overrides: { age: "category" },
      keys: state.keys,
      measures: ["age"],
    });
    // the keys of a state come from the pack it is read against, here an automatic one
    expect(readState(view.state, pack)).toEqual({ ...state, keys: null, measures: null });
  });

  it("keeps the share of a pin", async () => {
    const pin: Pin = {
      id: "pin:a",
      question: "percentage of women by country",
      query: {
        measure: { agg: "count", column: null },
        group_by: ["country"],
        time_grain: null,
        filters: [],
        sort: null,
        limit: null,
        share: { part: [{ column: "gender", op: "eq", value: "female" }] },
      },
      clauses: [],
    };
    const block = { ...auto.blocks[0], id: pin.id };
    const view = (await decodeView(await tokenOf({ ...auto, blocks: [block, ...auto.blocks], pins: [pin] })))!;
    expect(readState(view.state, pack)!.pins).toEqual([pin]);
  });

  it("the token is safe in a URL", async () => {
    expect(await tokenOf(edited())).toMatch(/^1\.[A-Za-z0-9_-]+$/);
  });

  it("leaves notes out", async () => {
    const view = (await decodeView(await tokenOf(edited(), false)))!;
    expect(JSON.stringify(view)).not.toContain("<b>");
    expect(readState(view.state, pack)!.notes).toEqual([]);
  });

  it("cuts a long file name", async () => {
    const long = { ...pack, facts: { ...pack.facts, filename: "x".repeat(300) } };
    const result = await encodeView({ pack: long, overrides: {}, state: auto, notes: true, calculated: [] });
    const view = await decodeView((result as { token: string }).token);
    expect(view!.filename).toBe("x".repeat(200));
  });

  it("refuses a view that is too long", async () => {
    const random = () => Array.from({ length: NOTE_MAX_CHARS }, () => String.fromCharCode(97 + Math.random() * 26)).join("");
    const notes = Array.from({ length: NOTES_MAX }, (_, i) => note(`n${i}`, random()));
    expect(await encodeView({ pack, overrides: {}, state: { ...auto, notes }, notes: true, calculated: [] })).toEqual({ error: "too_long" });
  });

  it("refuses a view that its reader would not inflate", async () => {
    // compresses to a short token, but unpacks above the reader's limit
    const notes = Array.from({ length: NOTES_MAX }, (_, i) => note(`n${i}`, "日".repeat(NOTE_MAX_CHARS * 2)));
    expect(await encodeView({ pack, overrides: {}, state: { ...auto, notes }, notes: true, calculated: [] })).toEqual({ error: "too_long" });
  });

  it("says when the browser cannot compress", async () => {
    const token = await tokenOf(auto);
    vi.stubGlobal("CompressionStream", undefined);
    vi.stubGlobal("DecompressionStream", undefined);
    expect(await encodeView({ pack, overrides: {}, state: auto, notes: true, calculated: [] })).toEqual({ error: "unsupported" });
    expect(await decodeView(token)).toBeNull();
  });
});

describe("calculated columns in a link", () => {
  const revenue = { type: "formula", name: "revenue", formula: "[quantity]*[unit_price]" } as const;
  const weekday = { type: "date_part", name: "día", column: "order_date", part: "weekday", locale: "es" } as const;

  it("link round-trips c", async () => {
    const calculated = [revenue, weekday];
    const made = await encodeView({ pack, overrides: {}, state: auto, notes: true, calculated });
    expect((await decodeView((made as { token: string }).token))!.calculated).toEqual(calculated);
  });

  it("link without calculated equals the M19 token payload", async () => {
    const token = await tokenOf(auto);
    const raw = inflateRawSync(Buffer.from(token.slice(2), "base64url")).toString("utf-8");
    expect(raw).toBe(
      JSON.stringify({
        f: pack.facts.fingerprint,
        n: pack.facts.filename,
        s: pack.facts.sheet,
        o: { age: "category" },
        d: toStored(auto),
      }),
    );
  });

  it.each([
    ["null", null],
    ["a text", "revenue"],
    ["an unknown kind", [{ ...revenue, type: "sql" }]],
    ["eleven columns", Array.from({ length: 11 }, () => revenue)],
  ])("decodeView refuses a bad c: %s", async (_, c) => {
    expect(await decodeView(payload({ c }))).toBeNull();
  });
});

describe("decodeView refuses", () => {
  it("accepts the smallest valid payload", async () => {
    expect(await decodeView(payload())).toEqual({
      fingerprint: pack.facts.fingerprint,
      filename: "a.csv",
      sheet: null,
      overrides: {},
      keys: null,
      measures: null,
      calculated: [],
      state: {},
    });
  });

  it.each([
    ["an empty token", ""],
    ["no content", "1."],
    ["another version", payload().replace("1.", "2.")],
    ["another alphabet", "1.###"],
    ["a list", wrap("[]")],
    ["text that is not JSON", wrap("{")],
    ["a wrong fingerprint", payload({ f: "x" })],
    ["a file name that is not text", payload({ n: 1 })],
    ["a sheet that is not text", payload({ s: 1 })],
    ["an unknown column type", payload({ o: { age: "ghost" } })],
    ["column types in a list", payload({ o: ["text"] })],
    ["a state that is not an object", payload({ d: [] })],
    ["a token above the limit", `1.${"A".repeat(LINK_MAX_CHARS - 1)}`],
    ["a small token that inflates to 5 MB", payload({ n: "a".repeat(5_000_000) })],
  ])("%s", async (_, token) => {
    expect(await decodeView(token)).toBeNull();
  });

  it("a token cut to half", async () => {
    const token = await tokenOf(edited());
    expect(await decodeView(token.slice(0, token.length / 2))).toBeNull();
  });

  it("stops inflating at the limit", async () => {
    // the bomb is a short token, so only the inflate limit can refuse it
    expect(payload({ n: "a".repeat(5_000_000) }).length).toBeLessThan(LINK_MAX_CHARS);
    const parse = vi.spyOn(JSON, "parse");
    await decodeView(payload({ n: "a".repeat(5_000_000) }));
    expect(parse).not.toHaveBeenCalled();
    parse.mockRestore();
  });
});

describe("addresses", () => {
  it("tokenFromHash", () => {
    expect(tokenFromHash("#view=1.ab")).toBe("1.ab");
    expect(tokenFromHash("#view=")).toBe("");
    expect(tokenFromHash("#sample")).toBeNull();
    expect(tokenFromHash("")).toBeNull();
  });

  it("shareUrl", () => {
    expect(shareUrl("https://x.y", "survey", "1.ab")).toBe("https://x.y/upload?sample=survey#view=1.ab");
    expect(shareUrl("https://x.y", null, "1.ab")).toBe("https://x.y/upload#view=1.ab");
  });
});
