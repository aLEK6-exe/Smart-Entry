// Step 1.13 Part 3.1.1: tests of the hook and AnimatedNumber; Part 3.1.2.1 adds Reveal. Same
// stand-in style as ui.test.ts: no JSX (Vitest only picks up .test.ts), elements built with
// createElement and rendered to a string with react-dom/server, which is what the first server
// render of the page holds. The count and the entrance themselves need a browser, so they are
// checked by hand (see the notes of each part); here the server markup, the pure helpers and the
// rules of the source are checked.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { readTimeTokens } from "@/lib/design-tokens";
import { AnimatedNumber, cubicBezierEase, parseCssTime } from "./animated-number";
import { Reveal } from "./reveal";

type Make = (
  type: React.ElementType,
  props?: Record<string, unknown> | null,
  ...children: unknown[]
) => React.ReactElement;
const h = createElement as unknown as Make;

const ROOT = process.cwd();
const UI_DIR = join(ROOT, "src/components/ui");
const CSS = readFileSync(join(ROOT, "src/app/globals.css"), "utf8");

function html(element: React.ReactElement): string {
  return renderToStaticMarkup(element);
}

function read(name: string): string {
  return readFileSync(join(UI_DIR, name), "utf8");
}

function withoutComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

function format(locale: string, value: number, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(locale, options).format(value);
}

const MOTION_FILES = ["animated-number.tsx", "use-reduced-motion.ts", "reveal.tsx"];

describe("AnimatedNumber, first server render", () => {
  it("holds the final formatted text for es, es-PY and en", () => {
    // "es" does not group four digits (1234), so it is tested with five; es-PY and en group four.
    expect(html(h(AnimatedNumber, { value: 12345, locale: "es" }))).toContain(">12.345<");
    expect(html(h(AnimatedNumber, { value: 1234, locale: "es-PY" }))).toContain(">1.234<");
    expect(html(h(AnimatedNumber, { value: 1234, locale: "en" }))).toContain(">1,234<");
  });

  it("gives a screen reader the final value once, and hides the steps from it", () => {
    const markup = html(h(AnimatedNumber, { value: 1234, locale: "en" }));
    expect(markup).toContain('<span aria-hidden="true">1,234</span>');
    expect(markup).toContain('<span class="sr-only">1,234</span>');
  });

  it("works for a price and a percentage through the Intl options", () => {
    const price: Intl.NumberFormatOptions = {
      style: "currency",
      currency: "PYG",
      maximumFractionDigits: 0,
    };
    expect(html(h(AnimatedNumber, { value: 150000, locale: "es-PY", options: price }))).toContain(
      `>${format("es-PY", 150000, price)}<`,
    );
    const percent = { style: "percent" };
    expect(html(h(AnimatedNumber, { value: 0.25, locale: "en", options: percent }))).toContain(">25%<");
  });

  it("uses digits that do not jump (tabular-nums, Inter through font-body)", () => {
    const markup = html(h(AnimatedNumber, { value: 5, locale: "en", className: "text-4xl" }));
    expect(markup).toContain("font-body tabular-nums text-4xl");
  });

  it("the starting number does not change the server render", () => {
    expect(html(h(AnimatedNumber, { value: 1234, locale: "en", from: 900 }))).toBe(
      html(h(AnimatedNumber, { value: 1234, locale: "en" })),
    );
  });

  it("a value that is not finite is shown as it is", () => {
    expect(html(h(AnimatedNumber, { value: Number.NaN, locale: "en" }))).toContain(">NaN<");
    expect(html(h(AnimatedNumber, { value: Number.POSITIVE_INFINITY, locale: "es" }))).toContain(">Infinity<");
  });
});

