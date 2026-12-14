/**
 * The landing's scroll choreography as a pure function: scroll progress,
 * viewport, smoothed pointer and mask zoom in; every layer's state out.
 * Every range and formula is the approved mockup's `frame()`
 * (docs/superpowers/specs/2026-12-04-landing-sky-layers-mockup.html, lines 317-371).
 * Positions are in CSS pixels, angles in degrees.
 */
import { clamp, easeInOut, easeOut, lerp, range } from "@/lib/motion";

export type FrameState = {
  // Act 1 · fly through the D
  maskScale: number;
  maskOpacity: number;
  cueOpacity: number;
  // Act 2 · clouds and the question
  photoX: number;
  photoY: number;
  photoScale: number;
  veilOpacity: number;
  topOpacity: number;
  topY: number;
  askOpacity: number;
  askY: number;
  askScale: number;
  askInteractive: boolean;
  /** The prompt is fully in: start typing. */
  askVisible: boolean;
  /** The prompt is (almost) gone: reset the typing demo. */
  askReset: boolean;
  // Act 3 · the engine
  engineOpacity: number;
  /** Offset from the centred position. */
  artX: number;
  artY: number;
  artScale: number;
  artRotate: number;
  stepsOpacity: number;
  /** Offset from the vertically centred position. */
  stepsY: number;
  activeStep: 0 | 1 | 2;
  cardsOpacity: number;
  card1X: number;
  card1Y: number;
  card2X: number;
  card2Y: number;
  tiltX: number;
  tiltY: number;
  // Act 4 · start
  finalOpacity: number;
  finalY: number;
  finalInteractive: boolean;
  // Chrome and media
  headerOnPhoto: boolean;
  activeAct: 0 | 1 | 2 | 3;
  // The act 3 WebGL slabs: fetched when act 2 is under way, animated only
  // while act 3 is on screen.
  slabsShouldLoad: boolean;
  slabsShouldPlay: boolean;
};

/** Middle of each act's p range: where a nav link or the focus lands. */
export const ACT_ANCHORS = {
  "act-word": 0,
  "act-ask": 0.38,
  "act-layers": 0.75,
  "act-start": 1,
} as const;

export function computeFrame(
  p: number,
  view: { w: number; h: number },
  pointer: { x: number; y: number },
  zoomNeed: number,
): FrameState {
  p = clamp(p);
  const { x: sx, y: sy } = pointer;

  // Act 1: zoom the cut-out word into the D, then drop the cover.
  const z = range(p, 0.01, 0.22);
  const cover = 1 - range(p, 0.205, 0.225);

  // Act 2: clouds, headline and the prompt that sinks into the engine.
  const dive = easeInOut(range(p, 0.5, 0.62));
  const t = range(p, 0.18, 0.28);
  const tOut = range(p, 0.46, 0.54);
  const a = range(p, 0.25, 0.34);
  const sink = easeInOut(range(p, 0.48, 0.6));

  // Act 3: the engine, the slabs, the steps and the cards.
  const en = range(p, 0.56, 0.64);
  const artIn = easeOut(range(p, 0.56, 0.68));
  const toCentre = easeInOut(range(p, 0.84, 0.94));
  const st = range(p, 0.62, 0.7);
  const stOut = range(p, 0.82, 0.88);
  const g = range(p, 0.64, 0.72) * (1 - stOut);

  // Act 4.
  const f = range(p, 0.88, 0.96);

  return {
    maskScale: 1 + Math.pow(z, 2.4) * zoomNeed,
    maskOpacity: cover,
    cueOpacity: 1 - range(p, 0, 0.04),

    photoX: -sx * 16,
    photoY: -sy * 10,
    photoScale: 1.3 - easeOut(z) * 0.26 + dive * 0.6,
    veilOpacity: range(p, 0.54, 0.62),
    topOpacity: t * (1 - tOut),
    topY: (1 - t) * 30 - tOut * 90,
    askOpacity: a * (1 - range(p, 0.56, 0.62)),
    askY: (1 - a) * 40 + sink * view.h * 0.12,
    askScale: 1 - sink * 0.35,
    askInteractive: a > 0.5 && sink < 0.5,
    askVisible: a > 0.9,
    askReset: a < 0.1,

    engineOpacity: en,
    artX: lerp(view.w * 0.12, 0, toCentre) - sx * 14,
    artY: lerp(0, -view.h * 0.26, toCentre) - sy * 10,
    artScale: lerp(0.55 + artIn * 0.45, 0.5, toCentre),
    artRotate: (1 - artIn) * 8,
    stepsOpacity: st * (1 - stOut),
    stepsY: (1 - st) * 40 - stOut * 60,
    activeStep: Math.min(2, Math.floor(range(p, 0.66, 0.82) * 3)) as 0 | 1 | 2,
    cardsOpacity: g,
    card1X: -sx * 22,
    card1Y: -sy * 16 + (1 - g) * 40,
    card2X: -sx * 34,
    card2Y: -sy * 24 + (1 - g) * 60,
    tiltX: -sy * 5,
    tiltY: sx * 5,

    finalOpacity: f,
    finalY: (1 - f) * 40,
    finalInteractive: f > 0.5,

    headerOnPhoto: cover < 0.5 && en < 0.5,
    activeAct: p < 0.16 ? 0 : p < 0.5 ? 1 : p < 0.86 ? 2 : 3,
    slabsShouldLoad: p > 0.3,
    slabsShouldPlay: en > 0,
  };
}
