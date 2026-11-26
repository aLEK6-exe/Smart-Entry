// SalesChart (UI redesign, RPT-05): entries sold per day as an area chart, hand-written SVG, no
// charting dependency. Server component: no script, no animation. The picture is described in
// words (summary) for assistive tech, and the caption names the first and last day. With no
// points it says so instead of drawing an empty box. The color is the accent, through
// currentColor, so no color value is written here.

import { areaPath, chartPoints, linePath } from "@/lib/chart-geometry";
import { cx } from "./cx";

const WIDTH = 600;
const HEIGHT = 200;
const PADDING = 12;
/** More days than this and the dots crowd the line, so only the line is drawn. */
const MAX_DOTS = 14;

export type SalesChartPoint = { label: string; value: number };

export type SalesChartProps = {
  /** What the chart shows, in a sentence, for assistive tech. */
  summary: string;
  points: readonly SalesChartPoint[];
  emptyText: string;
  className?: string;
};

export function SalesChart({ summary, points, emptyText, className }: SalesChartProps) {
  if (points.length === 0) {
    return <p className={cx("font-body text-sm text-fg-muted", className)}>{emptyText}</p>;
  }
  const coords = chartPoints(
    points.map((point) => point.value),
    WIDTH,
    HEIGHT,
    PADDING,
  );
  const baseline = HEIGHT - PADDING;
  const first = points[0];
  const last = points[points.length - 1];
  return (
    <figure className={cx("flex flex-col gap-2", className)}>
      <svg role="img" aria-label={summary} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="h-auto w-full text-accent">
        <path d={areaPath(coords, baseline)} fill="currentColor" fillOpacity="0.15" />
        <path
          d={linePath(coords)}
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {coords.length <= MAX_DOTS
          ? coords.map((point) => (
              <circle key={`${point.x}-${point.y}`} cx={point.x} cy={point.y} r="5" fill="currentColor" />
            ))
          : null}
      </svg>
      <figcaption className="flex justify-between gap-4 font-body text-xs text-fg-muted">
        <span>{first?.label}</span>
        {points.length > 1 ? <span>{last?.label}</span> : null}
      </figcaption>
    </figure>
  );
}
