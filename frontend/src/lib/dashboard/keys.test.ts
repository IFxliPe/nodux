import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/lib/api/client";
import type { CubeDimension, DashboardPack } from "@/lib/api/dashboardTypes";
import type { ColumnProfile } from "@/lib/api/exploreTypes";
import { fixtureCase } from "@/lib/pack/fixtures";

import {
  AUTOMATIC,
  automaticOf,
  canChooseMeasures,
  chosenKeys,
  chosenMeasures,
  currentKeys,
  keysToFetch,
  measuresLeftOut,
  measuresWith,
  packKeys,
  packMeasures,
  replaceLast,
  roomFor,
  sameKeys,
  staleKeys,
  staleMeasures,
  type Choice,
} from "./keys";
import { admitMeasure, loadPack, rememberChoice } from "./loadPack";
import { autoState, rekey, type DashboardState, type History, type Note } from "./state";
import { loadChoice, loadState, saveState, STORAGE_PREFIX } from "./storage";

const survey = fixtureCase("survey").pack;
const fp = survey.facts.fingerprint;
const REGION: CubeDimension = {
  column: "region",
  kind: "category",
  values: ["Europe", "Latin America"],
  has_other: false,
  other_distinct: 0,
};

/** The survey pack as if the visitor had chosen these columns: only the
 * fields the key flow reads are changed (dimensions, options, layout). */
function chosenPack(columns: string[], extra: CubeDimension[] = []): DashboardPack {
  const known = new Map([...survey.cube.dimensions, ...extra].map((dim) => [dim.column, dim]));
  const candidates = columns.map((dimension) => ({
    id: `share:-:${dimension}:-`,
    type: "share" as const,
    measure: null,
    dimension,
    second: null,
    score: 1,
  }));
  return {
    ...survey,
    cube: { ...survey.cube, dimensions: [survey.cube.dimensions[0], ...columns.map((c) => known.get(c)!)] },
    candidates,
    layout: candidates.map((c) => c.id),
    key_options: [
      ...survey.key_options!,
      { column: "region", kind: "category" as const, in_use: true, weak: false },
    ],
    keys_source: "user",
  };
}

