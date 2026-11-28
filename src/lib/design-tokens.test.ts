import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import {
  AA_LARGE,
  AA_TEXT,
  WHITE,
  contrastRatio,
  mixRgb,
  parseHex,
  readBlockHexTokens,
  readHexTokens,
  readTimeTokens,
  relativeLuminance,
  tokenColor,
  toHex,
} from "./design-tokens";

const ROOT = process.cwd();
const CSS = readFileSync(join(ROOT, "src/app/globals.css"), "utf8");
const HEX_TOKENS = readHexTokens(CSS);
const TIME_TOKENS = readTimeTokens(CSS);

function color(name: string) {
  return tokenColor(HEX_TOKENS, name);
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return sourceFiles(path);
    }
    return /\.tsx?$/.test(entry.name) && !/\.test\.ts$/.test(entry.name) ? [path] : [];
  });
}

function posix(path: string): string {
  return relative(ROOT, path).split(sep).join("/");
}

describe("contrast helpers", () => {
  it("parses and prints 6-digit hex, and rejects the rest", () => {
    expect(parseHex("#7c3aed")).toEqual({ r: 124, g: 58, b: 237 });
    expect(toHex({ r: 124, g: 58, b: 237 })).toBe("#7c3aed");
    expect(parseHex("#fff")).toBeNull();
    expect(parseHex("rgb(1 2 3)")).toBeNull();
  });

  it("matches the known WCAG values", () => {
    expect(contrastRatio(WHITE, { r: 0, g: 0, b: 0 })).toBeCloseTo(21, 5);
    expect(contrastRatio(WHITE, WHITE)).toBeCloseTo(1, 5);
    // #767676 on white is the textbook "just passes AA" gray: 4.54 to 1.
    expect(contrastRatio(WHITE, { r: 0x76, g: 0x76, b: 0x76 })).toBeCloseTo(4.54, 1);
  });

  it("reads tokens without comments, and the first declaration wins", () => {
    const css = "/* --x: #111111; */ :root { --a: #AABBCC; --t: 2s; } @media x { :root { --a: #000000; --t: 5ms; } }";
    expect(readHexTokens(css).get("--a")).toBe("#aabbcc");
    expect(readHexTokens(css).has("--x")).toBe(false);
    expect(readTimeTokens(css).get("--t")).toBe(2000);
  });
});

describe("readBlockHexTokens", () => {
  const css = `@import "x";
:root { --a: #111111; }
.card { --a: #AAAAAA; --b: #bbbbbb; /* --c: #cccccc; */ }
[data-theme="dark"]   .card { --a: #222222; }
[data-theme="dark"] { --a: #444444; }
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) { --a: #333333; }
}`;

  it("reads only the block of the selector it is asked for", () => {
    const card = readBlockHexTokens(css, ".card");
    expect(card.get("--a")).toBe("#aaaaaa");
    expect(card.get("--b")).toBe("#bbbbbb");
    expect(card.has("--c")).toBe(false);
    expect(readBlockHexTokens(css, '[data-theme="dark"] .card').get("--a")).toBe("#222222");
    // The selector must match whole: the dark rule is not the rule of something inside it.
    expect(readBlockHexTokens(css, '[data-theme="dark"]').get("--a")).toBe("#444444");
  });

  it("reads a block nested in a media query, and the rule that follows an at-rule statement", () => {
    expect(readBlockHexTokens(css, ':root:not([data-theme="light"])').get("--a")).toBe("#333333");
    expect(readBlockHexTokens(css, ":root").get("--a")).toBe("#111111");
  });

  it("gives an empty map for a selector the CSS does not have", () => {
    expect(readBlockHexTokens(css, ".nope").size).toBe(0);
  });
});

