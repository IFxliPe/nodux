"use client";

import { useEffect } from "react";
import { clamp } from "@/lib/motion";
import { ACT_ANCHORS, computeFrame, type FrameState } from "./frame";
import type { StageRefs } from "./LandingStage";
import { findZoomOrigin, zoomScaleNeeded } from "./word-mask";
import type { SlabsRenderer } from "./slabs-gl/renderer";

/** Pointer smoothing per frame (mockup: 0.08). */
const SMOOTHING = 0.08;
const WORD = "NODUX";
/** The zoom flies into this letter: the D in the middle, whose stem is the thickest stroke. */
const ZOOM_INDEX = 2;

type Geometry = {
  w: number;
  h: number;
  maxScroll: number;
  fontSize: number;
  baseline: number;
  originX: number;
  originY: number;
  need: number;
  dpr: number;
  family: string;
};

function readFamily(): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue("--font-big-shoulders").trim();
  return value || '"Arial Narrow", sans-serif';
}

function readBackground(): string {
  return getComputedStyle(document.documentElement).getPropertyValue("--bg").trim() || "#0d0c11";
}

/**
 * Renders NODUX offscreen at the mask's size, finds the deepest point of the zoom letter (D)
 * and the zoom needed for that stroke to cover the screen.
 */
function measure(mask: HTMLCanvasElement): Geometry {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const family = readFamily();
  const fontSize = Math.min(w * 0.27, h * 0.6);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  mask.width = Math.round(w * dpr);
  mask.height = Math.round(h * dpr);

  const geometry: Geometry = {
    w,
    h,
    maxScroll: Math.max(1, document.documentElement.scrollHeight - h),
    fontSize,
    baseline: h / 2,
    originX: w / 2,
    originY: h / 2,
    need: 80,
    dpr,
    family,
  };

  const scratch = document.createElement("canvas");
  scratch.width = w;
  scratch.height = h;
  const g = scratch.getContext("2d", { willReadFrequently: true });
  if (!g) return geometry;
  g.font = `900 ${fontSize}px ${family}`;
  g.textAlign = "center";
  g.textBaseline = "alphabetic";
  const metrics = g.measureText(WORD);
  const ascent = metrics.actualBoundingBoxAscent;
  const baseline = h / 2 + (ascent - metrics.actualBoundingBoxDescent) / 2;
  g.fillText(WORD, w / 2, baseline);
  geometry.baseline = baseline;

  // The zoom letter box starts after the letters before it.
  const left = w / 2 - metrics.width / 2;
  const x0 = Math.max(0, Math.round(left + g.measureText(WORD.slice(0, ZOOM_INDEX)).width));
  const y0 = Math.max(0, Math.round(baseline - ascent));
  const boxW = Math.min(w - x0, Math.round(g.measureText(WORD[ZOOM_INDEX]).width));
  const boxH = Math.min(h - y0, Math.round(ascent));
  if (boxW < 1 || boxH < 1) return geometry;

  const origin = findZoomOrigin(g.getImageData(x0, y0, boxW, boxH).data, boxW, boxH);
  geometry.originX = x0 + origin.x;
  geometry.originY = y0 + origin.y;
  geometry.need = zoomScaleNeeded({ x: geometry.originX, y: geometry.originY }, origin.depth, { w, h });
  return geometry;
}

function drawMask(mask: HTMLCanvasElement, geo: Geometry, scale: number, background: string): void {
  const c = mask.getContext("2d");
  if (!c) return;
  c.setTransform(geo.dpr, 0, 0, geo.dpr, 0, 0);
  c.globalCompositeOperation = "source-over";
  c.clearRect(0, 0, geo.w, geo.h);
  c.fillStyle = background;
  c.fillRect(0, 0, geo.w, geo.h);
  c.globalCompositeOperation = "destination-out";
  c.translate(geo.originX, geo.originY);
  c.scale(scale, scale);
  c.translate(-geo.originX, -geo.originY);
  c.font = `900 ${geo.fontSize}px ${geo.family}`;
  c.textAlign = "center";
  c.textBaseline = "alphabetic";
  c.fillText(WORD, geo.w / 2, geo.baseline);
}

type StyleProp = "opacity" | "transform" | "visibility" | "pointerEvents";
type PutStyle = (el: HTMLElement, prop: StyleProp, value: string) => void;

/** A style writer that skips values already written (one cache per engine run). */
function createStyleWriter(): PutStyle {
  const written = new WeakMap<HTMLElement, Partial<Record<StyleProp, string>>>();
  return (el, prop, value) => {
    let last = written.get(el);
    if (!last) written.set(el, (last = {}));
    if (last[prop] === value) return;
    last[prop] = value;
    el.style[prop] = value;
  };
}

