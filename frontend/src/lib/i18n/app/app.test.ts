import { describe, expect, test } from "vitest";
import { LOCALES } from "../locale";
import { appMessages, errorText } from "./index";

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
