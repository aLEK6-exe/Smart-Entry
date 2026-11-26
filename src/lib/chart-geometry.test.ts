import { describe, expect, it } from "vitest";
import { areaPath, chartPoints, clampFraction, dialDash, linePath } from "./chart-geometry";

describe("chartPoints", () => {
  it("spreads the values across the width and puts the largest at the top", () => {
    expect(chartPoints([0, 5, 10], 100, 50, 0)).toEqual([
      { x: 0, y: 50 },
      { x: 50, y: 25 },
      { x: 100, y: 0 },
    ]);
  });

  it("keeps the padding on every side", () => {
    expect(chartPoints([0, 10], 100, 50, 10)).toEqual([
      { x: 10, y: 40 },
      { x: 90, y: 10 },
    ]);
  });

  it("centers a single value, and returns nothing for no values", () => {
    expect(chartPoints([7], 100, 50, 0)).toEqual([{ x: 50, y: 0 }]);
    expect(chartPoints([], 100, 50, 0)).toEqual([]);
  });

  it("draws all zeros on the baseline instead of dividing by zero", () => {
    expect(chartPoints([0, 0], 100, 50, 0)).toEqual([
      { x: 0, y: 50 },
      { x: 100, y: 50 },
    ]);
  });
});

describe("paths", () => {
  const points = [
    { x: 0, y: 50 },
    { x: 50, y: 25 },
    { x: 100, y: 0 },
  ];

  it("linePath moves to the first point and draws to the rest", () => {
    expect(linePath(points)).toBe("M0 50 L50 25 L100 0");
    expect(linePath([])).toBe("");
  });

  it("areaPath closes the line down to the baseline", () => {
    expect(areaPath(points, 50)).toBe("M0 50 L50 25 L100 0 L100 50 L0 50 Z");
    expect(areaPath([], 50)).toBe("");
  });
});

describe("the dial", () => {
  it("clampFraction keeps a value between 0 and 1 and turns nonsense into 0", () => {
    expect(clampFraction(0.5)).toBe(0.5);
    expect(clampFraction(-1)).toBe(0);
    expect(clampFraction(7)).toBe(1);
    expect(clampFraction(Number.NaN)).toBe(0);
  });

  it("dialDash gives the circle's length and the filled part of it", () => {
    expect(dialDash(0.5, 50)).toEqual({ circumference: 314.16, filled: 157.08 });
    expect(dialDash(0, 50).filled).toBe(0);
    expect(dialDash(2, 50).filled).toBe(314.16);
  });
});
