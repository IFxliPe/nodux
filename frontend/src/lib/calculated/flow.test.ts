import { describe, expect, it } from "vitest";

import { ApiError } from "@/lib/api/client";
import type { ColumnKind, ColumnProfile, ProfileResponse } from "@/lib/api/exploreTypes";

import { canCalculate, columnSources, mergeLists, partsFor, profileWithSaved } from "./flow";
import type { Calculated } from "./types";

const formula = (name: string, text = "a*2"): Calculated => ({ type: "formula", name, formula: text });
const revenue = formula("revenue");

const column = (name: string, kind: ColumnKind) => ({ name, kind }) as ColumnProfile;
const profileOf = (columns: ColumnProfile[] = [], fingerprint: string | null | undefined = "f".repeat(32)) =>
  ({ filename: "a.csv", rows: 1, columns, sheets: [], fingerprint }) as unknown as ProfileResponse;

function backend(answer: (list: Calculated[]) => ProfileResponse | Error) {
  const asked: Calculated[][] = [];
  const fetchProfile = async (list: Calculated[]) => {
    asked.push(list);
    const result = answer(list);
    if (result instanceof Error) throw result;
    return result;
  };
  return { asked, fetchProfile };
}

describe("profileWithSaved", () => {
  const plain = profileOf();
  const full = profileOf([column("revenue", "number")]);

  it("asks once when nothing is saved", async () => {
    const { asked, fetchProfile } = backend(() => plain);
    expect(await profileWithSaved(fetchProfile, () => [])).toEqual({ profile: plain, calculated: [], refused: false });
    expect(asked).toEqual([[]]);
  });

  it("asks again with the saved list", async () => {
    const { asked, fetchProfile } = backend((list) => (list.length > 0 ? full : plain));
    const looked: string[] = [];
    const load = (fingerprint: string) => {
      looked.push(fingerprint);
      return [revenue];
    };
    expect(await profileWithSaved(fetchProfile, load)).toEqual({ profile: full, calculated: [revenue], refused: false });
    expect(asked).toEqual([[], [revenue]]);
    expect(looked).toEqual(["f".repeat(32)]);
  });

  it("refused saved list gives the plain profile", async () => {
    const { fetchProfile } = backend((list) => (list.length > 0 ? new ApiError("invalid_calculated", "no", 422) : plain));
    expect(await profileWithSaved(fetchProfile, () => [revenue])).toEqual({ profile: plain, calculated: [], refused: true });
  });

  it("other errors are thrown", async () => {
    const second = backend((list) => (list.length > 0 ? new ApiError("timeout", "late") : plain));
    await expect(profileWithSaved(second.fetchProfile, () => [revenue])).rejects.toMatchObject({ code: "timeout" });
    const first = backend(() => new ApiError("invalid_calculated", "no", 422));
    await expect(profileWithSaved(first.fetchProfile, () => [revenue])).rejects.toMatchObject({ code: "invalid_calculated" });
  });

  it("an older backend is not asked for columns it would ignore", async () => {
    const old = { ...plain, fingerprint: undefined }; // an argument of `undefined` would take the default
    const { asked, fetchProfile } = backend(() => old);
    expect((await profileWithSaved(fetchProfile, () => [revenue])).calculated).toEqual([]);
    expect(asked).toEqual([[]]);
  });
});

describe("canCalculate", () => {
  const price = column("price", "number");

  it("hidden without a fingerprint", () => {
    expect(canCalculate(profileOf([price]))).toBe(true);
    expect(canCalculate({ ...profileOf([price]), fingerprint: null })).toBe(false);
    expect(canCalculate({ ...profileOf([price]), fingerprint: undefined })).toBe(false);
  });

  it("hidden when no column can be a source", () => {
    expect(canCalculate(profileOf([column("city", "category")]))).toBe(false);
    expect(canCalculate(profileOf([column("day", "date")]))).toBe(true);
  });
});

describe("columnSources", () => {
  it("groups the columns a definition can use", () => {
    const profile = profileOf([
      column("price", "number"),
      column("day", "date"),
      column("units", "integer"),
      column("at", "datetime"),
      column("city", "category"),
      column("rate", "constant"),
    ]);
    const { numbers, dates } = columnSources(profile);
    expect(numbers.map((c) => c.name)).toEqual(["price", "units"]);
    expect(dates.map((c) => c.name)).toEqual(["day", "at"]);
    expect(columnSources(profile, ["price"]).numbers.map((c) => c.name)).toEqual(["units"]);
  });
});

describe("partsFor", () => {
  const dated = (kind: ColumnKind, value: string) =>
    ({ ...column("d", kind), top_values: [{ value, count: 1 }] }) as ColumnProfile;

  it("gives only the parts the column has", () => {
    expect(partsFor(dated("date", "1952"))).toEqual(["year"]);
    expect(partsFor(dated("date", "2024-03"))).toEqual(["year", "quarter", "month"]);
    expect(partsFor(dated("date", "2024-03-14"))).toEqual(["year", "quarter", "month", "weekday"]);
    expect(partsFor(dated("datetime", "2024-03-14T09:00:00"))).toEqual(["year", "quarter", "month", "weekday", "hour"]);
  });
});

describe("mergeLists", () => {
  it("adds the columns whose name is free, in order", () => {
    expect(mergeLists([revenue], [formula("Revenue", "a*3"), formula("cost")])).toEqual([revenue, formula("cost")]);
    expect(mergeLists([], [revenue])).toEqual([revenue]);
    expect(mergeLists([revenue], [])).toEqual([revenue]);
  });

  it("stops at the limit of the API", () => {
    const many = (prefix: string) => Array.from({ length: 8 }, (_, i) => formula(`${prefix}${i}`));
    expect(mergeLists(many("a"), many("b"))).toHaveLength(10);
  });
});
