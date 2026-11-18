"use client";

// AnimatedNumber (UX-03, UX-05), step 1.13 Part 3.1.1. This is a client component because the
// count runs in the browser: it needs requestAnimationFrame, the reduced-motion preference and
// the computed motion tokens, and it writes each step straight into the text of one element
// (no React re-render per frame). Everything else in this folder stays a server component.
//
// What is in the markup from the very first server render: the FINAL formatted number, twice.
// Once in the visible element (aria-hidden, this is the text the count rewrites) and once in a
// visually hidden element, so a screen reader reads the final value once and never hears the
// steps. The count starts only after hydration, and only when the visitor has not asked for
// reduced motion (usePrefersReducedMotion answers "reduced" on the server).
//
// Time and easing are the Part 1 tokens, read from the page at run time: the count lasts
// COUNT_STEPS times --motion-ui (the tests check that this stays within one second) and follows
// --ease-ui. No CSS property is animated, only the text, so nothing is laid out again.

import { useEffect, useMemo, useRef, useState } from "react";
import { cx } from "./cx";
import { usePrefersReducedMotion } from "./use-reduced-motion";

/** How many --motion-ui steps the count lasts. */
const COUNT_STEPS = 4;

/** "250ms" or "0.25s" to milliseconds. Null when it is not a time. */
export function parseCssTime(value: string): number | null {
  const match = /^\s*(-?[0-9]*\.?[0-9]+)\s*(ms|s)\s*$/i.exec(value);
  if (match === null) return null;
  const amount = Number(match[1]);
  return match[2]?.toLowerCase() === "s" ? amount * 1000 : amount;
}

/** The ease-out of a "cubic-bezier(x1, y1, x2, y2)" token, as a function of progress 0..1. */
export function cubicBezierEase(css: string): (progress: number) => number {
  const match =
    /cubic-bezier\(\s*(-?[0-9.]+)\s*,\s*(-?[0-9.]+)\s*,\s*(-?[0-9.]+)\s*,\s*(-?[0-9.]+)\s*\)/i.exec(css);
  if (match === null) {
    return (progress) => 1 - Math.pow(1 - progress, 3);
  }
  const [x1, y1, x2, y2] = [match[1], match[2], match[3], match[4]].map(Number) as [
    number,
    number,
    number,
    number,
  ];
  const axis = (a: number, b: number, u: number) =>
    3 * (1 - u) * (1 - u) * u * a + 3 * (1 - u) * u * u * b + u * u * u;
  return (progress) => {
    if (progress <= 0) return 0;
    if (progress >= 1) return 1;
    let low = 0;
    let high = 1;
    for (let i = 0; i < 24; i += 1) {
      const mid = (low + high) / 2;
      if (axis(x1, x2, mid) < progress) low = mid;
      else high = mid;
    }
    return axis(y1, y2, (low + high) / 2);
  };
}

export type AnimatedNumberProps = {
  value: number;
  /** BCP 47 tag, for example "es-PY" or "en". The component holds no text of its own. */
  locale: string;
  /** Any Intl.NumberFormat options: a price, a count and a percentage all work. */
  options?: Intl.NumberFormatOptions;
  /** Where the first count starts. Default 0. */
  from?: number;
  className?: string;
};

export function AnimatedNumber({ value, locale, options, from = 0, className }: AnimatedNumberProps) {
  const reduced = usePrefersReducedMotion();
  const textRef = useRef<HTMLSpanElement>(null);
  // The number on screen right now (null until the first count). A new value counts from here.
  const shownRef = useRef<number | null>(null);

  const optionsKey = JSON.stringify(options ?? {});
  const formatter = useMemo(
    () => new Intl.NumberFormat(locale, JSON.parse(optionsKey) as Intl.NumberFormatOptions),
    [locale, optionsKey],
  );
  const finite = Number.isFinite(value);
  // A value that is not a finite number is shown as it is, without animating.
  const finalText = finite ? formatter.format(value) : String(value);

  // React renders the visible text once and never touches it again: every later change is
  // written by the effect below, so React cannot overwrite a step in the middle of a count.
  const [firstText] = useState(finalText);

  useEffect(() => {
    const node = textRef.current;
    if (node === null) return;

    const start = shownRef.current ?? from;
    const style = getComputedStyle(document.documentElement);
    const stepMs = parseCssTime(style.getPropertyValue("--motion-ui"));
    const animate =
      !reduced && finite && Number.isFinite(start) && start !== value && stepMs !== null && stepMs > 0;

    if (!animate) {
      node.textContent = finalText;
      if (!reduced) shownRef.current = finite ? value : null;
      return;
    }

    const duration = (stepMs ?? 0) * COUNT_STEPS;
    const ease = cubicBezierEase(style.getPropertyValue("--ease-ui"));
    const whole = Number.isInteger(start) && Number.isInteger(value) && options?.style !== "percent";
    let frameId = 0;
    let startedAt: number | null = null;

    shownRef.current = start;
    node.textContent = formatter.format(start);

    const step = (now: number) => {
      if (startedAt === null) startedAt = now;
      const progress = Math.min(1, (now - startedAt) / duration);
      if (progress >= 1) {
        shownRef.current = value;
        node.textContent = finalText;
        return;
      }
      const raw = start + (value - start) * ease(progress);
      const current = whole ? Math.round(raw) : raw;
      shownRef.current = current;
      node.textContent = formatter.format(current);
      frameId = requestAnimationFrame(step);
    };
    frameId = requestAnimationFrame(step);

    return () => cancelAnimationFrame(frameId);
  }, [value, from, reduced, finite, finalText, formatter, options?.style]);

  return (
    <span className={cx("font-body tabular-nums", className)}>
      <span ref={textRef} aria-hidden="true">
        {firstText}
      </span>
      <span className="sr-only">{finalText}</span>
    </span>
  );
}
