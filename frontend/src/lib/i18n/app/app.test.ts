import { describe, expect, test } from "vitest";
import { LOCALES } from "../locale";
import { datasetWarningText, issueText } from "./backendText";
import { appMessages, errorText, fill } from "./index";

type Tree = { [key: string]: string | Tree };

function keyPaths(tree: Tree, prefix = ""): string[] {
  return Object.entries(tree)
    .flatMap(([k, v]) => (typeof v === "string" ? [prefix + k] : keyPaths(v, `${prefix}${k}.`)))
    .sort();
}

function leaves(tree: Tree): string[] {
  return Object.values(tree).flatMap((v) => (typeof v === "string" ? [v] : leaves(v)));
}

describe("app dictionaries", () => {
  test("every locale has exactly the English keys", () => {
    for (const l of LOCALES) {
      expect(keyPaths(appMessages[l] as unknown as Tree)).toEqual(keyPaths(appMessages.en as unknown as Tree));
    }
  });
  test("no empty strings", () => {
    for (const l of LOCALES) {
      for (const v of leaves(appMessages[l] as unknown as Tree)) expect(v.trim()).not.toBe("");
    }
  });
  test("French: no plain or no-break space before ? ! : %", () => {
    for (const v of leaves(appMessages.fr as unknown as Tree)) expect(v).not.toMatch(/[  ][?!:%]/);
  });
});

describe("errorText", () => {
  const t = appMessages.es;
  test("a known code gives the dictionary text", () => {
    expect(errorText(t, "empty_file", "x")).toBe(t.errors.empty_file);
  });
  test("a refused dimension has its own text in every language", () => {
    for (const l of LOCALES) expect(errorText(appMessages[l], "invalid_keys", "backend")).not.toBe("backend");
  });
  test("a percentage with negative values has its own text in every language", () => {
    for (const l of LOCALES) expect(errorText(appMessages[l], "invalid_share", "backend")).not.toBe("backend");
  });
  test("an unknown code keeps the backend message", () => {
    expect(errorText(t, "unknown_code", "Backend says")).toBe("Backend says");
  });
  test("no code and no message gives the generic network text", () => {
    expect(errorText(t, undefined, "")).toBe(t.errors.network);
  });
  test("an unknown code with an empty message is never blank", () => {
    expect(errorText(t, "unknown_code", "  ")).toBe(t.errors.network);
  });
});

describe("fill", () => {
  test("replaces every named slot and leaves unknown slots visible", () => {
    expect(fill("{name} was not accepted ({name})", { name: "a.csv" })).toBe("a.csv was not accepted (a.csv)");
    expect(fill("Try {label}", {})).toBe("Try {label}");
    expect(fill("{n} rows", { n: 3 })).toBe("3 rows");
  });
  test("does not expand slots inside the values", () => {
    expect(fill("{a}", { a: "{b}", b: "x" })).toBe("{b}");
  });
});

describe("backend sentences", () => {
  const dup = { code: "duplicate_rows", column: null, message: "3 row(s) are exact copies of another row." };
  const missing = { code: "high_missing", column: "age", message: "More than 50% of the values are missing." };
  test("English keeps the backend's detailed message", () => {
    expect(datasetWarningText(appMessages.en, "en", missing)).toBe(missing.message);
    expect(issueText(appMessages.en, "en", { code: "invalid_date", message: "'x' is not a date." })).toBe(
      "'x' is not a date.",
    );
  });
  test("other languages translate by code and name the column", () => {
    expect(datasetWarningText(appMessages.es, "es", dup)).toBe(appMessages.es.warnings.duplicate_rows);
    expect(datasetWarningText(appMessages.es, "es", missing)).toBe(`age: ${appMessages.es.warnings.high_missing}`);
    expect(datasetWarningText(appMessages.fr, "fr", missing)).toBe(`age\u202F: ${appMessages.fr.warnings.high_missing}`);
    expect(issueText(appMessages.fr, "fr", { code: "invalid_date", message: "x" })).toBe(
      appMessages.fr.validation.issues.invalid_date,
    );
  });
  test("an unknown code falls back to the backend message", () => {
    expect(datasetWarningText(appMessages.es, "es", { code: "new", column: "a", message: "Backend" })).toBe("Backend");
    expect(issueText(appMessages.es, "es", { code: "new", message: "Backend" })).toBe("Backend");
  });
});
