"use client";

import { useRef, useState } from "react";
import { useIsTouchDevice, usePrefersReducedMotion } from "@/lib/usePrefersReducedMotion";
import { LandingStage, type StageRefs } from "./LandingStage";
import { useScrollEngine } from "./useScrollEngine";
import "./landing.css";

/**
 * The home page: four acts on one pinned stage, driven by scroll.
 * With reduced motion, and on touch devices, the acts are plain sections and
 * the engine stays off: phones scroll on the compositor thread, so layers moved
 * from a JS scroll listener always trail the finger by a frame and feel laggy.
 */
export function Landing() {
  const stageRef = useRef<StageRefs | null>(null);
  const reduced = usePrefersReducedMotion();
  const touch = useIsTouchDevice();
  const isStatic = reduced || touch;
  const [askActive, setAskActive] = useState(false);
  useScrollEngine(stageRef, !isStatic, setAskActive);
  return (
    <LandingStage
      isStatic={isStatic}
      stageRef={stageRef}
      askActive={isStatic || askActive}
      touchMotion={touch && !reduced}
    />
  );
}
