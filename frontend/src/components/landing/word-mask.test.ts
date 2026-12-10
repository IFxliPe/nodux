import { expect, test } from "vitest";
import { findZoomOrigin, zoomScaleNeeded } from "./word-mask";

/** RGBA buffer of w x h with alpha 255 inside [x0, x1) x [y0, y1). */
function rect(w: number, h: number, x0: number, y0: number, x1: number, y1: number) {
  const data = new Uint8ClampedArray(w * h * 4);
  fill(data, w, x0, y0, x1, y1);
  return data;
}

function fill(data: Uint8ClampedArray, w: number, x0: number, y0: number, x1: number, y1: number) {
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data[(y * w + x) * 4 + 3] = 255;
}

function near(o: { x: number; y: number }, x: number, y: number, tol: number) {
  return Math.abs(o.x - x) <= tol && Math.abs(o.y - y) <= tol;
}

test("rectangle: origin at its centre, depth = half the short side", () => {
  const o = findZoomOrigin(rect(30, 20, 5, 5, 25, 15), 30, 20);
  expect(Math.abs(o.x - 15)).toBeLessThanOrEqual(1);
  expect(Math.abs(o.y - 10)).toBeLessThanOrEqual(1);
  expect(o.depth).toBeGreaterThanOrEqual(4);
  expect(o.depth).toBeLessThanOrEqual(6);
});

test("cross: origin at the crossing", () => {
  const data = rect(40, 40, 17, 0, 23, 40);
  fill(data, 40, 0, 17, 40, 23);
  const o = findZoomOrigin(data, 40, 40);
  expect(near(o, 20, 20, 2)).toBe(true);
});

test("shape touching the border: out of bounds counts as empty", () => {
  const o = findZoomOrigin(rect(10, 10, 0, 0, 10, 10), 10, 10);
  expect(near(o, 5, 5, 1)).toBe(true);
  expect(o.depth).toBeLessThanOrEqual(6);
});

test("empty image: depth 0", () => {
  expect(findZoomOrigin(new Uint8ClampedArray(4 * 16), 4, 4).depth).toBe(0);
});

test("zoomScaleNeeded has a floor of 80", () => {
  expect(zoomScaleNeeded({ x: 50, y: 50 }, 1000, { w: 100, h: 100 })).toBe(80);
});

test("zoomScaleNeeded covers the farthest corner", () => {
  expect(zoomScaleNeeded({ x: 100, y: 100 }, 12, { w: 1000, h: 500 })).toBeCloseTo(
    (Math.hypot(900, 400) / 10) * 1.25,
  );
});

test("thin stroke uses depth floor 4", () => {
  expect(zoomScaleNeeded({ x: 0, y: 0 }, 2, { w: 400, h: 300 })).toBeCloseTo((500 / 4) * 1.25);
});
