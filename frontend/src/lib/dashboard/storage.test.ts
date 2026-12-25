import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fixtureCase } from "@/lib/pack/fixtures";

import { autoState, type DashboardState } from "./state";
import { hasStored, loadKeys, loadState, readState, saveState, STORAGE_PREFIX, toStored } from "./storage";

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
    expect(Object.keys(raw).sort()).toEqual(["blocks", "custom", "drill", "keys", "notes", "pins", "time", "version", "where"]);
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
    expect(loadKeys(fp)).toBe(null);
  });

  it("round-trips v3 keys", () => {
    const chosen = { ...pack, keys_source: "user" as const };
    const state = { ...edited(), keys: ["subscribed", "gender", "country"] };
    saveState(fp, state);
    expect(loadKeys(fp)).toEqual(state.keys);
    expect(loadState(fp, chosen)).toEqual(state);
  });

  it("reads broken keys as null", () => {
    for (const keys of [[], ["a", 1], "a", {}]) {
      memory.setItem(STORAGE_PREFIX + fp, JSON.stringify({ ...edited(), keys }));
      expect(loadKeys(fp)).toBe(null);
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
