import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import type { DashboardState } from "@/lib/dashboard/state";
import { readState } from "@/lib/dashboard/storage";
import { fixtureCase } from "@/lib/pack/fixtures";

import { decodeView } from "./link";

/**
 * The README and the case study link to a shared view of the survey sample.
 * When this fails, the sample or the state format changed: the link no
 * longer opens its view. Make a new one on the live site and paste it in both.
 */
const SHARED_LINK = /https:\/\/nodux-studio\.vercel\.app\/upload\?sample=survey#view=([\w.-]+)/g;

function tokensIn(file: string): string[] {
  const text = readFileSync(fileURLToPath(new URL(`../../../../${file}`, import.meta.url)), "utf-8");
  return [...text.matchAll(SHARED_LINK)].map((match) => match[1]);
}

describe("shared link in the docs", () => {
  it("opens its whole view on the survey sample", async () => {
    const [token, ...others] = tokensIn("README.md");
    expect(token).toBeDefined();
    expect(others).toEqual([]);

    const view = (await decodeView(token))!;
    const { pack } = fixtureCase("survey");
    expect(view.fingerprint).toBe(pack.facts.fingerprint);
    expect(view.keys).toBeNull();

    const written = view.state as DashboardState;
    const read = readState(view.state, pack)!;
    expect(read.blocks).toEqual(written.blocks);
    expect(read.where).toEqual(written.where);
    expect(read.notes).toEqual(written.notes);
    expect(read.notes).toHaveLength(1);
    expect(Object.keys(read.where)).toEqual(["country"]);
  });

  it("is the same link in the case study", () => {
    expect(tokensIn("docs/CASE_STUDY.md")).toEqual(tokensIn("README.md"));
  });
});
