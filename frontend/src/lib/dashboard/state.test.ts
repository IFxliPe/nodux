import { describe, expect, it } from "vitest";

import { fixtureCase } from "@/lib/pack/fixtures";

import {
  autoState,
  describeChange,
  type History,
  HISTORY_LIMIT,
  isAutoLayout,
  NOTE_MAX_CHARS,
  reduce,
  sliceOf,
  type Action,
  type Pin,
} from "./state";

const pack = fixtureCase("survey").pack;
const auto = autoState(pack);
const start: History = { past: [], present: auto, future: [] };

function run(history: History, ...actions: (Action | { type: "undo" } | { type: "redo" })[]): History {
  return actions.reduce((h, a) => reduce(h, a, auto, pack), history);
}

describe("autoState", () => {
  it("builds blocks from the pack layout with automatic widths", () => {
    expect(auto.version).toBe(3);
    expect(auto.keys).toBe(null);
    expect(auto.blocks.map((b) => b.id)).toEqual(pack.layout);
    expect(auto.blocks.every((b) => b.view === "chart" && b.agg === "mean" && !b.hidden)).toBe(true);
    expect(auto.blocks.every((b) => b.width === "half")).toBe(true);
    expect(auto.where).toEqual({});
    expect(auto.time).toBe(null);
    expect(auto.drill).toBe(null);
  });

  it("makes trend and overview blocks full width", () => {
    const retail = fixtureCase("retail").pack;
    const state = autoState(retail);
    expect(state.blocks.find((b) => b.id === "trend:quantity:-:-")?.width).toBe("full");
    expect(state.blocks.find((b) => b.id.startsWith("rank_bars"))?.width).toBe("half");
  });
});

describe("reduce", () => {
  it("moves a block to a new index", () => {
    const id = pack.layout[0];
    const next = run(start, { type: "move", id, to: 2 });
    expect(next.present.blocks.map((b) => b.id)).toEqual([pack.layout[1], pack.layout[2], id, ...pack.layout.slice(3)]);
  });

  it("removes the column after toggling the same code twice", () => {
    const once = run(start, { type: "toggleFilter", column: "country", code: 3 });
    expect(once.present.where).toEqual({ country: [3] });
    const twice = run(once, { type: "toggleFilter", column: "country", code: 3 });
    expect(twice.present.where).toEqual({});
  });

  it("keeps toggled codes sorted", () => {
    const next = run(start, { type: "toggleFilter", column: "country", code: 4 }, { type: "toggleFilter", column: "country", code: 1 });
    expect(next.present.where).toEqual({ country: [1, 4] });
  });

  it("undoes a width change and redoes it", () => {
    const id = pack.layout[1];
    const edited = run(start, { type: "setWidth", id, width: "full" });
    const undone = run(edited, { type: "undo" });
    expect(undone.present).toEqual(auto);
    expect(undone.future).toHaveLength(1);
    const redone = run(undone, { type: "redo" });
    expect(redone.present.blocks[1].width).toBe("full");
  });

  it("clears the redo list on a new action", () => {
    const undone = run(start, { type: "hide", id: pack.layout[0] }, { type: "undo" });
    expect(undone.future).toHaveLength(1);
    const next = run(undone, { type: "setView", id: pack.layout[0], view: "table" });
    expect(next.future).toHaveLength(0);
  });

  it("does not push history for a no-op action", () => {
    const next = run(start, { type: "setWidth", id: pack.layout[0], width: "half" }, { type: "removeFilter", column: "x" });
    expect(next).toBe(start);
    expect(run(start, { type: "undo" })).toBe(start);
  });

  it("caps the history at 50 steps", () => {
    let h = start;
    for (let i = 0; i < 60; i++) {
      h = reduce(h, { type: "toggleFilter", column: "country", code: i % 2 }, auto, pack);
    }
    expect(HISTORY_LIMIT).toBe(50);
    expect(h.past).toHaveLength(50);
  });

  it("restores the automatic layout and can undo the restore", () => {
    const edited = run(
      start,
      { type: "hide", id: pack.layout[0] },
      { type: "setTime", range: [1, 2] },
      { type: "setAgg", id: pack.layout[5], agg: "sum" },
    );
    const restored = run(edited, { type: "restore" });
    expect(restored.present).toEqual(auto);
    const back = run(restored, { type: "undo" });
    expect(back.present).toEqual(edited.present);
  });

  it("hides and shows a block", () => {
    const hidden = run(start, { type: "hide", id: pack.layout[2] });
    expect(hidden.present.blocks[2].hidden).toBe(true);
    const shown = run(hidden, { type: "show", id: pack.layout[2] });
    expect(shown.present.blocks[2].hidden).toBe(false);
  });

  it("clears a drill with drillTo(0)", () => {
    const blockId = "share:-:country:-";
    const drilled = run(start, { type: "drill", blockId, step: { dimension: "country", code: 3, by: "gender" } });
    expect(drilled.present.drill).toEqual({ blockId, steps: [{ dimension: "country", code: 3, by: "gender" }] });
    const deeper = run(drilled, { type: "drill", blockId, step: { dimension: "gender", code: 1, by: "subscribed" } });
    expect(deeper.present.drill?.steps).toHaveLength(2);
    expect(run(deeper, { type: "drillTo", depth: 1 }).present.drill?.steps).toHaveLength(1);
    expect(run(deeper, { type: "drillTo", depth: 0 }).present.drill).toBe(null);
  });

  it("clears filters, time and drill together", () => {
    const filtered = run(
      start,
      { type: "toggleFilter", column: "country", code: 3 },
      { type: "setTime", range: [0, 1] },
      { type: "drill", blockId: "share:-:gender:-", step: { dimension: "gender", code: 0, by: "country" } },
    );
    const cleared = run(filtered, { type: "clearFilters" });
    expect(cleared.present.where).toEqual({});
    expect(cleared.present.time).toBe(null);
    expect(cleared.present.drill).toBe(null);
    expect(cleared.present.blocks).toEqual(auto.blocks);
  });
});