describe("design tokens (globals.css)", () => {
  it("the scaffold's two variables are gone, and the page is painted with the theme's own", () => {
    expect(CSS).not.toMatch(/--background|--foreground/);
    const body = /\nbody\s*\{([^}]*)\}/.exec(CSS)?.[1] ?? "";
    expect(body).toContain("background: var(--color-page);");
    expect(body).toContain("color: var(--color-fg);");
    expect(body).toContain("font-family: var(--font-body);");
  });

  it("no scope class is left: the tokens are on the root", () => {
    expect(CSS).not.toContain("theme-app");
    for (const file of sourceFiles(join(ROOT, "src")).filter((path) => !path.endsWith(".test.ts"))) {
      expect(readFileSync(file, "utf8"), posix(file)).not.toContain("theme-app");
    }
  });

  it("white text passes AA on both accents and on the mix of the two", () => {
    const accent = color("--accent");
    const accent2 = color("--accent-2");
    expect(contrastRatio(WHITE, accent)).toBeGreaterThanOrEqual(AA_TEXT);
    expect(contrastRatio(WHITE, accent2)).toBeGreaterThanOrEqual(AA_TEXT);
    expect(contrastRatio(WHITE, mixRgb(accent, accent2, 0.5))).toBeGreaterThanOrEqual(AA_TEXT);
  });

  it("each scanner result color has an on-color that passes AA", () => {
    for (const result of ["ok", "fail", "warn"]) {
      const fill = color(`--color-scan-${result}`);
      const on = color(`--color-scan-${result}-on`);
      expect(contrastRatio(on, fill), result).toBeGreaterThanOrEqual(AA_TEXT);
    }
  });

  it("the scanner colors are fixed values, not derived from the accent", () => {
    const declarations = CSS.match(/--color-scan-[a-z-]+\s*:[^;]+;/g) ?? [];
    expect(declarations.length).toBe(6);
    for (const declaration of declarations) {
      expect(declaration).not.toMatch(/var\(|accent/);
    }
  });

  it("the camera frame is black with white marks, and fixed like the result colors", () => {
    expect(contrastRatio(color("--color-viewfinder-on"), color("--color-viewfinder"))).toBeGreaterThanOrEqual(AA_TEXT);
    const declarations = CSS.match(/--color-viewfinder[a-z-]*\s*:[^;]+;/g) ?? [];
    expect(declarations.length).toBe(2);
    for (const declaration of declarations) {
      expect(declaration).not.toMatch(/var\(|accent/);
    }
  });

  it("motion: interactions at most 300 ms, the slow loop at least 9 s", () => {
    expect(TIME_TOKENS.get("--motion-press")).toBeLessThanOrEqual(300);
    expect(TIME_TOKENS.get("--motion-ui")).toBeLessThanOrEqual(300);
    expect(TIME_TOKENS.get("--motion-ambient")).toBeGreaterThanOrEqual(9000);
  });

  it("collapses the motion tokens under prefers-reduced-motion", () => {
    const block = /@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*?\n\}/.exec(CSS)?.[0] ?? "";
    for (const name of ["--motion-press", "--motion-ui", "--motion-ambient"]) {
      expect(block, name).toContain(name);
    }
  });
});

