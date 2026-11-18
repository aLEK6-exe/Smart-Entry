// Step 1.13 Part 3.2: tests of AmbientGlow and of the one class it uses. Same stand-in style as
// ui.test.ts: no JSX (Vitest only picks up .test.ts), elements built with createElement and
// rendered to a string with react-dom/server, which is what the server sends. The drift itself
// needs a browser and is checked by hand (see the notes of the part); here the markup, the rules
// of the source, the CSS and the contrast the glow must not break are checked.

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { compile } from "tailwindcss";
import { describe, expect, it } from "vitest";
import {
  AA_TEXT,
  contrastRatio,
  mixRgb,
  readHexTokens,
  readTimeTokens,
  tokenColor,
} from "@/lib/design-tokens";
import { AmbientGlow } from "./ambient-glow";

type Make = (
  type: React.ElementType,
  props?: Record<string, unknown> | null,
  ...children: unknown[]
) => React.ReactElement;
const h = createElement as unknown as Make;

const ROOT = process.cwd();
const CSS_PATH = join(ROOT, "src/app/globals.css");
const CSS = readFileSync(CSS_PATH, "utf8");
const SOURCE = readFileSync(join(ROOT, "src/components/ui/ambient-glow.tsx"), "utf8");
const HEX = readHexTokens(CSS);

function html(element: React.ReactElement): string {
  return renderToStaticMarkup(element);
}

function withoutComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

describe("AmbientGlow, server render", () => {
  it("is a decorative layer: hidden from assistive tech, no pointer events, no text", () => {
    const markup = html(h(AmbientGlow));
    expect(markup).toContain('aria-hidden="true"');
    expect(markup).toContain("pointer-events-none");
    // Strip every tag: what is left must be whitespace, so nothing is announced as content.
    expect(markup.replace(/<[^>]*>/g, "").trim()).toBe("");
  });

  it("renders three drifting layers, each with its own duration multiplier", () => {
    const markup = html(h(AmbientGlow));
    expect(markup.match(/ambient-drift/g)?.length).toBe(3);
    const factors = [...markup.matchAll(/--ambient-factor:([0-9.]+)/g)].map((match) => Number(match[1]));
    expect(factors).toHaveLength(3);
    // Different multiples of --motion-ambient, so the layers never line up.
    expect(new Set(factors).size).toBe(3);
    for (const factor of factors) expect(factor).toBeGreaterThan(0);
  });

  it("covers the viewport by default and fills a positioned box when asked", () => {
    const fixed = html(h(AmbientGlow));
    expect(fixed).toContain("fixed inset-0");
    expect(fixed).not.toContain("absolute inset-0");
    const absolute = html(h(AmbientGlow, { position: "absolute" }));
    expect(absolute).toContain("absolute inset-0");
    expect(absolute).not.toContain("fixed inset-0");
  });

  it("clips its own layers and keeps the caller's classes", () => {
    const markup = html(h(AmbientGlow, { className: "rounded-ui-lg" }));
    expect(markup).toContain("overflow-hidden");
    expect(markup).toContain("rounded-ui-lg");
  });
});

