import { expect, test } from "vitest";
import { lookAt, multiply, perspective, transform } from "./math";
import { buildParticles, COLUMN_DOTS, LAYERS, sdRoundRect, SLAB, SLAB_Y, STRIDE, viewProjection } from "./scene";

test("lookAt puts the target straight ahead of the eye", () => {
  const view = lookAt([3, 2, 5], [0, 0, 0]);
  const [x, y, z] = transform(view, [0, 0, 0]);
  expect(x).toBeCloseTo(0);
  expect(y).toBeCloseTo(0);
  expect(z).toBeCloseTo(-Math.hypot(3, 2, 5));
});

test("perspective maps the near and far planes to -1 and 1", () => {
  const p = perspective(Math.PI / 3, 1, 1, 10);
  const near = transform(p, [0, 0, -1]);
  const far = transform(p, [0, 0, -10]);
  expect(near[2] / near[3]).toBeCloseTo(-1);
  expect(far[2] / far[3]).toBeCloseTo(1);
});

test("multiply by identity changes nothing", () => {
  const id = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const m = lookAt([1, 2, 3], [0, 0, 0]);
  expect(Array.from(multiply(id, m))).toEqual(Array.from(m));
});

test("rounded rectangle distance: negative inside, positive outside", () => {
  expect(sdRoundRect(0, 0)).toBeLessThan(0);
  expect(sdRoundRect(SLAB.w, 0)).toBeGreaterThan(0);
  expect(sdRoundRect(SLAB.w / 2, 0)).toBeCloseTo(0);
  // The corner is rounded, so the sharp corner point is outside.
  expect(sdRoundRect(SLAB.w / 2, SLAB.d / 2)).toBeGreaterThan(0);
});

test("particles: every layer is filled, deterministic, inside its slab", () => {
  const a = buildParticles();
  const b = buildParticles();
  expect(Array.from(a)).toEqual(Array.from(b));
  expect(a.length % STRIDE).toBe(0);

  const perLayer = new Array(LAYERS).fill(0);
  for (let i = 0; i < a.length; i += STRIDE) {
    const layer = a[i + 3];
    perLayer[layer]++;
    if (layer === 2) continue; // flow particles store a curve parameter, not a position
    expect(sdRoundRect(a[i], a[i + 1])).toBeLessThan(0);
  }
  for (const n of perLayer) expect(n).toBeGreaterThan(200);
  // Columns come in whole stacks.
  expect(perLayer[3] % COLUMN_DOTS).toBe(0);
  // Small enough to draw every frame on a phone.
  expect(a.length / STRIDE).toBeLessThan(20000);
});

test("the stack is centred and the camera sees every slab", () => {
  expect(SLAB_Y[0] + SLAB_Y[LAYERS - 1] + SLAB.t).toBeCloseTo(0);
  const vp = viewProjection(1, 0, { x: 0, y: 0 });
  for (const y of SLAB_Y) {
    for (const [x, z] of [[-SLAB.w / 2, -SLAB.d / 2], [SLAB.w / 2, SLAB.d / 2], [SLAB.w / 2, -SLAB.d / 2], [-SLAB.w / 2, SLAB.d / 2]]) {
      const [cx, cy, , w] = transform(vp, [x, y, z]);
      expect(Math.abs(cx / w)).toBeLessThan(0.95);
      expect(Math.abs(cy / w)).toBeLessThan(0.95);
    }
  }
});