describe("Daylight themes", () => {
  const THEME_TOKENS = [
    "--color-page",
    "--color-surface-1",
    "--color-surface-2",
    "--color-surface-3",
    "--color-fg",
    "--color-fg-muted",
    "--color-line",
    "--color-line-strong",
    "--color-accent-text",
    "--color-accent-soft",
    "--color-success",
    "--color-success-soft",
    "--color-warning",
    "--color-warning-soft",
    "--color-danger",
    "--color-danger-soft",
    "--color-info",
    "--color-info-soft",
  ];
  const SURFACES = ["--color-page", "--color-surface-1", "--color-surface-2", "--color-surface-3"];
  const STATUSES = ["success", "warning", "danger", "info"];
  // Light is the default: the first declaration of each token. Dark is its own rule.
  const light = HEX_TOKENS;
  const dark = readBlockHexTokens(CSS, '[data-theme="dark"]');
  const scopes = [
    { name: "light", tokens: light },
    { name: "dark", tokens: dark },
  ];

  it("every scope declares every theme token", () => {
    for (const { name, tokens } of scopes) {
      for (const token of THEME_TOKENS) {
        expect(tokens.has(token), `${name} ${token}`).toBe(true);
      }
    }
  });

  it("the system-dark block is the same as the explicit dark block", () => {
    const system = readBlockHexTokens(CSS, ':root:not([data-theme="light"])');
    expect(system.size).toBeGreaterThan(0);
    expect([...system.entries()].sort()).toEqual([...dark.entries()].sort());
  });

  it("light is light and dark is dark", () => {
    expect(relativeLuminance(tokenColor(light, "--color-page"))).toBeGreaterThan(0.8);
    expect(relativeLuminance(tokenColor(dark, "--color-page"))).toBeLessThan(0.05);
  });

  for (const { name, tokens } of scopes) {
    const c = (token: string) => tokenColor(tokens, token);

    it(`${name}: text, accent text and status colors pass AA on every surface`, () => {
      const texts = ["--color-fg", "--color-fg-muted", "--color-accent-text", ...STATUSES.map((s) => `--color-${s}`)];
      for (const text of texts) {
        for (const surface of SURFACES) {
          expect(contrastRatio(c(text), c(surface)), `${text} on ${surface}`).toBeGreaterThanOrEqual(AA_TEXT);
        }
      }
    });

    it(`${name}: each status color, and the accent text, pass AA on their own tinted fill`, () => {
      for (const status of STATUSES) {
        expect(
          contrastRatio(c(`--color-${status}`), c(`--color-${status}-soft`)),
          status,
        ).toBeGreaterThanOrEqual(AA_TEXT);
      }
      expect(contrastRatio(c("--color-accent-text"), c("--color-accent-soft"))).toBeGreaterThanOrEqual(AA_TEXT);
      expect(contrastRatio(c("--color-fg"), c("--color-accent-soft"))).toBeGreaterThanOrEqual(AA_TEXT);
    });

    it(`${name}: control borders and the focus ring reach 3 to 1 on every surface`, () => {
      for (const surface of SURFACES) {
        expect(contrastRatio(c("--color-line-strong"), c(surface)), surface).toBeGreaterThanOrEqual(AA_LARGE);
        expect(contrastRatio(c("--color-accent-text"), c(surface)), surface).toBeGreaterThanOrEqual(AA_LARGE);
      }
    });
  }

  it("the dark rule leaves the accent pair and the scanner colors alone", () => {
    for (const tokens of [dark]) {
      expect(tokens.has("--accent")).toBe(false);
      expect(tokens.has("--accent-2")).toBe(false);
      expect([...tokens.keys()].some((token) => token.startsWith("--color-scan-"))).toBe(false);
      expect([...tokens.keys()].some((token) => token.startsWith("--color-viewfinder"))).toBe(false);
    }
  });

  it("each scope sets color-scheme, and only light has card elevation", () => {
    expect(CSS).toMatch(/\n:root\s*\{[^}]*color-scheme:\s*light;/);
    expect(CSS).toMatch(/\n\[data-theme="dark"\]\s*\{[^}]*color-scheme:\s*dark;/);
    expect(CSS).toMatch(/\n\[data-theme="dark"\]\s*\{[^}]*--elevation-card:\s*none;/);
    expect(CSS).toMatch(/:root:not\(\[data-theme="light"\]\)\s*\{[^}]*color-scheme:\s*dark;[^}]*--elevation-card:\s*none;/);
    expect(CSS).toMatch(/\n:root\s*\{[^}]*--elevation-card:\s*0 /);
  });
});

describe("fonts and the scanner (decisions d and h of step 1.13)", () => {
  const files = sourceFiles(join(ROOT, "src"));

  // The fonts are declared in one file, and only the two documents that wear them read it: the
  // locale layout, and the global 404 page, which skips every layout and is a document of its own.
  it("next/font is imported in exactly one file, read by the locale layout and the global 404", () => {
    const declared = files.filter((file) => readFileSync(file, "utf8").includes("next/font")).map(posix);
    expect(declared).toEqual(["src/app/fonts.ts"]);
    const users = files
      .filter((file) => /from "(?:\.\.?|@\/app)\/fonts"/.test(readFileSync(file, "utf8")))
      .map(posix)
      .sort();
    expect(users).toEqual(["src/app/[locale]/layout.tsx", "src/app/global-not-found.tsx"]);
  });

  it("the scanner loads no font and imports nothing from the new components", () => {
    for (const file of files.filter((path) => posix(path).startsWith("src/app/scan/"))) {
      const source = readFileSync(file, "utf8");
      expect(source, posix(file)).not.toContain("next/font");
      expect(source, posix(file)).not.toMatch(/components\/ui|design-tokens/);
    }
  });

  // Rollout step 8: the scanner follows the theme, so every color it draws is a token. A plain
  // palette class (bg-white/10, text-amber-300, bg-violet-600) would stay the same in both
  // themes: unreadable in one of them.
  it("the scanner draws with tokens only: no palette color class", () => {
    const palette =
      /\b(?:bg|text|border|ring|outline|divide|from|to|via|fill|stroke|accent|placeholder)-(?:white|black|slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)(?:-\d+)?(?:\/\d+)?(?![\w-])/g;
    const scanner = files.filter((path) => {
      const name = posix(path);
      return (
        (name.startsWith("src/app/scan/") || name === "src/components/scan-guide-view.tsx") &&
        !name.endsWith(".test.ts")
      );
    });
    expect(scanner.length).toBeGreaterThan(8);
    for (const file of scanner) {
      // text-white is the one palette class Daylight allows: the word on the accent fill.
      const found = (readFileSync(file, "utf8").match(palette) ?? []).filter((name) => name !== "text-white");
      expect(found, posix(file)).toEqual([]);
    }
  });
});
