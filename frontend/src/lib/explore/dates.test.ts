import { describe, expect, it } from "vitest";

import type { ColumnKind, ColumnProfile } from "@/lib/api/exploreTypes";

import { dateFormatOf, finestGrain, grainsFor, settledGrain } from "./dates";

const column = (kind: ColumnKind, value?: string) =>
  ({ name: "c", kind, top_values: value === undefined ? [] : [{ value, count: 1 }] }) as unknown as ColumnProfile;

describe("finestGrain", () => {
  it("reads it from the values as the backend writes them", () => {
    expect(finestGrain(column("date", "1952"))).toBe("year");
    expect(finestGrain(column("date", "2024-03"))).toBe("month");
    expect(finestGrain(column("date", "2024-03-14"))).toBe("day");
    expect(finestGrain(column("datetime", "2024-03-14T09:41:22"))).toBe("day");
    expect(finestGrain(column("date"))).toBe("day");
    // a number column of an older backend, or a type the visitor set
    expect(finestGrain(column("integer", "1952"))).toBe("day");
  });
});

describe("settledGrain", () => {
  it("keeps a grain the column has and fills in the only one", () => {
    expect(settledGrain(column("date", "2024-03-14"), "month")).toBe("month");
    expect(settledGrain(column("date", "2024-03-14"), null)).toBeNull();
    expect(settledGrain(column("date", "2024-03"), "day")).toBeNull();
    expect(settledGrain(column("date", "1952"), "month")).toBe("year");
    expect(settledGrain(column("date", "1952"), null)).toBe("year");
  });
});

describe("grainsFor and dateFormatOf", () => {
  it("offer nothing finer than the column has", () => {
    expect(grainsFor(column("date", "1952"))).toEqual(["year"]);
    expect(grainsFor(column("date", "2024-03"))).toEqual(["month", "year"]);
    expect(grainsFor(column("date", "2024-03-14"))).toEqual(["day", "month", "year"]);
    expect(dateFormatOf(column("date", "1952"))).toBe("YYYY");
    expect(dateFormatOf(column("date", "2024-03"))).toBe("YYYY-MM");
    expect(dateFormatOf(column("datetime", "2024-03-14T09:41:22"))).toBe("YYYY-MM-DD");
  });
});
