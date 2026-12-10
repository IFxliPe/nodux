"use client";

/** The living headline (the page's one bold element) and the summary. */
export function Headline({ headline, summary }: { headline: string; summary: string[] }) {
  return (
    <div className="dv-story" aria-live="polite">
      <p className="dv-headline">
        <span key={headline} className="dv-headline__swap">
          {headline}
        </span>
      </p>
      {summary.length > 0 && (
        <p className="dv-summary">
          {summary.map((s) => (/[.!?]$/.test(s) ? s : `${s}.`)).join(" ")}
        </p>
      )}
    </div>
  );
}
