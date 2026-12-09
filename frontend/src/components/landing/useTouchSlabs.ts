"use client";

import { useEffect } from "react";
import type { SlabsRenderer } from "./slabs-gl/renderer";

/**
 * Touch landing: no scroll engine, so the act 3 scene is driven by visibility
 * instead. The renderer loads when the slabs get near the viewport and plays
 * only while they are on screen. Its own checks (software GL, slow frames)
 * still fall back to the poster.
 */
export function useTouchSlabs(rootRef: React.RefObject<HTMLElement | null>, enabled: boolean): void {
  useEffect(() => {
    const root = rootRef.current;
    if (!enabled || !root) return;
    const art = root.querySelector<HTMLElement>('[data-el="art"]');
    const canvas = root.querySelector<HTMLCanvasElement>('[data-el="slabs"]');
    if (!art || !canvas) return;

    let renderer: SlabsRenderer | null = null;
    let requested = false;
    let visible = false;
    let disposed = false;

    const load = () => {
      requested = true;
      import("./slabs-gl/renderer")
        .then(({ createSlabsRenderer }) => {
          if (disposed) return;
          renderer = createSlabsRenderer(canvas);
          if (visible) renderer?.play();
        })
        .catch(() => {
          // Chunk failed to load: the poster stays.
        });
    };

    // Load a screen ahead so the first frame is ready when the slabs arrive.
    const near = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting && !requested) load();
      },
      { rootMargin: "100% 0px" },
    );
    const onScreen = new IntersectionObserver(([entry]) => {
      visible = entry?.isIntersecting ?? false;
      if (visible) renderer?.play();
      else renderer?.pause();
    });
    near.observe(art);
    onScreen.observe(art);

    return () => {
      disposed = true;
      near.disconnect();
      onScreen.disconnect();
      renderer?.dispose();
    };
  }, [rootRef, enabled]);
}
