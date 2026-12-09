/**
 * Act 3 artwork: four glass slabs, one per stage of the product (raw data,
 * validated rows, metrics, insight). Our own WebGL2 scene (slabs-gl/), loaded
 * by the scroll engine when act 3 gets close. Until its first frame, and
 * whenever WebGL2 is missing or motion is reduced, the canvas stays
 * transparent and the poster (a still of the same scene) shows instead.
 */
import Image from "next/image";
import poster from "../../../public/landing/slabs-poster.jpg";

export function Slabs() {
  return (
    <>
      <Image className="ld-slabs-poster" src={poster} alt="" sizes="(max-width: 768px) 90vw, 58vw" loading="lazy" />
      <canvas className="ld-slabs-canvas" data-el="slabs" aria-hidden="true" />
    </>
  );
}
