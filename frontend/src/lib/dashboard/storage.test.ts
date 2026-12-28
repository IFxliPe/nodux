import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fixtureCase } from "@/lib/pack/fixtures";

import { autoState, type DashboardState } from "./state";
import {
  askNewLayout,
  forgetColumn,
  hasStored,
  loadChoice,
  loadState,
  readState,
  saveState,
  STORAGE_PREFIX,
  toStored,
} from "./storage";

const pack = fixtureCase("survey").pack;
const retail = fixtureCase("retail").pack;
const fp = pack.facts.fingerprint;

class MemoryStorage {
  data = new Map<string, string>();
  getItem(key: string) {
    return this.data.has(key) ? (this.data.get(key) as string) : null;
  }
  setItem(key: string, value: string) {
    this.data.set(key, String(value));
  }
  removeItem(key: string) {
    this.data.delete(key);
  }
}

let memory: MemoryStorage;

beforeEach(() => {
  memory = new MemoryStorage();
  vi.stubGlobal("localStorage", memory);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function edited(): DashboardState {
  const auto = autoState(pack);
  return {
    ...auto,
    blocks: [{ ...auto.blocks[3], width: "full", view: "table", hidden: true }, ...auto.blocks.slice(0, 3), ...auto.blocks.slice(4)],
    where: { country: [3], gender: [-1, 0] },
    time: [1, 2],
    drill: { blockId: "share:-:country:-", steps: [{ dimension: "country", code: 3, by: "gender" }] },
  };
}

describe("storage", () => {
  it("round-trips a state under the fingerprint key", () => {
    const state = edited();
    saveState(fp, state);
    expect(memory.data.has(STORAGE_PREFIX + fp)).toBe(true);
    expect(STORAGE_PREFIX).toBe("nodux-dashboard:");
    expect(loadState(fp, pack)).toEqual(state);
  });

  it("stores only the layout and filters, never rows", () => {
    saveState(fp, edited());
    const raw = JSON.parse(memory.data.get(STORAGE_PREFIX + fp) as string);
    expect(Object.keys(raw).sort()).toEqual(["blocks", "custom", "drill", "keys", "measures", "notes", "pins", "time", "version", "where"]);
  });

  it("drops unknown blocks and codes", () => {
    const state = edited();
    const stale = {
      ...state,
      blocks: [...state.blocks, { id: "rank_bars:ghost:country:-", width: "half", view: "chart", hidden: false, agg: "mean" }],
      // country has 6 values and no Other: 6 and 9 are out of range; -1 is missing (kept)
      where: { country: [3, 6, 9, -1], ghost: [0], gender: [7] },
    };
    memory.setItem(STORAGE_PREFIX + fp, JSON.stringify(stale));
    const loaded = loadState(fp, pack);
    expect(loaded?.blocks.map((b) => b.id)).toEqual(state.blocks.map((b) => b.id));
    expect(loaded?.where).toEqual({ country: [-1, 3] });
  });

  it("keeps the Other code only when the dimension has Other", () => {
    const auto = autoState(retail);
    // product has 12 values + Other (code 12); category has 4 values, no Other
    memory.setItem(
      STORAGE_PREFIX + retail.facts.fingerprint,
      JSON.stringify({ ...auto, where: { product: [12], category: [4] } }),
    );
    expect(loadState(retail.facts.fingerprint, retail)?.where).toEqual({ product: [12] });
  });

  it("drops a time range outside the time codes and a drill whose block is gone", () => {
    const auto = autoState(pack);
    memory.setItem(
      STORAGE_PREFIX + fp,
      JSON.stringify({ ...auto, time: [2, 9], drill: { blockId: "share:-:ghost:-", steps: [{ dimension: "country", code: 1, by: "gender" }] } }),
    );
    const loaded = loadState(fp, pack);
    expect(loaded?.time).toBe(null);
    expect(loaded?.drill).toBe(null);
  });

  it("drops a drill step with an unknown dimension or code", () => {
    const auto = autoState(pack);
    memory.setItem(
      STORAGE_PREFIX + fp,
      JSON.stringify({ ...auto, drill: { blockId: "share:-:country:-", steps: [{ dimension: "country", code: 99, by: "gender" }] } }),
    );
    expect(loadState(fp, pack)?.drill).toBe(null);
  });

  it("drops a drill step without a valid regroup dimension", () => {
    const auto = autoState(pack);
    for (const by of [undefined, "ghost", "country"]) {
      memory.setItem(
        STORAGE_PREFIX + fp,
        JSON.stringify({ ...auto, drill: { blockId: "share:-:country:-", steps: [{ dimension: "country", code: 3, by }] } }),
      );
      expect(loadState(fp, pack)?.drill).toBe(null);
    }
  });

  it("returns null on garbage", () => {
    for (const raw of ["{", '{"version":0}', "[]", "null", '{"version":1,"blocks":[]}']) {
      memory.setItem(STORAGE_PREFIX + fp, raw);
      expect(loadState(fp, pack)).toBe(null);
    }
    memory.data.clear();
    expect(loadState(fp, pack)).toBe(null);
  });

  it("returns null when no saved block is still a candidate", () => {
    const auto = autoState(pack);
    memory.setItem(STORAGE_PREFIX + fp, JSON.stringify({ ...auto, blocks: [{ ...auto.blocks[0], id: "share:-:ghost:-" }] }));
    expect(loadState(fp, pack)).toBe(null);
  });

  it("survives a throwing localStorage", () => {
    vi.stubGlobal("localStorage", {
      getItem() {
        throw new Error("denied");
      },
      setItem() {
        throw new Error("denied");
      },
    });
    expect(loadState(fp, pack)).toBe(null);
    expect(() => saveState(fp, edited())).not.toThrow();
  });

  it("reads an M14b (v1) entry with no notes, custom blocks or pins", () => {
    const { blocks, where, time, drill } = edited();
    memory.setItem(STORAGE_PREFIX + fp, JSON.stringify({ version: 1, blocks, where, time, drill }));
    expect(loadState(fp, pack)).toEqual({ ...edited(), notes: [], custom: [], pins: [] });
  });

  it("loads v2 as keys null", () => {
    memory.setItem(STORAGE_PREFIX + fp, JSON.stringify({ ...edited(), version: 2, keys: undefined }));
    expect(loadState(fp, pack)).toEqual({ ...edited(), version: 3, keys: null });
    expect(loadChoice(fp).keys).toBe(null);
  });

  it("round-trips v3 keys", () => {
    const chosen = { ...pack, keys_source: "user" as const };
    const state = { ...edited(), keys: ["subscribed", "gender", "country"] };
    saveState(fp, state);
    expect(loadChoice(fp).keys).toEqual(state.keys);
    expect(loadState(fp, chosen)).toEqual(state);
  });

  it("a v3 entry without measures reads as automatic", () => {
    const { measures, ...before } = toStored(edited());
    expect(measures).toBe(null);
    memory.setItem(STORAGE_PREFIX + fp, JSON.stringify(before));
    expect(loadChoice(fp)).toEqual({ keys: null, measures: null });
    expect(loadState(fp, pack)).toEqual({ ...edited(), measures: null });
  });

  it("measures that are not a list of names read as null", () => {
    for (const measures of ["age", [], [1], { 0: "age" }]) {
      memory.setItem(STORAGE_PREFIX + fp, JSON.stringify({ ...toStored(edited()), measures }));
      expect(loadChoice(fp).measures).toBe(null);
    }
  });

  it("reads broken keys as null", () => {
    for (const keys of [[], ["a", 1], "a", {}]) {
      memory.setItem(STORAGE_PREFIX + fp, JSON.stringify({ ...edited(), keys }));
      expect(loadChoice(fp).keys).toBe(null);
    }
  });

  it("keeps valid custom blocks, pins and notes; drops broken ones", () => {
    const auto = autoState(pack);
    const custom = "rank_bars:age:gender:-";
    const pin = {
      id: "pin:a",
      question: "count by country",
      query: { measure: { agg: "count", column: null }, group_by: ["country"], time_grain: null, filters: [{ column: "gender", op: "eq", value: "F" }], sort: "desc", limit: 10 },
      clauses: [{ column: "country", op: "in", value: ["Spain", 3] }],
    };
    const block = (id: string) => ({ id, width: "half", view: "chart", hidden: false, agg: "mean" });
    const saved = {
      ...auto,
      blocks: [block(custom), block(pin.id), block("rank_bars:ghost:gender:-"), block("pin:b"), ...auto.blocks],
      custom: [custom, "rank_bars:ghost:gender:-", "share:-:country:-"],
      pins: [pin, { ...pin, id: "pin:b", query: { measure: { agg: "nope" } } }, { ...pin, id: "x" }],
      notes: [
        { id: "n1", blockId: custom, column: "gender", code: 1, text: "look here" },
        { id: "n2", blockId: "gone:block", column: null, code: null, text: "loose" },
        { id: "n3", blockId: custom, column: null, code: 4, text: "  " },
        { id: "n1", blockId: custom, column: null, code: null, text: "duplicate id" },
        { id: "n4", blockId: custom, column: null, code: 2, text: "x".repeat(400) },
      ],
    };
    memory.setItem(STORAGE_PREFIX + fp, JSON.stringify(saved));
    const state = loadState(fp, pack)!;
    expect(state.blocks.map((b) => b.id)).toEqual([custom, pin.id, ...auto.blocks.map((b) => b.id)]);
    // share:-:country:- is in the automatic layout, so it is not custom
    expect(state.custom).toEqual([custom]);
    expect(state.pins).toEqual([pin]);
    expect(state.notes.map((n) => n.id)).toEqual(["n1", "n2", "n4"]);
    expect(state.notes[2]).toEqual({ id: "n4", blockId: custom, column: null, code: null, text: "x".repeat(280) });
  });

  it("keeps the share of a pin", () => {
    const auto = autoState(pack);
    const plain = { measure: { agg: "count", column: null }, group_by: ["country"], time_grain: null, filters: [], sort: null, limit: null };
    const pin = (id: string, query: object) => ({ id: `pin:${id}`, question: "percentage of women by country", query, clauses: [] });
    const women = { column: "gender", op: "eq", value: "female" };
    const good = [
      pin("part", { ...plain, share: { part: [women, { column: "age", op: "between", value: [18, 30] }] } }),
      pin("split", { ...plain, share: { part: [] } }),
      pin("plain", plain),
    ];
    const pins = [
      ...good,
      // a pin that would show a count under a percentage question is dropped
      pin("text", { ...plain, share: "women" }),
      pin("list", { ...plain, share: { part: "women" } }),
      pin("clause", { ...plain, share: { part: [{ column: "gender" }] } }),
      pin("empty", { ...plain, share: {} }),
    ];
    const blocks = [...pins.map((p) => ({ id: p.id, width: "half", view: "chart", hidden: false, agg: "mean" })), ...auto.blocks];
    memory.setItem(STORAGE_PREFIX + fp, JSON.stringify({ ...auto, blocks, pins }));
    const state = loadState(fp, pack)!;
    expect(state.pins).toEqual(good);
    expect(readState(JSON.parse(JSON.stringify(toStored(state))), pack)!.pins).toEqual(good);
  });

  it("reads the share: null of an ordinary answer as no share", () => {
    const auto = autoState(pack);
    const query = { measure: { agg: "count", column: null }, group_by: ["country"], time_grain: null, filters: [], sort: null, limit: null };
    const pins = [{ id: "pin:a", question: "count", query: { ...query, share: null }, clauses: [] }];
    const blocks = [{ id: "pin:a", width: "half", view: "chart", hidden: false, agg: "mean" }, ...auto.blocks];
    memory.setItem(STORAGE_PREFIX + fp, JSON.stringify({ ...auto, blocks, pins }));
    expect(loadState(fp, pack)!.pins).toEqual([{ ...pins[0], query }]);
  });
});

describe("readState", () => {
  it("readState drops what the pack does not have", () => {
    const auto = autoState(pack);
    const raw = {
      ...toStored(edited()),
      blocks: [{ id: "rank_bars:ghost:gender:-" }, ...edited().blocks],
      where: { ghost: [0], country: [3, 999], gender: ["F"] },
    };
    const state = readState(JSON.parse(JSON.stringify(raw)), pack)!;
    expect(state.blocks).toEqual(edited().blocks);
    expect(state.blocks).toHaveLength(auto.blocks.length);
    expect(state.where).toEqual({ country: [3] });
    expect(state.time).toEqual([1, 2]);
  });

  it("answers null when the value is not a dashboard", () => {
    for (const raw of [null, [], "x", {}, { ...toStored(edited()), version: 9 }]) expect(readState(raw, pack)).toBeNull();
  });
});

describe("hasStored", () => {
  it("tells whether this browser has a dashboard for the file", () => {
    expect(hasStored(fp)).toBe(false);
    saveState(fp, edited());
    expect(hasStored(fp)).toBe(true);
    expect(hasStored("other")).toBe(false);
  });
});

const entry = () => JSON.parse(memory.data.get(STORAGE_PREFIX + fp) as string);
const store = (raw: unknown) => memory.setItem(STORAGE_PREFIX + fp, JSON.stringify(raw));

describe("forgetColumn", () => {
  const note = (id: string, column: string | null, code: number | null) => ({ id, blockId: "share:-:country:-", column, code, text: id });
  const pin = (id: string, change: object) => ({
    id: `pin:${id}`,
    question: id,
    query: { measure: { agg: "count", column: null }, group_by: ["country"], time_grain: null, filters: [], sort: null, limit: null },
    clauses: [],
    ...change,
  });
  const base = pin("a", {}).query;

  it("takes out what points at the column and keeps the rest", () => {
    store({
      ...toStored(edited()),
      where: { x: [1], country: [3] },
      notes: [note("n1", "x", 1), note("n2", "country", 3), note("n3", null, null)],
      keys: ["x", "country"],
      drill: { blockId: "share:-:country:-", steps: [{ dimension: "country", code: 3, by: "x" }] },
      pins: [
        pin("country", {}),
        pin("measure", { query: { ...base, measure: { agg: "mean", column: "x" } } }),
        pin("group", { query: { ...base, group_by: ["x"] } }),
        pin("filter", { query: { ...base, filters: [{ column: "x", op: "eq", value: "a" }] } }),
        pin("clause", { clauses: [{ column: "x", op: "eq", value: "a" }] }),
        pin("part", { query: { ...base, share: { part: [{ column: "x", op: "eq", value: "a" }] } } }),
      ],
    });
    forgetColumn(fp, "x");
    const raw = entry();
    expect(raw.where).toEqual({ country: [3] });
    expect(raw.notes.map((n: { id: string }) => n.id)).toEqual(["n2", "n3"]);
    expect(raw.keys).toEqual(["country"]);
    expect(raw.drill).toBeNull();
    expect(raw.pins.map((p: { id: string }) => p.id)).toEqual(["pin:country"]);
    expect(raw.blocks).toEqual(edited().blocks);
  });

  it("keeps a drill path on other columns, drops one on a block of the column", () => {
    const steps = [{ dimension: "country", code: 3, by: "gender" }];
    store({ ...toStored(edited()), drill: { blockId: "share:-:country:-", steps } });
    forgetColumn(fp, "x");
    expect(entry().drill).toEqual({ blockId: "share:-:country:-", steps });
    store({ ...toStored(edited()), drill: { blockId: "rank_bars:x:country:-", steps } });
    forgetColumn(fp, "x");
    expect(entry().drill).toBeNull();
  });

  it("the only key gone means automatic keys", () => {
    store({ ...toStored(edited()), keys: ["x"] });
    forgetColumn(fp, "x");
    expect(entry().keys).toBeNull();
  });

  it("removes a chosen measure; the only one gone means automatic measures", () => {
    store({ ...toStored(edited()), measures: ["rev", "age"] });
    forgetColumn(fp, "rev");
    expect(entry().measures).toEqual(["age"]);
    forgetColumn(fp, "age");
    expect(entry().measures).toBeNull();
  });

  it("does nothing without an entry, or with a broken one", () => {
    forgetColumn(fp, "x");
    expect(memory.data.size).toBe(0);
    store({ version: 3, where: 1, notes: "x", pins: [null], drill: 4, keys: 5 });
    expect(() => forgetColumn(fp, "x")).not.toThrow();
  });
});

describe("askNewLayout", () => {
  it("asks for a new layout", () => {
    const auto = autoState(pack);
    const kept = { ...auto.blocks[1], view: "table" as const };
    const note = { id: "n1", blockId: kept.id, column: null, code: null, text: "still here" };
    // as saved before the first block existed
    saveState(fp, { ...auto, blocks: [kept, ...auto.blocks.slice(2)], where: { country: [3] }, notes: [note] });
    expect(loadState(fp, pack)!.blocks).toHaveLength(auto.blocks.length - 1);

    askNewLayout(fp);
    const state = loadState(fp, pack)!;
    expect(state.blocks).toEqual(auto.blocks.map((b) => (b.id === kept.id ? kept : b)));
    expect(state.where).toEqual({ country: [3] });
    expect(state.notes).toEqual([note]);
    // asked again until something is saved
    expect(loadState(fp, pack)).toEqual(state);

    saveState(fp, { ...state, blocks: state.blocks.slice(1) });
    expect(loadState(fp, pack)!.blocks).toEqual(state.blocks.slice(1));
  });

  it("keeps notes and filters when no old block is left", () => {
    const auto = autoState(pack);
    const note = { id: "n1", blockId: "rank_bars:gone:gone:-", column: null, code: null, text: "loose" };
    store({ ...toStored(auto), blocks: [{ id: note.blockId }], where: { country: [3] }, notes: [note] });
    askNewLayout(fp);
    const state = loadState(fp, pack)!;
    expect(state.blocks).toEqual(auto.blocks);
    expect(state.where).toEqual({ country: [3] });
    expect(state.notes).toEqual([note]);
  });

  it("writes nothing for a file without a dashboard", () => {
    askNewLayout(fp);
    expect(memory.data.size).toBe(0);
  });
});
