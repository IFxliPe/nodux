import { expect, test } from "vitest";
import { computeFrame } from "./frame";

const v = { w: 1440, h: 860 },
  c = { x: 0, y: 0 };

test("start", () => {
  const f = computeFrame(0, v, c, 120);
  expect(f.maskScale).toBe(1);
  expect(f.maskOpacity).toBe(1);
  expect(f.activeAct).toBe(0);
  expect(f.cueOpacity).toBe(1);
});

test("mask scale never shrinks through act 1", () => {
  let prev = 0;
  for (let p = 0; p <= 0.22; p += 0.005) {
    const s = computeFrame(p, v, c, 120).maskScale;
    expect(s).toBeGreaterThanOrEqual(prev);
    prev = s;
  }
});

test("mask gone and header on photo after act 1", () => {
  const f = computeFrame(0.23, v, c, 120);
  expect(f.maskOpacity).toBe(0);
  expect(f.headerOnPhoto).toBe(true);
});

test("ask visible mid act 2, slabs load but do not play yet", () => {
  const f = computeFrame(0.36, v, c, 120);
  expect(f.askVisible).toBe(true);
  expect(f.slabsShouldLoad).toBe(true);
  expect(f.slabsShouldPlay).toBe(false);
});

test("act 3 steps advance", () => {
  expect(computeFrame(0.67, v, c, 120).activeStep).toBe(0);
  expect(computeFrame(0.75, v, c, 120).activeStep).toBe(1);
  expect(computeFrame(0.81, v, c, 120).activeStep).toBe(2);
  expect(computeFrame(0.75, v, c, 120).slabsShouldPlay).toBe(true);
});

test("end", () => {
  const f = computeFrame(1, v, c, 120);
  expect(f.finalOpacity).toBe(1);
  expect(f.finalInteractive).toBe(true);
  expect(f.activeAct).toBe(3);
  expect(f.askInteractive).toBe(false);
});

test("back to top resets the ask demo", () => {
  expect(computeFrame(0.1, v, c, 120).askVisible).toBe(false);
});

test("pointer moves the photo opposite to the cursor", () => {
  expect(computeFrame(0.3, v, { x: 1, y: 0 }, 120).photoX).toBeLessThan(0);
});
