// AmbientGlow (UX-03, NFR-14), step 1.13 Part 3.2: a layer of very large radial gradients that
// drift slowly behind the content. A SERVER component on purpose: the movement is pure CSS, so
// there is no hook, no client code and no animation library.
//
// It is a layer and nothing else: aria-hidden, pointer-events-none, no text of its own. Put it in
// a positioned container with `overflow-hidden`, and the content after it (or in a `relative z-10`
// wrapper), so the glow stays above the background and below the content.
//
// The colors are its OWN tokens (cyan from --color-neon-cyan, pink from --accent-2) and it reads
// no --atmosphere-* value, so replacing the page background later does not touch this file. The
// mixes are low on purpose: the glow lightens the background, and light text loses contrast as
// the background gets lighter, so the strongest point is checked against fg-muted in
// ambient-glow.test.ts. A radial gradient is already soft, so nothing here is blurred: no
// filter, no backdrop-filter, no box-shadow.

import type { CSSProperties } from "react";
import { cx } from "./cx";

export type AmbientGlowProps = {
  /** fixed (default) covers the viewport; absolute fills a positioned box, as on the spike page. */
  position?: "fixed" | "absolute";
  /** Added last, so the caller's placement classes win. */
  className?: string;
};

/**
 * The three layers. Each is a `closest-side` radial gradient sized in percent of the container, so
 * it scales with whatever it is placed in and never exceeds the viewport twice. `factor` is a
 * multiple of --motion-ambient: 1, 1.6 and 2.3 mean the layers never line up, so the drift never
 * looks like one moving picture.
 */
const CYAN = "color-mix(in oklab, var(--color-neon-cyan) 10%, transparent)";
const PINK = "color-mix(in oklab, var(--accent-2) 12%, transparent)";
const CYAN_FAINT = "color-mix(in oklab, var(--color-neon-cyan) 8%, transparent)";

type Layer = {
  name: string;
  factor: number;
  style: CSSProperties;
};

const LAYERS: Layer[] = [
  {
    name: "cyan",
    factor: 1,
    style: {
      top: "-25%",
      right: "-20%",
      width: "110%",
      height: "95%",
      backgroundImage: `radial-gradient(closest-side, ${CYAN}, transparent)`,
    },
  },
  {
    name: "pink",
    factor: 1.6,
    style: {
      bottom: "-30%",
      left: "-25%",
      width: "100%",
      height: "100%",
      backgroundImage: `radial-gradient(closest-side, ${PINK}, transparent)`,
    },
  },
  {
    name: "cyan-faint",
    factor: 2.3,
    style: {
      top: "15%",
      left: "20%",
      width: "70%",
      height: "65%",
      backgroundImage: `radial-gradient(closest-side, ${CYAN_FAINT}, transparent)`,
    },
  },
];

export function AmbientGlow({ position = "fixed", className }: AmbientGlowProps) {
  return (
    <div
      aria-hidden="true"
      className={cx(
        "pointer-events-none z-0 overflow-hidden",
        position === "fixed" ? "fixed inset-0" : "absolute inset-0",
        className,
      )}
    >
      {LAYERS.map((layer) => (
        <div
          key={layer.name}
          className="ambient-drift absolute"
          // The duration multiplier travels as a custom property: the one class in globals.css
          // reads it, so three layers share one animation and still never line up.
          style={{ ...layer.style, "--ambient-factor": layer.factor } as CSSProperties}
        />
      ))}
    </div>
  );
}
