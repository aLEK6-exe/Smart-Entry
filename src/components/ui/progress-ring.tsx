// ProgressRing (UI redesign, RPT-08): a dial that fills with a fraction, with the formatted
// value in its middle. Hand-written SVG, server component, no animation. The caller formats the
// value (a percentage reads differently per language) and describes the dial in words (label).
// Colors come through currentColor from token classes.

import { dialDash } from "@/lib/chart-geometry";
import { cx } from "./cx";

const SIZE = 120;
const RADIUS = 52;
const STROKE = 10;

export type ProgressRingProps = {
  /** 0 to 1. Anything outside is clamped. */
  fraction: number;
  /** The value as text, already formatted: "68%". */
  valueText: string;
  /** What the dial shows, in a sentence, for assistive tech. */
  label: string;
  className?: string;
};

export function ProgressRing({ fraction, valueText, label, className }: ProgressRingProps) {
  const { circumference, filled } = dialDash(fraction, RADIUS);
  const center = SIZE / 2;
  return (
    <div role="img" aria-label={label} className={cx("relative size-28 shrink-0", className)}>
      <svg aria-hidden="true" viewBox={`0 0 ${SIZE} ${SIZE}`} className="size-full -rotate-90">
        <circle cx={center} cy={center} r={RADIUS} fill="none" stroke="currentColor" strokeWidth={STROKE} className="text-line" />
        {filled > 0 ? (
          <circle
            cx={center}
            cy={center}
            r={RADIUS}
            fill="none"
            stroke="currentColor"
            strokeWidth={STROKE}
            strokeLinecap="round"
            strokeDasharray={`${filled} ${circumference}`}
            className="text-accent"
          />
        ) : null}
      </svg>
      <span className="absolute inset-0 flex items-center justify-center font-display text-xl font-bold tabular-nums text-fg">
        {valueText}
      </span>
    </div>
  );
}