function toggle(el: HTMLElement, attr: string, on: boolean): void {
  if (on) el.setAttribute(attr, "");
  else el.removeAttribute(attr);
}

/**
 * Maps one frame onto the stage. Writes only transform, opacity, visibility and pointer-events.
 * The prompt and the final actions are never `visibility: hidden`: they must stay reachable
 * by Tab (focusing them scrolls their act into view, see onFocus).
 */
function apply(r: StageRefs, f: FrameState, put: PutStyle): void {
  put(r.cue, "opacity", String(f.cueOpacity));
  put(r.mask, "opacity", String(f.maskOpacity));
  put(r.mask, "visibility", f.maskOpacity <= 0 ? "hidden" : "visible");

  put(r.photo, "transform", `translate3d(${f.photoX}px,${f.photoY}px,0) scale(${f.photoScale})`);
  put(r.veil, "opacity", String(f.veilOpacity));
  put(r.top, "opacity", String(f.topOpacity));
  put(r.top, "transform", `translate3d(0,${f.topY}px,0)`);
  put(r.ask, "opacity", String(f.askOpacity));
  put(r.ask, "transform", `translate3d(-50%,${f.askY}px,0) scale(${f.askScale})`);
  put(r.ask, "pointerEvents", f.askInteractive ? "auto" : "none");

  put(r.engine, "opacity", String(f.engineOpacity));
  put(r.engine, "visibility", f.engineOpacity > 0 ? "visible" : "hidden");
  put(r.art, "transform", `translate3d(calc(-50% + ${f.artX}px),calc(-50% + ${f.artY}px),0) scale(${f.artScale}) rotate(${f.artRotate}deg)`);
  put(r.steps, "opacity", String(f.stepsOpacity));
  put(r.steps, "transform", `translate3d(0,calc(-50% + ${f.stepsY}px),0)`);
  r.stepItems.forEach((item, i) => toggle(item, "data-on", i === f.activeStep));
  const tilt = `perspective(800px) rotateY(${f.tiltY}deg) rotateX(${f.tiltX}deg)`;
  put(r.card1, "opacity", String(f.cardsOpacity));
  put(r.card2, "opacity", String(f.cardsOpacity));
  put(r.card1, "transform", `translate3d(${f.card1X}px,${f.card1Y}px,0) ${tilt}`);
  put(r.card2, "transform", `translate3d(${f.card2X}px,${f.card2Y}px,0) ${tilt}`);

  put(r.final, "opacity", String(f.finalOpacity));
  put(r.final, "transform", `translate3d(0,${f.finalY}px,0)`);
  put(r.final, "pointerEvents", f.finalInteractive ? "auto" : "none");

  toggle(r.header, "data-onphoto", f.headerOnPhoto);
  r.dots.forEach((dot, i) => toggle(dot, "data-on", i === f.activeAct));
}

/**
 * Drives the landing from scroll and pointer: one requestAnimationFrame that
 * runs only when something changed (scroll, pointer, size, theme). Does
 * nothing when `enabled` is false (reduced motion: the page is static).
 * `onAskChange` reports when the typing demo should start or reset.
 */
