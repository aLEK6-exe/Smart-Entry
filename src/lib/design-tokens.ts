// Helpers for the design tokens of step 1.13 (UX-02, NFR-11): read the plain-hex colors and the
// durations out of src/app/globals.css, and work out WCAG 2.x contrast ratios. globals.css is
// the only place a value is written; the dev page spike/design and design-tokens.test.ts both
// read it from there, so neither can drift from the CSS. Pure functions, no I/O.
// Only 6-digit hex colors are read (that is all the token file uses).

export type Rgb = { r: number; g: number; b: number };

const HEX = /^#([0-9a-f]{6})$/i;

export const WHITE: Rgb = { r: 255, g: 255, b: 255 };

/** WCAG AA: 4.5 for normal text, 3 for large text and for graphics such as control borders. */
export const AA_TEXT = 4.5;
export const AA_LARGE = 3;

export function parseHex(value: string): Rgb | null {
  const match = HEX.exec(value.trim());
  const digits = match?.[1];
  if (digits === undefined) {
    return null;
  }
  return {
    r: parseInt(digits.slice(0, 2), 16),
    g: parseInt(digits.slice(2, 4), 16),
    b: parseInt(digits.slice(4, 6), 16),
  };
}

export function toHex(color: Rgb): string {
  const part = (value: number) => Math.round(value).toString(16).padStart(2, "0");
  return `#${part(color.r)}${part(color.g)}${part(color.b)}`;
}

/** Straight sRGB mix, the way a plain linear-gradient blends two stops. amount 0 is a, 1 is b. */
export function mixRgb(a: Rgb, b: Rgb, amount: number): Rgb {
  return {
    r: a.r + (b.r - a.r) * amount,
    g: a.g + (b.g - a.g) * amount,
    b: a.b + (b.b - a.b) * amount,
  };
}

function linear(channel: number): number {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(color: Rgb): number {
  return 0.2126 * linear(color.r) + 0.7152 * linear(color.g) + 0.0722 * linear(color.b);
}

/** WCAG contrast ratio, 1 to 21, the same whichever color is the text. */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

function withoutComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

/**
 * Every `--name: #rrggbb;` declaration of the CSS, name with its two dashes, value lowercased.
 * Comments are ignored. If a name is declared twice the FIRST one wins: the default, which is
 * the light theme's value, and not the dark one further down the file.
 */
export function readHexTokens(css: string): Map<string, string> {
  const tokens = new Map<string, string>();
  for (const match of withoutComments(css).matchAll(/(--[a-z0-9-]+)\s*:\s*(#[0-9a-f]{6})\s*;/gi)) {
    const name = match[1];
    const value = match[2];
    if (name !== undefined && value !== undefined && !tokens.has(name)) {
      tokens.set(name, value.toLowerCase());
    }
  }
  return tokens;
}

function normalizeSelector(selector: string): string {
  return selector.replace(/\s+/g, " ").trim();
}

/**
 * The `--name: #rrggbb;` declarations inside the FIRST rule whose selector is exactly `selector`
 * (spacing does not matter). This is how the tests read the dark theme: its values sit on
 * `[data-theme="dark"]`, and again on `:root:not([data-theme="light"])` inside the media query
 * for a device that prefers dark. (The light values are the defaults: `readHexTokens`.) A rule
 * nested in a media query is found by its own selector.
 * A selector the CSS does not have gives an empty map.
 */
export function readBlockHexTokens(css: string, selector: string): Map<string, string> {
  const wanted = normalizeSelector(selector);
  const tokens = new Map<string, string>();
  for (const rule of withoutComments(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const prelude = rule[1] ?? "";
    // Drop an at-rule statement that sits before the selector (`@import "x";`).
    const found = normalizeSelector(prelude.slice(prelude.lastIndexOf(";") + 1));
    if (found !== wanted) continue;
    for (const match of (rule[2] ?? "").matchAll(/(--[a-z0-9-]+)\s*:\s*(#[0-9a-f]{6})\s*;/gi)) {
      const name = match[1];
      const value = match[2];
      if (name !== undefined && value !== undefined && !tokens.has(name)) {
        tokens.set(name, value.toLowerCase());
      }
    }
    return tokens;
  }
  return tokens;
}

/** Every `--name: 150ms;` or `--name: 9s;` declaration, in milliseconds. First one wins. */
export function readTimeTokens(css: string): Map<string, number> {
  const tokens = new Map<string, number>();
  for (const match of withoutComments(css).matchAll(/(--[a-z0-9-]+)\s*:\s*([0-9.]+)(ms|s)\s*;/gi)) {
    const name = match[1];
    const amount = Number(match[2]);
    const unit = match[3]?.toLowerCase();
    if (name !== undefined && unit !== undefined && !tokens.has(name)) {
      tokens.set(name, unit === "s" ? amount * 1000 : amount);
    }
  }
  return tokens;
}

/** The color of a token. Throws with the name if the CSS does not declare it. */
export function tokenColor(tokens: Map<string, string>, name: string): Rgb {
  const hex = tokens.get(name);
  const color = hex === undefined ? null : parseHex(hex);
  if (color === null) {
    throw new Error(`design token ${name} is not a #rrggbb color in globals.css`);
  }
  return color;
}
