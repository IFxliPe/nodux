/**
 * Geometry of the act 3 artwork: four glass slabs, one per stage of the
 * product, each filled with its own kind of particle.
 *
 *   layer 0  raw data      drifting smoke
 *   layer 1  validated     ordered voxel stacks
 *   layer 2  metrics       particles flowing along curves
 *   layer 3  insight       columns of points rising from the glass
 *
 * Everything here is plain data (no WebGL), so it can be unit tested.
 */

import { lookAt, multiply, perspective, type Mat4 } from "./math";

/** Slab size in world units: width (x), depth (z), thickness (y), corner radius. */
export const SLAB = { w: 3.2, d: 2.1, t: 0.12, r: 0.16 } as const;
export const HALF = [SLAB.w / 2, SLAB.d / 2] as const;
export const LAYERS = 4;
/** Vertical distance between two slabs. */
export const GAP = 0.74;

/** Rest height of each slab's bottom face, bottom layer first, stack centred on 0. */
export const SLAB_Y = Array.from({ length: LAYERS }, (_, i) => (i - (LAYERS - 1) / 2) * GAP - SLAB.t / 2);

export const COLUMN_DOTS = 7;
const COLUMNS = { nx: 46, nz: 28 } as const;
const VOXELS = { nx: 24, nz: 15, maxStack: 3 } as const;
const FLOW = { lines: 34, points: 92 } as const;
const SMOKE = 1300;

/** Floats per particle: a_pos (x, z, param) then a_meta (layer, seed, k). */
export const STRIDE = 6;

/** Signed distance from (x, z) to the slab's rounded rectangle; negative inside. */
export function sdRoundRect(x: number, z: number, inset = 0): number {
  const r = SLAB.r;
  const qx = Math.abs(x) - (HALF[0] - inset) + r;
  const qz = Math.abs(z) - (HALF[1] - inset) + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - r;
}

/** Small deterministic PRNG (mulberry32), so the artwork is identical on every load. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function buildParticles(): Float32Array {
  const out: number[] = [];
  const rand = rng(20261209);
  const push = (x: number, z: number, param: number, layer: number, k: number) =>
    out.push(x, z, param, layer, rand(), k);

  // Layer 0: smoke, scattered inside the glass.
  for (let n = 0; n < SMOKE; ) {
    const x = (rand() - 0.5) * SLAB.w;
    const z = (rand() - 0.5) * SLAB.d;
    if (sdRoundRect(x, z, 0.12) > 0) continue;
    push(x, z, rand() * Math.PI * 2, 0, 0);
    n++;
  }

  // Layer 1: voxel stacks gathered in a few clusters (the validated rows).
  const blobs = Array.from({ length: 5 }, () => [(rand() - 0.5) * SLAB.w * 0.8, (rand() - 0.5) * SLAB.d * 0.7, 0.35 + rand() * 0.35]);
  const cw = (SLAB.w - 0.3) / VOXELS.nx;
  const cd = (SLAB.d - 0.3) / VOXELS.nz;
  for (let i = 0; i < VOXELS.nx; i++) {
    for (let j = 0; j < VOXELS.nz; j++) {
      const x = -HALF[0] + 0.15 + (i + 0.5) * cw;
      const z = -HALF[1] + 0.15 + (j + 0.5) * cd;
      let w = 0;
      for (const [bx, bz, br] of blobs) w += Math.exp(-((x - bx) ** 2 + (z - bz) ** 2) / (br * br));
      w += (rand() - 0.5) * 0.25;
      if (w < 0.45 || sdRoundRect(x, z, 0.1) > 0) continue;
      const stack = Math.min(VOXELS.maxStack, 1 + Math.floor((w - 0.45) * 2.2));
      for (let k = 0; k < stack; k++) push(x, z, w, 1, k);
    }
  }

  // Layer 2: particles flowing along wavy lines (the metrics).
  for (let line = 0; line < FLOW.lines; line++) {
    const zBase = (line / (FLOW.lines - 1) - 0.5) * SLAB.d * 0.62;
    for (let n = 0; n < FLOW.points; n++) push(n / FLOW.points, zBase, rand(), 2, line);
  }

  // Layer 3: columns of points (the insight rising out of the data).
  for (let i = 0; i < COLUMNS.nx; i++) {
    for (let j = 0; j < COLUMNS.nz; j++) {
      const x = (i / (COLUMNS.nx - 1) - 0.5) * (SLAB.w - 0.34);
      const z = (j / (COLUMNS.nz - 1) - 0.5) * (SLAB.d - 0.3);
      if (sdRoundRect(x, z, 0.12) > 0) continue;
      for (let k = 0; k < COLUMN_DOTS; k++) push(x, z, 0, 3, k);
    }
  }

  return new Float32Array(out);
}

/** Distance from the camera to the centre of the stack. */
export const CAMERA_DISTANCE = 15.5;

/** Camera: three-quarter view from the front left, swaying slowly, tilted by the pointer. */
export function viewProjection(aspect: number, time: number, pointer: { x: number; y: number }): Mat4 {
  const yaw = -0.3 + Math.sin(time * 0.17) * 0.06 + pointer.x * 0.12;
  const pitch = 0.5 + Math.sin(time * 0.11 + 1.3) * 0.03 - pointer.y * 0.07;
  const dist = CAMERA_DISTANCE;
  const eye = [
    Math.sin(yaw) * Math.cos(pitch) * dist,
    Math.sin(pitch) * dist,
    Math.cos(yaw) * Math.cos(pitch) * dist,
  ] as const;
  return multiply(perspective((22 * Math.PI) / 180, aspect, 0.1, 60), lookAt(eye, [0, 0.05, 0]));
}
