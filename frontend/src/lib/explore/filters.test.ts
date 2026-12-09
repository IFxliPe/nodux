import { describe, expect, it } from "vitest";

import { MAX_FILTERS, describeFilter, isActive, removeFilter, toggleEq } from "./filters";

describe("cross-filter helpers", () => {
  const a = toggleEq([], "country", "Germany");

  it("adds, removes and replaces one eq clause per column", () => {
    expect(a).toEqual([{ column: "country", op: "eq", value: "Germany" }]);
    expect(toggleEq(a, "country", "Germany")).toEqual([]);
    expect(toggleEq(a, "country", "France")).toEqual([{ column: "country", op: "eq", value: "France" }]);
    expect(toggleEq(a, "gender", "female")).toHaveLength(2);
  });

  it("describes and removes clauses", () => {
    expect(describeFilter(a[0])).toBe("country = Germany");
    expect(describeFilter({ column: "age", op: "between", value: [18, 30] })).toBe("age between 18 and 30");
    expect(removeFilter(a, 0)).toEqual([]);
  });

  it("tells whether a value is the active filter", () => {
    expect(isActive(a, "country", "Germany")).toBe(true);
    expect(isActive(a, "country", "France")).toBe(false);
  });

  it("does not exceed the backend filter limit", () => {
    let list = toggleEq([], "c0", "v");
    for (let i = 1; i < MAX_FILTERS; i += 1) list = toggleEq(list, `c${i}`, "v");
    expect(list).toHaveLength(MAX_FILTERS);
    expect(toggleEq(list, "extra", "v")).toBe(list);
  });
});