class MemoryStorage {
  data = new Map<string, string>();
  getItem(key: string) {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.data.set(key, value);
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

describe("pack keys", () => {
  it("lists the cube dimensions without the time column", () => {
    expect(packKeys(survey)).toEqual(["subscribed", "gender", "country"]);
  });

  it("has three free slots with a time column, four without", () => {
    expect(roomFor(survey)).toBe(3);
    expect(roomFor({ ...survey, facts: { ...survey.facts, time_column: null } })).toBe(4);
  });

  it("compares keys in order", () => {
    expect(sameKeys(["a", "b"], ["a", "b"])).toBe(true);
    expect(sameKeys(["a", "b"], ["b", "a"])).toBe(false);
    expect(sameKeys(["a"], ["a", "b"])).toBe(false);
  });

  it("knows the chosen keys only for a pack the visitor chose", () => {
    expect(chosenKeys(survey)).toBe(null);
    expect(chosenKeys(chosenPack(["country", "gender"]))).toEqual(["country", "gender"]);
  });

  it("puts keys the cube had to drop back in the chosen order", () => {
    // the cube drops from the end: c first, then b
    const pack = chosenPack(["country"]);
    pack.cube = { ...pack.cube, dropped_dimensions: ["nps", "gender"] };
    expect(chosenKeys(pack)).toEqual(["country", "gender", "nps"]);
  });
});

describe("replaceLast", () => {
  it("puts the column in the place of the last key when full", () => {
    expect(replaceLast(["a", "b", "c"], "d", 3)).toEqual(["a", "b", "d"]);
  });

  it("adds the column when a slot is free", () => {
    expect(replaceLast(["a", "b"], "d", 3)).toEqual(["a", "b", "d"]);
  });

  it("changes nothing when the column is a key already", () => {
    expect(replaceLast(["a", "b", "c"], "b", 3)).toEqual(["a", "b", "c"]);
  });
});

describe("currentKeys", () => {
  it("is the choice, dropped keys included, else the automatic keys", () => {
    expect(currentKeys(survey)).toEqual(["subscribed", "gender", "country"]);
    const pack = chosenPack(["country"]);
    pack.cube = { ...pack.cube, dropped_dimensions: ["gender"] };
    expect(currentKeys(pack)).toEqual(["country", "gender"]);
  });
});

describe("keysToFetch", () => {
  it("asks nothing without stored keys, or when the pack already has them", () => {
    expect(keysToFetch(null, survey)).toBe(null);
    expect(keysToFetch(["subscribed", "gender", "country"], survey)).toBe(null);
  });

  it("asks for stored keys that differ and are all available", () => {
    expect(keysToFetch(["country", "channel"], survey)).toEqual(["country", "channel"]);
  });

  it("asks nothing when one key is unknown or there are too many", () => {
    expect(keysToFetch(["country", "region"], survey)).toBe(null);
    expect(keysToFetch(["country", "channel", "gender", "nps"], survey)).toBe(null);
  });
});

describe("staleKeys", () => {
  it("names the stored keys that are no longer available", () => {
    expect(staleKeys(["country", "region"], survey)).toEqual(["region"]);
    expect(staleKeys(["country", "channel"], survey)).toEqual([]);
    expect(staleKeys(null, survey)).toEqual([]);
  });

  it("names the keys past the free slots", () => {
    expect(staleKeys(["country", "channel", "gender", "nps"], survey)).toEqual(["nps"]);
  });

  it("says nothing for a backend that does not list the options", () => {
    const old = { ...survey, key_options: undefined };
    expect(staleKeys(["region"], old)).toEqual([]);
    expect(keysToFetch(["region"], old)).toBe(null);
  });
});

describe("rekey", () => {
  const base: DashboardState = {
    ...autoState(survey),
    where: { country: [3], gender: [1] },
    time: [1, 2],
  };
  const history = (present: DashboardState): History => ({ past: [autoState(survey)], present, future: [present] });
  const next = chosenPack(["country", "region"], [REGION]);

  it("setKeys clears undo history", () => {
    const after = rekey(history(base), survey, next);
    expect(after.past).toEqual([]);
    expect(after.future).toEqual([]);
    expect(after.present.keys).toEqual(["country", "region"]);
    expect(rekey(after, next, survey).present.keys).toBe(null);
  });

  it("keeps filters on kept keys", () => {
    const after = rekey(history(base), survey, next).present;
    expect(after.where).toEqual({ country: [3] });
    expect(after.time).toEqual([1, 2]);
  });

  it("uses the new layout, keeping block settings, pins and valid added blocks", () => {
    const pin = {
      id: "pin:a",
      question: "count",
      query: { measure: { agg: "count" as const, column: null }, group_by: [], time_grain: null, filters: [], sort: null, limit: null },
      clauses: [],
    };
    const measure = survey.cube.measures[0].column;
    const kept = `rank_bars:${measure}:country:-`;
    const gone = `rank_bars:${measure}:gender:-`;
    const block = (id: string) => ({ id, width: "half" as const, view: "chart" as const, hidden: false, agg: "mean" as const });
    const state: DashboardState = {
      ...base,
      blocks: [block(kept), block(gone), block(pin.id), { ...block("share:-:country:-"), view: "table" }],
      custom: [kept, gone],
      pins: [pin],
    };
    const after = rekey(history(state), survey, next).present;
    expect(after.blocks.map((b) => b.id)).toEqual([kept, pin.id, "share:-:country:-", "share:-:region:-"]);
    expect(after.blocks[2].view).toBe("table");
    expect(after.custom).toEqual([kept]);
    expect(after.pins).toEqual([pin]);
  });

  it("keeps every note", () => {
    const notes: Note[] = [
      { id: "n1", blockId: "share:-:country:-", column: "country", code: 3, text: "a" },
      { id: "n2", blockId: "share:-:gender:-", column: "gender", code: 1, text: "b" },
    ];
    expect(rekey(history({ ...base, notes }), survey, next).present.notes).toEqual(notes);
  });
});

/** The survey pack as if the visitor had chosen these measures. */
function measuredPack(columns: string[], base: DashboardPack = survey): DashboardPack {
  const known = new Map(survey.cube.measures.map((m) => [m.column, m]));
  return { ...base, cube: { ...base.cube, measures: columns.map((c) => known.get(c)!) }, measures_source: "user" };
}

describe("measures", () => {
  it("lists what the pack measures, and the choice only when it is the visitor's", () => {
    expect(packMeasures(survey)).toEqual(survey.cube.measures.map((m) => m.column));
    expect(chosenMeasures(survey)).toBe(null);
    expect(chosenMeasures(measuredPack(["age"]))).toEqual(["age"]);
  });

  it("names the stored measures that are no longer available", () => {
    expect(staleMeasures(["age", "ghost"], survey)).toEqual(["ghost"]);
    expect(staleMeasures(["age"], survey)).toEqual([]);
    expect(staleMeasures(null, survey)).toEqual([]);
    expect(staleMeasures(["ghost"], { ...survey, measure_options: undefined })).toEqual([]);
  });

  it("says how many number columns are left out, only for an automatic pick", () => {
    const option = (i: number) => ({ column: `m${i}`, kind: "number" as const, in_use: i < 6, weak: false });
    const options = Array.from({ length: 23 }, (_, i) => option(i));
    const measures = options.slice(0, 6).map(({ column }) => ({ column, scale: 1, rounded: false }));
    const wide = { ...survey, cube: { ...survey.cube, measures }, measure_options: options };
    expect(measuresLeftOut(wide)).toEqual({ used: 6, total: 23 });
    expect(measuresLeftOut({ ...wide, measures_source: "user" })).toBe(null);
    expect(measuresLeftOut(survey)).toBe(null); // 4 of 4
    expect(measuresLeftOut({ ...wide, measure_options: undefined })).toBe(null);
  });

  it("a new measure takes a free place, else that of the last automatic one", () => {
    const names = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l"];
    const measured = (...columns: string[]): DashboardPack => ({
      ...survey,
      cube: { ...survey.cube, measures: columns.map((column) => ({ column, scale: 1, rounded: false })) },
      measure_options: names.map((column) => ({ column, kind: "number", in_use: columns.includes(column), weak: false })),
    });
    expect(measuresWith(measured("a", "b"), "g")).toEqual(["a", "b", "g"]);
    expect(measuresWith(measured("a", "b", "c", "d", "e", "f"), "g")).toEqual(["a", "b", "c", "d", "e", "g"]);
    // g was picked by the visitor: it stays
    expect(measuresWith(measured("a", "b", "c", "d", "e", "g"), "h")).toEqual(["a", "b", "c", "d", "g", "h"]);
    expect(measuresWith(measured("g", "h", "i", "j", "k", "l"), "a")).toEqual(["g", "h", "i", "j", "k", "a"]);
  });

  it("offers the choice from two number columns on, and never on an older backend", () => {
    expect(canChooseMeasures(survey)).toBe(true);
    expect(canChooseMeasures({ ...survey, measure_options: survey.measure_options!.slice(0, 1) })).toBe(false);
    expect(canChooseMeasures({ ...survey, measure_options: undefined })).toBe(false);
  });

  it("keeps filters and time when only the measures changed", () => {
    const base: DashboardState = { ...autoState(survey), where: { country: [3], gender: [1] }, time: [1, 2] };
    const after = rekey({ past: [], present: base, future: [] }, survey, measuredPack(["age"])).present;
    expect(after.where).toEqual(base.where);
    expect(after.time).toEqual([1, 2]);
    expect(after.measures).toEqual(["age"]);
    expect(after.keys).toBe(null);
  });
});

describe("loadPack", () => {
  const file = () => new File(["a"], "t.csv");
  const byKeys = (...keys: string[]): Choice => ({ keys, measures: null });
  const store = (keys: string[] | null, measures: string[] | null = null) =>
    saveState(fp, { ...autoState(survey), where: { country: [3] }, keys, measures });

  function backend(answer: (choice: Choice) => DashboardPack | ApiError) {
    const asked: Choice[] = [];
    const fetchPack = async (choice: Choice) => {
      asked.push(choice);
      const result = answer(choice);
      if (result instanceof ApiError) throw result;
      return result;
    };
    return { asked, fetchPack };
  }

  it("asks once for a file without stored keys", async () => {
    const { asked, fetchPack } = backend(() => survey);
    expect(await loadPack(file(), null, null, fetchPack)).toEqual({ pack: survey, reset: [] });
    expect(asked).toEqual([AUTOMATIC]);
  });

  it("asks again with the stored keys, then remembers them for the session", async () => {
    store(["country", "channel"]);
    const chosen = chosenPack(["country"]);
    const { asked, fetchPack } = backend(({ keys }) => (keys ? chosen : survey));
    const f = file();
    expect((await loadPack(f, null, null, fetchPack)).pack).toBe(chosen);
    expect(asked).toEqual([AUTOMATIC, byKeys("country", "channel")]);
    await loadPack(f, null, null, fetchPack);
    expect(asked).toHaveLength(3);
    expect(asked[2]).toEqual(byKeys("country", "channel"));
    // another sheet of the same file is another table
    await loadPack(f, "Other sheet", null, fetchPack);
    expect(asked[3]).toEqual(AUTOMATIC);
  });

  it("stale stored keys fall back to automatic", async () => {
    store(["region"]);
    const { asked, fetchPack } = backend(() => survey);
    expect(await loadPack(file(), null, null, fetchPack)).toEqual({ pack: survey, reset: ["region"] });
    expect(asked).toEqual([AUTOMATIC]);
    // said once: the next load has nothing to reset
    expect(loadChoice(fp)).toEqual(AUTOMATIC);
    expect((await loadPack(file(), null, null, fetchPack)).reset).toEqual([]);
    // only the keys are forgotten
    expect(JSON.parse(memory.data.get(STORAGE_PREFIX + fp)!).where).toEqual({ country: [3] });
  });

  it("a stale choice brings back the automatic layout, edits kept", async () => {
    const auto = autoState(survey);
    const kept = { ...auto.blocks[1], view: "table" as const };
    const notes: Note[] = [{ id: "n1", blockId: kept.id, column: null, code: null, text: "a" }];
    // saved under other keys: only one of its blocks is still automatic
    saveState(fp, { ...auto, blocks: [kept, { ...kept, id: "share:-:region:-" }], notes, keys: ["region"] });
    await loadPack(file(), null, null, backend(() => survey).fetchPack);
    const state = loadState(fp, survey)!;
    expect(state.blocks.map((b) => b.id)).toEqual(survey.layout);
    expect(state.blocks[1].view).toBe("table");
    expect(state.notes).toEqual(notes);
  });

  it("forgets stale keys also when no stored block fits any more", async () => {
    const auto = autoState(survey);
    saveState(fp, { ...auto, blocks: [{ ...auto.blocks[0], id: "share:-:region:-" }], keys: ["region"] });
    const { fetchPack } = backend(() => survey);
    expect((await loadPack(file(), null, null, fetchPack)).reset).toEqual(["region"]);
    expect((await loadPack(file(), null, null, fetchPack)).reset).toEqual([]);
  });

  it("falls back to automatic when the server refuses the keys", async () => {
    store(["country", "channel"]);
    const { fetchPack } = backend(({ keys }) => (keys ? new ApiError("invalid_keys", "no", 422) : survey));
    expect(await loadPack(file(), null, null, fetchPack)).toEqual({ pack: survey, reset: ["country", "channel"] });
  });

  it("keeps the stored keys when the second request fails for another reason", async () => {
    store(["country", "channel"]);
    const { fetchPack } = backend(({ keys }) => (keys ? new ApiError("timeout", "late") : survey));
    await expect(loadPack(file(), null, null, fetchPack)).rejects.toMatchObject({ code: "timeout" });
    expect(loadChoice(fp).keys).toEqual(["country", "channel"]);
  });

  it("one request when the choice is stored and the fingerprint is known", async () => {
    store(["country"], ["age"]);
    const chosen = measuredPack(["age"], chosenPack(["country"]));
    const { asked, fetchPack } = backend(() => chosen);
    expect(await loadPack(file(), null, fp, fetchPack)).toEqual({ pack: chosen, reset: [] });
    expect(asked).toEqual([{ keys: ["country"], measures: ["age"] }]);
  });

  it("no fingerprint: automatic first, then the stored measures", async () => {
    store(null, ["age"]);
    const { asked, fetchPack } = backend(({ measures }) => (measures ? measuredPack(measures) : survey));
    expect((await loadPack(file(), null, null, fetchPack)).pack.measures_source).toBe("user");
    expect(asked).toEqual([AUTOMATIC, { keys: null, measures: ["age"] }]);
  });

  it("one stale part keeps the other", async () => {
    store(["country"], ["ghost"]);
    const { asked, fetchPack } = backend(({ keys, measures }) =>
      measures ? new ApiError("invalid_measures", "no", 422) : keys ? chosenPack(keys) : survey,
    );
    const { pack, reset } = await loadPack(file(), null, fp, fetchPack);
    expect(asked).toEqual([{ keys: ["country"], measures: ["ghost"] }, AUTOMATIC, byKeys("country")]);
    expect(pack.keys_source).toBe("user");
    expect(reset).toEqual(["ghost"]);
    expect(loadChoice(fp)).toEqual(byKeys("country"));
    // said once, and one request again
    expect((await loadPack(file(), null, fp, fetchPack)).reset).toEqual([]);
    expect(asked).toHaveLength(4);
  });

  it("does not ask twice for a choice that is refused for no visible reason", async () => {
    store(["country", "channel"], ["age"]);
    const { asked, fetchPack } = backend(({ keys }) => (keys ? new ApiError("invalid_keys", "no", 422) : survey));
    const { pack, reset } = await loadPack(file(), null, fp, fetchPack);
    expect(asked).toHaveLength(2);
    expect(pack).toBe(survey);
    expect(reset).toEqual(["country", "channel", "age"]);
    expect(loadChoice(fp)).toEqual(AUTOMATIC);
  });

  it("any other error is thrown", async () => {
    store(["country"], ["age"]);
    const { asked, fetchPack } = backend(() => new ApiError("server_error", "oops", 500));
    await expect(loadPack(file(), null, fp, fetchPack)).rejects.toMatchObject({ code: "server_error" });
    expect(asked).toHaveLength(1);
    expect(loadChoice(fp)).toEqual({ keys: ["country"], measures: ["age"] });
  });
});

describe("admitMeasure", () => {
  const file = new File(["a"], "t.csv");
  const stored = (measures: string[] | null) => {
    saveState(fp, { ...autoState(survey), measures });
    admitMeasure(file, fp, "x", ["a", "b", "c", "d", "e", "f"]);
    return loadChoice(fp).measures;
  };

  it("puts the new column first, in the place of the last one when full", () => {
    expect(stored(["a", "b", "c", "d", "e", "f"])).toEqual(["x", "a", "b", "c", "d", "e"]);
    expect(stored(["a"])).toEqual(["x", "a"]);
    expect(stored(["a", "x"])).toEqual(["x", "a"]);
  });

  it("leaves the automatic pick alone", () => {
    expect(stored(null)).toBe(null);
    admitMeasure(new File(["b"], "u.csv"), "unknown", "x", []);
    expect(memory.data.has(STORAGE_PREFIX + "unknown")).toBe(false);
  });

  it("keeps the visitor's own pick: an automatic measure leaves", () => {
    saveState(fp, { ...autoState(survey), measures: ["a", "b", "c", "d", "e", "mine"] });
    admitMeasure(file, fp, "x", ["a", "b", "c", "d", "e", "f"]);
    expect(loadChoice(fp).measures).toEqual(["x", "a", "b", "c", "d", "mine"]);
  });

  it("changes the choice of this session too", async () => {
    rememberChoice(file, null, { keys: ["country"], measures: ["a"] });
    admitMeasure(file, fp, "x", ["a", "b", "c", "d", "e", "f"]);
    const asked: Choice[] = [];
    await loadPack(file, null, null, async (choice) => (asked.push(choice), survey));
    expect(asked).toEqual([{ keys: ["country"], measures: ["x", "a"] }]);
  });
});

describe("automaticOf", () => {
  const column = (name: string, missing: number, role = "measure") => ({ name, missing, role }) as ColumnProfile;

  it("ranks like Python: calculated ones, then the fewest missing, 6 in all", () => {
    const columns = [
      column("late", 5),
      column("city", 0, "dimension"),
      ...["a", "b", "c", "d", "e"].map((name) => column(name, 1)),
      column("full", 0),
      column("made", 9),
    ];
    expect(automaticOf(columns, ["made"])).toEqual(["made", "full", "a", "b", "c", "d"]);
  });
});
