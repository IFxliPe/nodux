import { useId } from "react";

type Props = {
  /** Width and height in CSS pixels. */
  size?: number;
  /** Accessible name. Without it the logo is decorative (next to the visible name). */
  title?: string;
};

/**
 * Nodux Studio mark, "Eslabón": two interlocked rings, the knot where data is
 * tied together. Each ring hides a short arc where the other passes over it,
 * with SVG masks instead of a background-coloured halo, so the logo reads the
 * same on a photo, in the light theme and in the dark theme.
 * Static twin for the favicon: `src/app/icon.svg` (keep the geometry in sync).
 */
export function NoduxLogo({ size = 28, title }: Props) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const grad = `nodux-g-${uid}`;
  const overLeft = `nodux-a-${uid}`;
  const overRight = `nodux-b-${uid}`;
  const a11y = title ? { role: "img" } : { "aria-hidden": true as const };

  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none" {...a11y}>
      {title ? <title>{title}</title> : null}
      <defs>
        <linearGradient id={grad} x1="6" y1="12" x2="42" y2="36" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#8b7bff" />
          <stop offset="1" stopColor="#5b3fd6" />
        </linearGradient>
        {/* Left ring: gap at the top crossing, where the right ring passes over. */}
        <mask id={overLeft} maskUnits="userSpaceOnUse" x="0" y="0" width="48" height="48">
          <rect width="48" height="48" fill="#fff" />
          <path d="M20.99 17.69 A11 11 0 0 1 28.09 13.17" stroke="#000" strokeWidth="9" />
        </mask>
        {/* Right ring: gap at the bottom crossing, where the left ring passes over. */}
        <mask id={overRight} maskUnits="userSpaceOnUse" x="0" y="0" width="48" height="48">
          <rect width="48" height="48" fill="#fff" />
          <path d="M27.01 30.31 A11 11 0 0 1 19.91 34.83" stroke="#000" strokeWidth="9" />
        </mask>
      </defs>
      <circle cx="18" cy="24" r="11" stroke={`url(#${grad})`} strokeWidth="4.5" mask={`url(#${overLeft})`} />
      <circle cx="30" cy="24" r="11" stroke={`url(#${grad})`} strokeWidth="4.5" mask={`url(#${overRight})`} />
    </svg>
  );
}
