/** Visitor asked the system for less motion. */
export const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
/** Phones and tablets: no hover, finger as pointer. */
export const TOUCH_QUERY = "(hover: none) and (pointer: coarse)";

/**
 * Runs before first paint (inline in <head>). It marks <html> with the landing
 * mode so the CSS lays the page out right from the first frame:
 * - data-ld-static: reduced motion or touch, the acts are plain sections;
 * - data-ld-touch: touch without reduced motion, CSS scroll-driven motion.
 * React computes the same flags only after hydration; waiting for it made the
 * whole first screen jump on phones (CLS 1). It also follows live changes.
 */
export const LANDING_MODE_SCRIPT = `(function(){var d=document.documentElement;if(!window.matchMedia)return;var r=matchMedia(${JSON.stringify(
  REDUCED_MOTION_QUERY,
)}),t=matchMedia(${JSON.stringify(
  TOUCH_QUERY,
)});function u(){d.toggleAttribute("data-ld-static",r.matches||t.matches);d.toggleAttribute("data-ld-touch",t.matches&&!r.matches)}u();try{r.addEventListener("change",u);t.addEventListener("change",u)}catch(e){}})();`;
