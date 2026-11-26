// The arithmetic of the two charts (UI redesign): numbers in, SVG coordinates out. Pure, so the
// components stay markup and the numbers are easy to test. Coordinates are rounded to two
// decimals to keep the markup short and stable.

export type ChartPoint = { x: number; y: number };

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * One point per value, left to right across a width by height box with `padding` on every side.
 * The largest value touches the top of the inner box and 0 sits on its bottom. A single value is
 * centered. All zeros stay on the bottom (the scale never divides by zero).
 */
export function chartPoints(
  values: readonly number[],
  width: number,
  height: number,
  padding: number,
): ChartPoint[] {
  const peak = Math.max(1, ...values);
  const innerWidth = width - padding * 2;
  const innerHeight = height - padding * 2;
  return values.map((value, index) => ({
    x: round(values.length === 1 ? width / 2 : padding + (innerWidth * index) / (values.length - 1)),
    y: round(height - padding - (Math.max(0, value) / peak) * innerHeight),
  }));
}

/** An SVG path through the points: "M0 50 L50 25 L100 0". Empty for no points. */
export function linePath(points: readonly ChartPoint[]): string {
  return points.map((point, index) => `${index === 0 ? "M" : "L"}${point.x} ${point.y}`).join(" ");
}

/** The line, closed down to `baseline`: the filled area under it. Empty for no points. */
export function areaPath(points: readonly ChartPoint[], baseline: number): string {
  const first = points[0];
  const last = points[points.length - 1];
  if (first === undefined || last === undefined) return "";
  return `${linePath(points)} L${last.x} ${baseline} L${first.x} ${baseline} Z`;
}

/** A fraction kept between 0 and 1. Anything that is not a finite number is 0. */
export function clampFraction(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

/** For a dial of `radius`: the length of the whole circle and of the part to fill. */
export function dialDash(fraction: number, radius: number): { circumference: number; filled: number } {
  const circumference = round(2 * Math.PI * radius);
  return { circumference, filled: round(circumference * clampFraction(fraction)) };
}