describe("rules of step 1.13 Part 3.2, read from the source", () => {
  const code = withoutComments(SOURCE);

  it("is a server component: no directive, no hook, no client code", () => {
    expect(SOURCE).not.toMatch(/["']use client["']/);
    expect(code).not.toMatch(/\buse(?:State|Effect|Ref|Memo|SyncExternalStore)\b/);
  });

  it("holds no color value of its own and reads no atmosphere token", () => {
    expect(code).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(code).not.toMatch(/\b(?:rgb|rgba|hsl|hsla|oklch|oklab|lab|lch)\(\s*\d/);
    // The glow must survive a replacement of the page background: it may not read it.
    expect(code).not.toMatch(/--atmosphere-/);
  });

  it("blurs nothing and paints nothing: a radial gradient is already soft", () => {
    expect(code).not.toMatch(/\bfilter\b|blur\(|backdrop-filter|box-shadow/);
    expect(code).not.toMatch(/\bshadow-/);
  });

  it("imports nothing but the class joiner and a React type", () => {
    const specifiers = [...SOURCE.matchAll(/from\s+["']([^"']+)["']/g)].map((match) => match[1]);
    for (const specifier of specifiers) {
      expect(["react", "./cx"], specifier).toContain(specifier);
    }
    expect(SOURCE).not.toMatch(/from\s+["'](?:@\/app|next\/font)/);
  });

  it("moves at most three elements", () => {
    const layers = Number(/const LAYERS: Layer\[\] = \[/.test(code) ? code.match(/name: "/g)?.length : 0);
    expect(layers).toBeLessThanOrEqual(3);
  });
});

describe("the drift, read from globals.css", () => {
  it("there is one keyframe block and one class for it", () => {
    expect(CSS.match(/@keyframes ambient-drift/g)?.length).toBe(1);
    expect(CSS.match(/\.ambient-drift\s*\{/g)?.length).toBe(2); // the base rule and the animation one
  });

  it("animates transform only: no layout, no paint, no opacity drift", () => {
    const keyframes = /@keyframes ambient-drift\s*\{([\s\S]*?)\n\}/.exec(CSS)?.[1] ?? "";
    expect(keyframes).not.toBe("");
    expect(keyframes).toMatch(/transform:/);
    // Only transform is declared inside the keyframes: nothing re-lays out and the opacity (and
    // so the contrast of the text on top) never changes.
    const properties = [...keyframes.matchAll(/^\s*([a-z-]+)\s*:/gm)].map((match) => match[1]);
    expect(new Set(properties)).toEqual(new Set(["transform"]));
    expect(keyframes).not.toMatch(/filter|blur\(|backdrop-filter|box-shadow/);
  });

  it("runs only when reduced motion is NOT asked for, so a 0s loop can never start", () => {
    const animation = /\.ambient-drift\s*\{[^}]*animation:\s*ambient-drift/.exec(CSS);
    expect(animation).not.toBeNull();
    const before = CSS.slice(0, animation?.index ?? 0);
    // The nearest media query above the animation rule is the no-preference one.
    const lastMedia = before.lastIndexOf("@media");
    expect(before.slice(lastMedia)).toContain("prefers-reduced-motion: no-preference");
  });

  it("takes its duration from --motion-ambient, which is at least 9 s", () => {
    const animation = /animation:\s*ambient-drift([^;]*);/.exec(CSS)?.[1] ?? "";
    expect(animation).toContain("var(--motion-ambient)");
    expect(animation).toContain("var(--ambient-factor");
    expect(animation).toContain("alternate");
    expect(animation).toContain("infinite");
    const ambient = readTimeTokens(CSS).get("--motion-ambient");
    expect(ambient).toBeDefined();
    expect(ambient ?? 0).toBeGreaterThanOrEqual(9000);
  });

  it("keeps the text on top readable at the brightest point (NFR-11)", () => {
    // The gradient is strongest at its centre, where the mix is at full strength: that is the
    // worst case for light text. A straight sRGB mix here; the browser mixes in oklab, which is
    // close for these values, and the margin below absorbs the difference.
    const cases = [
      { base: "--atmosphere-center", tint: "--color-neon-cyan", amount: 0.1 },
      { base: "--atmosphere-edge", tint: "--accent-2", amount: 0.12 },
    ];
    for (const { base, tint, amount } of cases) {
      for (const text of ["--color-fg", "--color-fg-muted"]) {
        const fill = mixRgb(tokenColor(HEX, base), tokenColor(HEX, tint), amount);
        expect(
          contrastRatio(tokenColor(HEX, text), fill),
          `${text} on ${tint}/${amount * 100} over ${base}`,
        ).toBeGreaterThanOrEqual(AA_TEXT);
      }
    }
  });
});

describe("Tailwind compiles the drift class", () => {
  it("produces a rule and keeps the keyframes", async () => {
    const require = createRequire(join(ROOT, "package.json"));
    const compiler = await compile(CSS, {
      base: dirname(CSS_PATH),
      loadStylesheet: async (id: string, base: string) => {
        const path = id === "tailwindcss" ? require.resolve("tailwindcss/index.css") : join(base, id);
        return { path, base: dirname(path), content: readFileSync(path, "utf8") };
      },
    });
    const css = compiler.build(["ambient-drift"]);
    expect(css).toContain(".ambient-drift");
    expect(css).toMatch(/@keyframes\s+ambient-drift/);
    expect(css).toContain("will-change");
    // The animation must not leak outside the reduced-motion guard.
    expect(css).toMatch(/prefers-reduced-motion:\s*no-preference/);
  });
});