describe("Reveal, first server render", () => {
  it("shows every child: nothing is hidden for JavaScript to undo", () => {
    const markup = html(
      h(Reveal, { className: "grid gap-4" }, h("div", null, "uno"), h("div", null, "dos")),
    );
    expect(markup).toContain("uno");
    expect(markup).toContain("dos");
    // The entrance has not been set up, so no child is transparent or moved back.
    expect(markup).not.toContain("opacity-0");
    expect(markup).not.toContain("translate-y-2");
    expect(markup).not.toContain("transition-");
  });

  it("keeps the caller's classes and renders the element it is asked for", () => {
    expect(html(h(Reveal, { className: "grid gap-4" }, "x"))).toContain('class="grid gap-4"');
    const list = html(h(Reveal, { as: "ul", className: "space-y-2" }, h("li", null, "a")));
    expect(list).toMatch(/^<ul /);
    expect(list).toContain("space-y-2");
    expect(list).toContain("<li>a</li>");
  });

  it("renders without children, and without a className", () => {
    expect(html(h(Reveal, null))).toBe("<div></div>");
  });
});

describe("Reveal, the stagger it is built from", () => {
  const source = read("reveal.tsx");

  it("every delay is a multiple of --motion-ui, never a number of milliseconds", () => {
    const delays = [...source.matchAll(/delay-\[calc\(var\(--motion-ui\)\*([0-9.]+)\)\]/g)].map(
      (match) => Number(match[1]),
    );
    expect(delays.length).toBeGreaterThanOrEqual(7);
    for (const multiple of delays) {
      expect(Number.isFinite(multiple)).toBe(true);
      expect(multiple).toBeGreaterThan(0);
    }
  });

  it("one step of stagger lands between 40 and 60 ms with the current token", () => {
    const step = Math.min(
      ...[...source.matchAll(/delay-\[calc\(var\(--motion-ui\)\*([0-9.]+)\)\]/g)].map((match) =>
        Number(match[1]),
      ),
    );
    const motionUi = readTimeTokens(CSS).get("--motion-ui");
    expect(motionUi).toBeDefined();
    const gap = step * (motionUi ?? Number.POSITIVE_INFINITY);
    expect(gap).toBeGreaterThanOrEqual(40);
    expect(gap).toBeLessThanOrEqual(60);
  });

  it("stops at eight steps, so a long list does not crawl", () => {
    const indexes = [...source.matchAll(/nth-child\(n?\+?(\d+)\)/g)].map((match) => Number(match[1]));
    expect(indexes.length).toBeGreaterThan(0);
    expect(Math.max(...indexes)).toBeLessThanOrEqual(8);
  });

  it("the entrance is a transition, and no keyframe was added to globals.css for it", () => {
    // Pins the decision of (1) without forbidding keyframes in general: Part 3.2 adds one of its
    // own for the ambient glow, which is a loop and not an entrance.
    const code = withoutComments(source);
    expect(code).toContain("transition-[opacity,translate]");
    expect(code).not.toMatch(/\banimation\b/);
    expect(CSS).not.toMatch(/reveal/i);
  });
});

describe("the pure helpers of AnimatedNumber", () => {
  it("parseCssTime reads ms and s and refuses the rest", () => {
    expect(parseCssTime("250ms")).toBe(250);
    expect(parseCssTime(" 0.25s ")).toBe(250);
    expect(parseCssTime("")).toBeNull();
    expect(parseCssTime("fast")).toBeNull();
  });

  it("the ease-ui curve starts at 0, ends at 1, never goes back and is an ease-out", () => {
    const token = /--ease-ui:\s*(cubic-bezier\([^)]*\))/.exec(CSS)?.[1];
    expect(token).toBeDefined();
    const ease = cubicBezierEase(token ?? "");
    expect(ease(0)).toBe(0);
    expect(ease(1)).toBe(1);
    let previous = 0;
    for (let i = 1; i <= 20; i += 1) {
      const value = ease(i / 20);
      expect(value).toBeGreaterThanOrEqual(previous);
      previous = value;
    }
    expect(ease(0.5)).toBeGreaterThan(0.5);
  });

  it("a token it cannot read falls back to an ease-out, not to a crash", () => {
    const ease = cubicBezierEase("ease");
    expect(ease(0)).toBe(0);
    expect(ease(1)).toBe(1);
    expect(ease(0.5)).toBeGreaterThan(0.5);
  });
});

