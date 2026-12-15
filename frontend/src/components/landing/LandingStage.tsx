"use client";

import Image, { getImageProps, type StaticImageData } from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { sampleHref } from "@/lib/explore/samples";
import { useLocale } from "@/lib/i18n/useLocale";
import { useTheme } from "@/lib/useTheme";
import { AskDemo } from "./AskDemo";
import { CLOUDS_DARK, CLOUDS_LIGHT } from "./assets";
import { DashPreview } from "./DashPreview";
import { ProgressDots } from "./ProgressDots";
import { Slabs } from "./Slabs";
import { useTouchSlabs } from "./useTouchSlabs";

/** The elements the scroll engine moves. Collected once after mount. */
export type StageRefs = {
  mask: HTMLCanvasElement;
  cue: HTMLElement;
  photo: HTMLElement;
  veil: HTMLElement;
  top: HTMLElement;
  ask: HTMLElement;
  answer: HTMLElement;
  engine: HTMLElement;
  art: HTMLElement;
  steps: HTMLElement;
  card1: HTMLElement;
  card2: HTMLElement;
  final: HTMLElement;
  header: HTMLElement;
  progress: HTMLElement;
  slabs: HTMLCanvasElement;
  stepItems: HTMLElement[];
  dots: HTMLElement[];
};

/** The light photo is not needed for a dark first paint: fetch it a little later. */
const LIGHT_PHOTO_DELAY_MS = 1500;

/** Width of the optimized photo used as a CSS background in static mode. */
const FILL_WIDTH = 828;

/**
 * Optimized (/_next/image) URL of a cloud photo for CSS backgrounds. 828 px is
 * the candidate the full-page <Image sizes="108vw"> picks on a typical phone,
 * so the NODUX text fill reuses that download instead of the 450 KB original
 * (it was the LCP element on phones: 4.3 s).
 */
function fillUrl(img: StaticImageData): string {
  const { props } = getImageProps({ src: img, alt: "", fill: true, sizes: "108vw" });
  const hit = props.srcSet?.split(", ").find((c) => c.endsWith(` ${FILL_WIDTH}w`));
  return hit ? hit.slice(0, hit.lastIndexOf(" ")) : props.src;
}

const CLOUDS_DARK_FILL = fillUrl(CLOUDS_DARK);
const CLOUDS_LIGHT_FILL = fillUrl(CLOUDS_LIGHT);

function collectRefs(root: HTMLElement, header: HTMLElement | null): StageRefs | null {
  const one = <T extends HTMLElement>(name: string) => root.querySelector<T>(`[data-el="${name}"]`);
  const all = (name: string) => Array.from(root.querySelectorAll<HTMLElement>(`[data-el="${name}"]`));
  const refs = {
    mask: one<HTMLCanvasElement>("mask"),
    cue: one("cue"),
    photo: one("photo"),
    veil: one("veil"),
    top: one("top"),
    ask: one("ask"),
    answer: root.querySelector<HTMLElement>(".ld-answer"),
    engine: one("engine"),
    art: one("art"),
    steps: one("steps"),
    card1: one("card1"),
    card2: one("card2"),
    final: one("final"),
    header,
    progress: root.querySelector<HTMLElement>(".ld-progress"),
    slabs: one<HTMLCanvasElement>("slabs"),
    stepItems: all("step"),
    dots: all("dot"),
  };
  // In static mode the mask canvas is not rendered and the engine never runs.
  for (const value of Object.values(refs)) if (value === null) return null;
  return refs as StageRefs;
}

type Props = {
  /** Reduced motion: every act is a normal section in the page flow. */
  isStatic: boolean;
  stageRef: React.RefObject<StageRefs | null>;
  /** Drives the typing demo in act 2. */
  askActive: boolean;
  /** Touch devices (static flow): CSS scroll-driven motion + slabs played on visibility. */
  touchMotion?: boolean;
};

