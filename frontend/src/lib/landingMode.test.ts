import { describe, expect, it } from "vitest";
import { LANDING_MODE_SCRIPT, REDUCED_MOTION_QUERY, TOUCH_QUERY } from "./landingMode";

type Listener = () => void;

function run(matches: { reduced: boolean; touch: boolean }) {
  const attrs = new Set<string>();
  const listeners: Listener[] = [];
  const media: Record<string, { matches: boolean; addEventListener: (t: string, l: Listener) => void }> = {};
  for (const [q, m] of [
    [REDUCED_MOTION_QUERY, matches.reduced],
    [TOUCH_QUERY, matches.touch],
  ] as const) {
    media[q] = { matches: m, addEventListener: (_t, l) => listeners.push(l) };
  }
  const documentElement = {
    toggleAttribute: (name: string, on: boolean) => (on ? attrs.add(name) : attrs.delete(name)),
  };
  const matchMedia = (q: string) => media[q];
  const env = { document: { documentElement }, window: { matchMedia }, matchMedia };
  new Function(...Object.keys(env), LANDING_MODE_SCRIPT)(...Object.values(env));
  return { attrs, media, fire: () => listeners.forEach((l) => l()) };
}

describe("LANDING_MODE_SCRIPT", () => {
  it("marks nothing on a desktop with motion", () => {
    expect([...run({ reduced: false, touch: false }).attrs]).toEqual([]);
  });

  it("marks touch devices static and touch", () => {
    expect([...run({ reduced: false, touch: true }).attrs].sort()).toEqual(["data-ld-static", "data-ld-touch"]);
  });

  it("marks reduced motion static only, even on touch", () => {
    expect([...run({ reduced: true, touch: true }).attrs]).toEqual(["data-ld-static"]);
    expect([...run({ reduced: true, touch: false }).attrs]).toEqual(["data-ld-static"]);
  });

  it("follows a live change of the reduced-motion setting", () => {
    const r = run({ reduced: true, touch: false });
    r.media[REDUCED_MOTION_QUERY].matches = false;
    r.fire();
    expect([...r.attrs]).toEqual([]);
  });
});
