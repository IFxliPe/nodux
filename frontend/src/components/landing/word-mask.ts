/**
 * Geometry for the NODUX cut-out zoom.
 *
 * The scroll zoom flies into the deepest point of one glyph (the middle D) so that the
 * letter (and only the letter) ends up covering the whole screen. These
 * functions are pure so they can be unit tested without a canvas.
 */

export type ZoomOrigin = { x: number; y: number; depth: number };

/**
 * Finds the filled pixel (alpha > 127) farthest from any empty pixel.
 * Uses a two-pass chamfer 3-4 distance transform; pixels outside the image
 * count as empty. Coordinates are local to the image; depth is in pixels.
 */
export function findZoomOrigin(rgba: Uint8ClampedArray, w: number, h: number): ZoomOrigin {
  const big = 1e9;
  const d = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) d[i] = rgba[i * 4 + 3] > 127 ? big : 0;

  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : d[y * w + x]);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (d[i]) {
        d[i] = Math.min(d[i], at(x - 1, y) + 3, at(x - 1, y - 1) + 4, at(x, y - 1) + 3, at(x + 1, y - 1) + 4);
      }
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      if (d[i]) {
        d[i] = Math.min(d[i], at(x + 1, y) + 3, at(x + 1, y + 1) + 4, at(x, y + 1) + 3, at(x - 1, y + 1) + 4);
      }
    }
  }

  // Deepest pixel; ties (a ridge, as in a plain bar) go to the one nearest the image centre.
  let best = 0;
  let bestIndex = -1;
  let bestOff = Infinity;
  for (let i = 0; i < w * h; i++) {
    if (d[i] < best || d[i] === 0) continue;
    const off = Math.hypot((i % w) - w / 2, Math.floor(i / w) - h / 2);
    if (d[i] > best || off < bestOff) {
      best = d[i];
      bestIndex = i;
      bestOff = off;
    }
  }
  if (bestIndex < 0) return { x: w / 2, y: h / 2, depth: 0 };
  return { x: bestIndex % w, y: Math.floor(bestIndex / w), depth: best / 3 };
}

/**
 * Scale the word must reach so the stroke around `origin` covers the farthest
 * screen corner, with a 25 % margin. Thin strokes use a depth floor of 4 px;
 * the result never goes below 80.
 */
export function zoomScaleNeeded(
  origin: { x: number; y: number },
  depth: number,
  view: { w: number; h: number },
): number {
  const far = Math.hypot(Math.max(origin.x, view.w - origin.x), Math.max(origin.y, view.h - origin.y));
  return Math.max(80, (far / Math.max(4, depth - 2)) * 1.25);
}