describe("rules of step 1.13 Part 3.1.1, read from the source", () => {
  const all = readdirSync(UI_DIR).filter((name) => /\.tsx?$/.test(name) && !/\.test\.ts$/.test(name));

  it("the client components of the folder are exactly these, and each says why", () => {
    const clients = all
      .filter((name) => /^\s*["']use client["']/m.test(read(name)))
      .sort();
    expect(clients).toEqual([
      "animated-number.tsx",
      "locale-switch.tsx",
      "more-menu.tsx",
      "nav-link.tsx",
      "reveal.tsx",
      "theme-toggle.tsx",
    ]);
    for (const name of clients) {
      expect(read(name), name).toMatch(/\/\/[^\n]*client component because/);
    }
  });

  it("the hook is not a component, answers reduced on the server and listens to changes", () => {
    const code = withoutComments(read("use-reduced-motion.ts"));
    expect(code).toContain("useSyncExternalStore");
    expect(code).toContain("(prefers-reduced-motion: reduce)");
    expect(code).toMatch(/function getServerSnapshot\(\): boolean \{\s*return true;/);
    expect(code).toContain('addEventListener("change"');
    expect(code).toContain('removeEventListener("change"');
    expect(code).not.toMatch(/Intl|format|number/i);
  });

  it("transform and opacity only: no layout property is touched", () => {
    for (const name of MOTION_FILES) {
      const code = withoutComments(read(name));
      expect(code, name).not.toMatch(/\b(?:filter|width|height|top|left|blur|backdrop)\b/);
      expect(code, name).not.toMatch(/\.style\./);
    }
  });

  it("duration and easing come from the tokens, no number of milliseconds is typed in", () => {
    const code = withoutComments(read("animated-number.tsx"));
    expect(code).toContain('"--motion-ui"');
    expect(code).toContain('"--ease-ui"');
    expect(code).not.toMatch(/\b\d+(?:\.\d+)?\s*ms\b/);
    expect(code).not.toMatch(/\b(?:duration|delay)\b\s*[:=]\s*\d/);
    expect(code).not.toMatch(/setTimeout|setInterval/);
  });

  it("the count lasts at most one second with the current --motion-ui", () => {
    const steps = Number(/const COUNT_STEPS = (\d+);/.exec(read("animated-number.tsx"))?.[1]);
    const motionUi = readTimeTokens(CSS).get("--motion-ui");
    expect(Number.isFinite(steps)).toBe(true);
    expect(motionUi).toBeDefined();
    expect(steps * (motionUi ?? Number.POSITIVE_INFINITY)).toBeLessThanOrEqual(1000);
  });

  it("requestAnimationFrame is cancelled when the effect cleans up", () => {
    const code = withoutComments(read("animated-number.tsx"));
    expect(code).toContain("requestAnimationFrame");
    expect(code).toMatch(/return\s*\(\)\s*=>\s*cancelAnimationFrame\(/);
  });

  it("the count writes to the DOM text, not to React state", () => {
    const code = withoutComments(read("animated-number.tsx"));
    expect(code).toContain("textContent");
    expect(code).not.toMatch(/\[[^\]]*,\s*set[A-Z]\w*\]\s*=\s*useState/);
  });

  it("nothing imports the scanner, a page, next/font or a package that is not React", () => {
    for (const name of MOTION_FILES) {
      const specifiers = [...read(name).matchAll(/from\s+["']([^"']+)["']/g)].map((match) => match[1]);
      for (const specifier of specifiers) {
        expect(["react", "./cx", "./use-reduced-motion"], `${name}: ${specifier}`).toContain(specifier);
      }
    }
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
    };
    expect(Object.keys(pkg.dependencies ?? {})).not.toContain("motion");
    expect(Object.keys(pkg.dependencies ?? {})).not.toContain("framer-motion");
  });
});
