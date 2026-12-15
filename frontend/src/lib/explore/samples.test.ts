import { expect, test } from "vitest";
import { sampleFromSearch, sampleHref } from "./samples";

test("reads a known sample id from the query string", () => {
  expect(sampleFromSearch("?sample=survey")).toBe("survey");
  expect(sampleFromSearch("sample=messy&x=1")).toBe("messy");
});

test("ignores unknown, empty and missing ids", () => {
  expect(sampleFromSearch("?sample=nope")).toBeNull();
  expect(sampleFromSearch("?sample=")).toBeNull();
  expect(sampleFromSearch("")).toBeNull();
  expect(sampleFromSearch("?sample=constructor")).toBeNull();
});

test("uses the first value when the id is repeated", () => {
  expect(sampleFromSearch("?sample=survey&sample=sales")).toBe("survey");
});

test("builds the deep link", () => {
  expect(sampleHref("messy")).toBe("/upload?sample=messy");
});