export function useScrollEngine(
  refs: React.RefObject<StageRefs | null>,
  enabled: boolean,
  onAskChange: (active: boolean) => void,
): void {
  useEffect(() => {
    const r = refs.current;
    if (!enabled || !r) return;

    const root = document.documentElement;
    const pointer = { nx: 0, ny: 0, sx: 0, sy: 0 };
    const put = createStyleWriter();
    let geo = measure(r.mask);
    let background = readBackground();
    let lastMaskScale = -1;
    let rafId = 0;
    let fontReady = false;
    let askActive = false;
    let slabs: SlabsRenderer | null = null;
    let slabsRequested = false;
    let slabsPlaying = false;
    let disposed = false;

    const render = () => {
      const p = clamp(window.scrollY / geo.maxScroll);
      const f = computeFrame(p, geo, { x: pointer.sx, y: pointer.sy }, geo.need);
      apply(r, f, put);

      if (fontReady && f.maskOpacity > 0 && f.maskScale !== lastMaskScale) {
        drawMask(r.mask, geo, f.maskScale, background);
        lastMaskScale = f.maskScale;
      }

      if (f.askVisible && !askActive) {
        askActive = true;
        onAskChange(true);
      } else if (f.askReset && askActive) {
        askActive = false;
        onAskChange(false);
      }

      if (f.slabsShouldLoad && !slabsRequested) {
        slabsRequested = true;
        // Lets the poster load (it stays display:none until now).
        r.art.setAttribute("data-load", "");
        import("./slabs-gl/renderer")
          .then(({ createSlabsRenderer }) => {
            if (disposed) return;
            slabs = createSlabsRenderer(r.slabs);
            slabs?.setPointer(pointer.sx, pointer.sy);
            if (slabsPlaying) slabs?.play();
          })
          .catch(() => {
            // Chunk failed to load: the poster stays.
          });
      }
      if (f.slabsShouldPlay !== slabsPlaying) {
        slabsPlaying = f.slabsShouldPlay;
        if (slabsPlaying) slabs?.play();
        else slabs?.pause();
      }
    };

    const tick = () => {
      rafId = 0;
      const dx = pointer.nx - pointer.sx;
      const dy = pointer.ny - pointer.sy;
      const moving = Math.abs(dx) > 0.001 || Math.abs(dy) > 0.001;
      if (moving) {
        pointer.sx += dx * SMOOTHING;
        pointer.sy += dy * SMOOTHING;
        slabs?.setPointer(pointer.sx, pointer.sy);
      }
      render();
      if (moving) schedule();
    };

    const schedule = () => {
      if (!rafId && !disposed) rafId = requestAnimationFrame(tick);
    };

    const remeasure = () => {
      geo = measure(r.mask);
      background = readBackground();
      lastMaskScale = -1;
      schedule();
    };

    // On phones the address bar shows/hides while scrolling and fires resize
    // many times; measuring (canvas realloc + pixel readback) mid-scroll
    // stutters. Wait until the viewport settles.
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    const onResize = () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(remeasure, 150);
    };

    const onPointer = (e: PointerEvent) => {
      // Parallax follows a mouse or pen only: a finger moving to scroll is not aiming.
      if (e.pointerType === "touch") return;
      pointer.nx = (e.clientX / geo.w) * 2 - 1;
      pointer.ny = (e.clientY / geo.h) * 2 - 1;
      schedule();
    };

    const scrollToAct = (id: string, behavior: ScrollBehavior) => {
      const at = ACT_ANCHORS[id as keyof typeof ACT_ANCHORS];
      if (at === undefined) return false;
      window.scrollTo({ top: at * geo.maxScroll, behavior });
      return true;
    };

    // Nav links (#act-*) land where their act is fully shown.
    const onClick = (e: MouseEvent) => {
      const link = (e.target as Element | null)?.closest?.("a[href]");
      if (!(link instanceof HTMLAnchorElement)) return;
      const url = new URL(link.href);
      if (url.pathname !== window.location.pathname || !url.hash) return;
      if (scrollToAct(url.hash.slice(1), "smooth")) {
        e.preventDefault();
        history.replaceState(null, "", url.hash);
      }
    };

    // Keyboard focus inside a hidden act brings that act on screen.
    const onFocus = (e: FocusEvent) => {
      const act = (e.target as Element | null)?.closest?.(".ld-act");
      if (!act || act.id === "act-word") return;
      const p = clamp(window.scrollY / geo.maxScroll);
      const current = computeFrame(p, geo, { x: 0, y: 0 }, geo.need).activeAct;
      const wanted = Object.keys(ACT_ANCHORS).indexOf(act.id);
      if (wanted !== current) scrollToAct(act.id, "instant");
    };

    // Theme switch: redraw the cover in the new page colour before the next paint.
    const themeObserver = new MutationObserver(() => {
      background = readBackground();
      lastMaskScale = -1;
      render();
    });
    themeObserver.observe(root, { attributes: true, attributeFilter: ["data-theme"] });

    // The cover needs the real font: until it is drawn, the photo stays hidden.
    const fontSpec = `900 100px ${geo.family}`;
    const onFont = () => {
      if (disposed) return;
      fontReady = true;
      r.photo.style.visibility = "visible";
      remeasure();
    };
    document.fonts.load(fontSpec, WORD).then(onFont, onFont);
    document.fonts.addEventListener("loadingdone", remeasure);

    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", onResize);
    window.addEventListener("pointermove", onPointer, { passive: true });
    document.addEventListener("click", onClick);
    document.addEventListener("focusin", onFocus);

    if (window.location.hash) scrollToAct(window.location.hash.slice(1), "instant");
    schedule();

    return () => {
      disposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      themeObserver.disconnect();
      document.fonts.removeEventListener("loadingdone", remeasure);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", onResize);
      clearTimeout(resizeTimer);
      window.removeEventListener("pointermove", onPointer);
      document.removeEventListener("click", onClick);
      document.removeEventListener("focusin", onFocus);
      slabs?.dispose();
      r.art.removeAttribute("data-load");
      // Leave no inline state behind (reduced motion can switch on mid-visit).
      for (const el of [r.cue, r.mask, r.photo, r.veil, r.top, r.ask, r.engine, r.art, r.steps, r.card1, r.card2, r.final]) {
        el.removeAttribute("style");
      }
      r.header.removeAttribute("data-onphoto");
    };
  }, [refs, enabled, onAskChange]);
}