describe("sliceOf", () => {
  it("merges a drill step over a where filter on the same column", () => {
    const state = run(
      start,
      { type: "toggleFilter", column: "country", code: 1 },
      { type: "toggleFilter", column: "country", code: 2 },
      { type: "toggleFilter", column: "gender", code: 0 },
      { type: "setTime", range: [1, 3] },
      { type: "drill", blockId: "share:-:country:-", step: { dimension: "country", code: 4, by: "gender" } },
    ).present;
    expect(sliceOf(state)).toEqual({ where: { country: [4], gender: [0] }, time: [1, 3] });
  });
});

describe("describeChange", () => {
  const pack = fixtureCase("survey").pack;
  const auto = autoState(pack);
  const id = auto.blocks[0].id;
  const run = (...actions: Action[]) => actions.reduce((h, a) => reduce(h, a, auto, pack), { past: [], present: auto, future: [] } as History).present;

  it("names the one kind of change between two states", () => {
    expect(describeChange(auto, run({ type: "move", id, to: 2 }))).toBe("move");
    expect(describeChange(auto, run({ type: "setWidth", id, width: "full" }))).toBe("width");
    expect(describeChange(auto, run({ type: "setView", id, view: "table" }))).toBe("view");
    expect(describeChange(auto, run({ type: "setAgg", id, agg: "sum" }))).toBe("agg");
    expect(describeChange(auto, run({ type: "hide", id }))).toBe("hide");
    expect(describeChange(run({ type: "hide", id }), auto)).toBe("show");
    expect(describeChange(auto, run({ type: "toggleFilter", column: "country", code: 1 }))).toBe("filter");
    expect(describeChange(auto, run({ type: "setTime", range: [0, 2] }))).toBe("time");
    expect(describeChange(auto, run({ type: "drill", blockId: id, step: { dimension: "country", code: 1, by: "gender" } }))).toBe("drill");
  });

  it("several kinds at once read as layout", () => {
    const changed = run({ type: "hide", id }, { type: "toggleFilter", column: "country", code: 1 });
    expect(describeChange(changed, auto)).toBe("layout");
  });
});

describe("custom blocks, pins and notes", () => {
  const custom = "rank_bars:age:gender:-";
  const pin: Pin = {
    id: "pin:1",
    question: "median age",
    query: { measure: { agg: "median", column: "age" }, group_by: [], time_grain: null, filters: [], sort: null, limit: null },
    clauses: [],
  };

  it("adds a custom block on top and lists it as custom", () => {
    const h = run(start, { type: "addBlock", id: custom, agg: "sum" });
    expect(h.present.blocks[0]).toEqual({ id: custom, width: "half", view: "chart", hidden: false, agg: "sum" });
    expect(h.present.custom).toEqual([custom]);
    expect(describeChange(auto, h.present)).toBe("add");
  });

  it("adding a block that exists shows it and moves it to the top", () => {
    const last = auto.blocks[auto.blocks.length - 1].id;
    const h = run(start, { type: "hide", id: last }, { type: "addBlock", id: last });
    expect(h.present.blocks[0]).toMatchObject({ id: last, hidden: false });
    expect(h.present.custom).toEqual([]);
    expect(run(start, { type: "addBlock", id: auto.blocks[0].id }).present).toBe(auto);
  });

  it("removes only custom blocks and pins, and undo brings them back", () => {
    let h = run(start, { type: "addBlock", id: custom }, { type: "addPin", pin });
    expect(h.present.blocks.slice(0, 2).map((b) => b.id)).toEqual([pin.id, custom]);
    expect(describeChange(h.past[h.past.length - 1], h.present)).toBe("pin");
    h = run(h, { type: "removeBlock", id: pin.id }, { type: "removeBlock", id: custom }, { type: "removeBlock", id: auto.blocks[0].id });
    expect(h.present.blocks).toEqual(auto.blocks);
    expect(h.present.pins).toEqual([]);
    expect(h.present.custom).toEqual([]);
    h = run(h, { type: "undo" });
    expect(h.present.custom).toEqual([custom]);
  });

  it("notes: add, edit, delete, trimmed and capped", () => {
    const note = { id: "n1", blockId: auto.blocks[0].id, column: "country", code: 2, text: "  check  " };
    let h = run(start, { type: "addNote", note });
    expect(h.present.notes).toEqual([{ ...note, text: "check" }]);
    expect(describeChange(auto, h.present)).toBe("note");
    expect(run(start, { type: "addNote", note: { ...note, text: "   " } }).present).toBe(auto);
    h = run(h, { type: "editNote", id: "n1", text: "y".repeat(400) });
    expect(h.present.notes[0].text).toHaveLength(NOTE_MAX_CHARS);
    h = run(h, { type: "editNote", id: "n1", text: "" });
    expect(h.present.notes).toEqual([]);
    h = run(h, { type: "undo" }, { type: "deleteNote", id: "n1" });
    expect(h.present.notes).toEqual([]);
  });

  it("restore drops custom blocks and pins but keeps notes", () => {
    const note = { id: "n1", blockId: custom, column: null, code: null, text: "keep" };
    const h = run(start, { type: "addBlock", id: custom }, { type: "addPin", pin }, { type: "addNote", note }, { type: "restore" });
    expect(h.present).toEqual({ ...auto, notes: [note] });
    expect(isAutoLayout(h.present, auto)).toBe(true);
    expect(isAutoLayout(run(start, { type: "addBlock", id: custom }).present, auto)).toBe(false);
  });
});
