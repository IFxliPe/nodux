/**
 * Act 3 artwork: four glass slabs stacked like the layers of the product
 * (raw rows, validated rows, metrics, insight). Drawn in SVG, coloured by the
 * theme tokens in landing.css, so it needs no media file and works in both
 * themes. The slabs float only while the parent `.ld-art` has `data-play`
 * (set by the scroll engine when act 3 is on screen).
 *
 * Each slab is its own <svg> and the animation moves that element: a
 * transform on an HTML-level box is composited, while an animation inside
 * one SVG would repaint the whole masked drawing on every frame.
 *
 * Each face is drawn as a flat square (0..S) and projected to isometric with
 * one matrix; the two visible sides are drawn in screen space.
 */

const S = 112; // side of the flat square, in SVG units
const T = 8; // slab thickness
const ISO = `matrix(0.866 0.5 -0.866 0.5 0 0)`;
const HW = S * 0.866; // half width of the projected face
const H = S; // height of the projected face (0.5 + 0.5)

// Top of each slab, bottom layer first, centred in a 400 x 400 box.
const TOPS = [218, 166, 114, 62];

function Sides() {
  return (
    <>
      <polygon className="ld-slab-side" points={`${-HW},${H / 2} 0,${H} 0,${H + T} ${-HW},${H / 2 + T}`} />
      <polygon className="ld-slab-side ld-slab-side--r" points={`0,${H} ${HW},${H / 2} ${HW},${H / 2 + T} 0,${H + T}`} />
    </>
  );
}

function Dots() {
  const out = [];
  for (let r = 0; r < 6; r++) {
    for (let c = 0; c < 6; c++) {
      out.push(<circle key={`${r}-${c}`} cx={16 + c * 16} cy={16 + r * 16} r={2.2} opacity={(r * 7 + c * 3) % 5 === 0 ? 0.35 : 0.9} />);
    }
  }
  return <g className="ld-slab-mark">{out}</g>;
}

function Rows() {
  return (
    <g className="ld-slab-line">
      {[20, 38, 56, 74, 92].map((y, i) => (
        <line key={y} x1={16} y1={y} x2={i === 2 ? 70 : 96} y2={y} />
      ))}
    </g>
  );
}

function Bars() {
  return (
    <g className="ld-slab-mark">
      {[62, 84, 44, 90, 70].map((w, i) => (
        <rect key={i} x={14} y={14 + i * 18} width={w} height={9} rx={2} />
      ))}
    </g>
  );
}

function Trend() {
  return (
    <g>
      <polyline className="ld-slab-line ld-slab-trend" points="14,92 34,78 50,84 68,56 84,62 98,26" />
      <circle className="ld-slab-dot" cx={98} cy={26} r={5} />
    </g>
  );
}

const CONTENT = [Dots, Rows, Bars, Trend];

export function Slabs() {
  return (
    <div className="ld-slabs" aria-hidden="true">
      {TOPS.map((top, i) => {
        const Content = CONTENT[i];
        return (
          <svg key={top} className="ld-slab" viewBox="0 0 400 400" focusable="false" style={{ animationDelay: `${-i * 0.9}s` }}>
            {i === 0 && (
              <defs>
                <linearGradient id="ld-slab-face" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0" className="ld-slab-stop-a" />
                  <stop offset="1" className="ld-slab-stop-b" />
                </linearGradient>
              </defs>
            )}
            <g transform={`translate(200 ${top})`}>
              <Sides />
              <g transform={ISO}>
                <rect className="ld-slab-face" width={S} height={S} rx={6} />
                <Content />
              </g>
            </g>
          </svg>
        );
      })}
    </div>
  );
}
