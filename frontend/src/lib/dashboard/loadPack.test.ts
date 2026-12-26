import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/lib/api/client";
import type { DashboardPack } from "@/lib/api/dashboardTypes";
import { fixtureCase } from "@/lib/pack/fixtures";
import type { SharedView } from "@/lib/share/link";

import { loadSharedPack, sharedState } from "./loadPack";
import { autoState, type DashboardState } from "./state";
import { toStored } from "./storage";

const survey = fixtureCase("survey").pack;
const auto = autoState(survey);

function backend(answer: (keys: string[] | null) => DashboardPack | Error) {
  const asked: (string[] | null)[] = [];
  const fetchPack = async (keys: string[] | null) => {
    asked.push(keys);
    const result = answer(keys);
    if (result instanceof Error) throw result;
    return result;
  };
  return { asked, fetchPack };
}

function viewOf(state: unknown, change: Partial<SharedView> = {}): SharedView {
  return {
    fingerprint: survey.facts.fingerprint,
    filename: survey.facts.filename,
    sheet: null,
    overrides: {},
    keys: null,
    calculated: [],
    state,
    ...change,
  };
}

beforeEach(() => {
  // opening a link must not read or write this browser's own dashboards
  const refuse = () => {
    throw new Error("storage touched");
  };
  vi.stubGlobal("localStorage", { getItem: vi.fn(refuse), setItem: vi.fn(refuse), removeItem: vi.fn(refuse) });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("loadSharedPack", () => {
  it("asks once with the keys", async () => {
    const { asked, fetchPack } = backend(() => survey);
    expect(await loadSharedPack(["country"], fetchPack)).toBe(survey);
    expect(await loadSharedPack(null, fetchPack)).toBe(survey);
    expect(asked).toEqual([["country"], null]);
  });

  it("falls back to automatic on invalid_keys", async () => {
    const { asked, fetchPack } = backend((keys) => (keys ? new ApiError("invalid_keys", "no", 422) : survey));
    expect(await loadSharedPack(["region"], fetchPack)).toBe(survey);
    expect(asked).toEqual([["region"], null]);
  });

  it("passes other errors on", async () => {
    const { asked, fetchPack } = backend(() => new ApiError("timeout", "late"));
    await expect(loadSharedPack(["country"], fetchPack)).rejects.toMatchObject({ code: "timeout" });
    expect(asked).toEqual([["country"]]);
  });

  it("does not ask twice when the automatic pack itself is refused", async () => {
    const { asked, fetchPack } = backend(() => new ApiError("invalid_keys", "no", 422));
    await expect(loadSharedPack(null, fetchPack)).rejects.toMatchObject({ code: "invalid_keys" });
    expect(asked).toEqual([null]);
  });

  it("touches no storage", async () => {
    const { fetchPack } = backend((keys) => (keys ? new ApiError("invalid_keys", "no", 422) : survey));
    await loadSharedPack(["region"], fetchPack);
    sharedState(viewOf(toStored(auto)), survey);
    // storage.ts swallows storage errors, so the calls are counted too
    expect(localStorage.getItem).not.toHaveBeenCalled();
    expect(localStorage.setItem).not.toHaveBeenCalled();
  });
});

describe("sharedState", () => {
  const edited: DashboardState = {
    ...auto,
    blocks: auto.blocks.slice(0, 2).map((b) => ({ ...b, view: "table" as const })),
    where: { country: [3] },
    notes: [{ id: "n1", blockId: auto.blocks[0].id, column: null, code: null, text: "look" }],
  };

  it("is the view as it was shared", () => {
    expect(sharedState(viewOf(toStored(edited)), survey)).toEqual(edited);
  });

  it("is the automatic dashboard when nothing in the link fits", () => {
    expect(sharedState(viewOf({ version: 3, blocks: "x" }), survey)).toEqual(auto);
  });

  it("is the automatic dashboard for another table: its codes mean other values", () => {
    expect(sharedState(viewOf(toStored(edited), { fingerprint: "0".repeat(32) }), survey)).toEqual(auto);
  });

  it("takes the automatic layout when the shared keys were refused, edits kept", () => {
    const state = sharedState(viewOf(toStored(edited), { keys: ["region"] }), survey);
    expect(state.blocks.map((b) => b.id)).toEqual(survey.layout);
    expect(state.blocks[0].view).toBe("table");
    expect(state.where).toEqual({ country: [3] });
    expect(state.notes).toEqual(edited.notes);
  });
});