export function LandingStage({ isStatic, stageRef, askActive, touchMotion = false }: Props) {
  const { t } = useLocale();
  const [theme] = useTheme();
  const rootRef = useRef<HTMLDivElement>(null);
  useTouchSlabs(rootRef, touchMotion);
  const headerRef = useRef<HTMLElement>(null);
  const [lightDue, setLightDue] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setLightDue(true), LIGHT_PHOTO_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    stageRef.current = rootRef.current ? collectRefs(rootRef.current, headerRef.current) : null;
    return () => {
      stageRef.current = null;
    };
  }, [isStatic, stageRef]);

  const showLight = lightDue || theme === "light";
  // Static mode paints the photos as CSS backgrounds (NODUX in clipped text, act 2 behind the prompt).
  const photoVars = {
    "--ld-clouds-dark": `url(${CLOUDS_DARK_FILL})`,
    "--ld-clouds-light": `url(${CLOUDS_LIGHT_FILL})`,
  } as CSSProperties;

  return (
    <div
      ref={rootRef}
      className="landing"
      data-static={isStatic ? "" : undefined}
      data-touch={touchMotion ? "" : undefined}
      style={photoVars}
    >
      <SiteHeader ref={headerRef} variant={isStatic ? "page" : "stage"} />

      <main id="main" className="ld-stage">
        <div className="ld-photo" data-el="photo" aria-hidden="true">
          <Image src={CLOUDS_DARK} alt="" fill sizes="108vw" loading="eager" fetchPriority="high" className="ld-photo-dark" />
          {showLight && <Image src={CLOUDS_LIGHT} alt="" fill sizes="108vw" className="ld-photo-light" />}
          <div className="ld-tint" />
        </div>
        <div className="ld-veil" data-el="veil" />

        {/* Act 1 · NODUX: the cover with the word cut out; CSS stacks it above the other acts. */}
        <section id="act-word" className="ld-act ld-act--word" aria-label="Nodux Studio">
          <h1 className="ld-word">NODUX</h1>
          {!isStatic && <canvas className="ld-mask" data-el="mask" aria-hidden="true" />}
          <div className="ld-cue" data-el="cue">
            <span>{t.cue.scroll}</span>
            <i aria-hidden="true" />
          </div>
        </section>

        {/* Act 2 · Sky */}
        <section id="act-ask" className="ld-act ld-act--ask" aria-labelledby="act-ask-title">
          <div className="ld-top" data-el="top">
            <h2 id="act-ask-title">{t.ask.title}</h2>
            <p>{t.ask.subtitle}</p>
          </div>
          <div className="ld-ask" data-el="ask">
            <AskDemo active={askActive} />
          </div>
        </section>

        {/* Act 3 · Layers (its grid also sits behind act 4) */}
        <section id="act-layers" className="ld-act ld-engine" data-el="engine" aria-labelledby="act-layers-title">
          <div className="ld-art" data-el="art" aria-hidden="true">
            <div className="ld-art-frame">
              <Slabs />
            </div>
          </div>

          <div className="ld-steps" data-el="steps">
            <h2 id="act-layers-title">{t.layers.title}</h2>
            <ol>
              {[
                [t.layers.uploadTitle, t.layers.uploadBody],
                [t.layers.validateTitle, t.layers.validateBody],
                [t.layers.readTitle, t.layers.readBody],
              ].map(([title, body], i) => (
                <li key={i} className="ld-step" data-el="step" data-on={isStatic || i === 0 ? "" : undefined}>
                  <span className="ld-step-n" aria-hidden="true">
                    {i + 1}
                  </span>
                  <div>
                    <b>{title}</b>
                    <span>{body}</span>
                  </div>
                </li>
              ))}
            </ol>
          </div>

          <div className="ld-cards">
            <div className="ld-card glass" data-el="card1">
              <span className="ld-card-icon" aria-hidden="true">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
                  <path d="M4 7h16M4 12h10M4 17h7" />
                  <path d="m15 16 2 2 4-4" />
                </svg>
              </span>
              <div>
                <small>{t.layers.validationCardTitle}</small>
                <p>{t.layers.validationCardBody}</p>
              </div>
            </div>
            <div className="ld-card glass" data-el="card2">
              <span className="ld-card-icon" aria-hidden="true">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
                  <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
                </svg>
              </span>
              <div>
                <small>{t.layers.metricsCardTitle}</small>
                <p>{t.layers.metricsCardBody}</p>
              </div>
            </div>
          </div>
        </section>

        {/* Act 4 · Start */}
        <section id="act-start" className="ld-act ld-act--start" aria-labelledby="act-start-title">
          <div className="ld-final" data-el="final">
            {touchMotion && <DashPreview />}
            <h2 id="act-start-title">{t.start.title}</h2>
            <p>{t.start.body}</p>
            <div className="ld-final-actions">
              <Link href={sampleHref("survey")} className="ld-btn ld-btn--primary">
                {t.start.upload}
              </Link>
              <Link href="/upload" className="ld-btn ld-btn--secondary">
                {t.start.example}
              </Link>
            </div>
            <dl className="ld-stats">
              {[
                [t.start.inventedValue, t.start.inventedLabel],
                [t.start.checkedValue, t.start.checkedLabel],
                [t.start.languagesValue, t.start.languagesLabel],
              ].map(([value, label]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <ProgressDots />
      </main>
    </div>
  );
}
