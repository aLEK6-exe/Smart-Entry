// Step 1.13 Part 2: tests of the base components in src/components/ui. No JSX here (Vitest only
// picks up .test.ts), so elements are built with createElement and rendered to a string with
// react-dom/server. The last block compiles globals.css with Tailwind itself and checks that
// every class the components really render produces a rule, which is the check that a typo or an
// unknown token cannot hide behind.

import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { compile } from "tailwindcss";
import { describe, expect, it } from "vitest";
import {
  AA_TEXT,
  WHITE,
  contrastRatio,
  mixRgb,
  readBlockHexTokens,
  readHexTokens,
  tokenColor,
} from "@/lib/design-tokens";
import { Badge } from "./badge";
import { Button, buttonClasses } from "./button";
import { cx } from "./cx";
import { Field, Input, Select, Textarea, type FieldControlProps } from "./field";
import { Skeleton } from "./skeleton";
import { Surface } from "./surface";

// createElement with one loose signature: the components under test have required children or a
// function as children, which the strict overloads of createElement do not accept as arguments.
type Make = (
  type: React.ElementType,
  props?: Record<string, unknown> | null,
  ...children: unknown[]
) => React.ReactElement;
const h = createElement as unknown as Make;

const ROOT = process.cwd();
const UI_DIR = join(ROOT, "src/components/ui");
const CSS_PATH = join(ROOT, "src/app/globals.css");
const CSS = readFileSync(CSS_PATH, "utf8");
const HEX = readHexTokens(CSS);

function html(element: React.ReactElement): string {
  return renderToStaticMarkup(element);
}

function classesOf(markup: string): string[] {
  return [...markup.matchAll(/class="([^"]*)"/g)].flatMap((match) =>
    (match[1] ?? "").split(/\s+/).filter(Boolean),
  );
}

function sources(): { name: string; text: string }[] {
  return readdirSync(UI_DIR)
    .filter((name) => /\.tsx?$/.test(name) && !/\.test\.ts$/.test(name))
    .map((name) => ({ name, text: readFileSync(join(UI_DIR, name), "utf8") }));
}

function withoutComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

describe("cx", () => {
  it("joins the truthy parts and drops the rest", () => {
    expect(cx("a", false, null, undefined, "", "b")).toBe("a b");
    expect(cx()).toBe("");
  });
});

describe("Button", () => {
  it("is type=button by default, so it never submits a form by accident", () => {
    expect(html(h(Button, null, "Go"))).toContain('type="button"');
    expect(html(h(Button, { type: "submit" }, "Go"))).toContain('type="submit"');
  });

  it("loading: aria-busy, disabled, label still in the DOM, spinner hidden from assistive tech", () => {
    const markup = html(h(Button, { loading: true }, "Pagar"));
    expect(markup).toContain('aria-busy="true"');
    expect(markup).toMatch(/\sdisabled(?:=|\s|>)/);
    expect(markup).toContain("Pagar");
    expect(markup).toContain('aria-hidden="true"');
    expect(markup).toContain("motion-safe:animate-spin");
    const idle = html(h(Button, null, "Pagar"));
    expect(idle).not.toMatch(/\saria-busy=/);
    expect(idle).not.toContain("animate-spin");
    expect(idle).not.toMatch(/\sdisabled(?:=|\s|>)/);
  });

  it("disabled disables, and each variant has its own look", () => {
    expect(html(h(Button, { disabled: true }, "x"))).toMatch(/\sdisabled(?:=|\s|>)/);
    const looks = (["primary", "secondary", "ghost", "danger"] as const).map((variant) =>
      html(h(Button, { variant }, "x")),
    );
    expect(new Set(looks).size).toBe(4);
    expect(looks[0]).toContain("bg-accent");
    expect(looks[0]).not.toContain("gradient-accent");
    expect(looks[0]).not.toContain("glow-accent");
    expect(looks[3]).toContain("bg-danger");
  });

  it("buttonClasses gives a link the same look, and className goes last", () => {
    expect(buttonClasses("primary")).toContain("min-h-11");
    expect(buttonClasses("ghost", "w-full").endsWith("w-full")).toBe(true);
  });

  it("passes native props through", () => {
    const markup = html(h(Button, { name: "intent", value: "buy", "aria-label": "Comprar" }, "x"));
    expect(markup).toContain('name="intent"');
    expect(markup).toContain('value="buy"');
    expect(markup).toContain('aria-label="Comprar"');
  });
});

describe("Field", () => {
  function field(props: Partial<Parameters<typeof Field>[0]> = {}, controlProps = {}) {
    return html(
      h(
        Field,
        { label: "Nombre", ...props },
        (control: FieldControlProps) => h(Input, { name: "name", ...control, ...controlProps }),
      ),
    );
  }

  it("always renders a visible label tied to the control by for and id", () => {
    const markup = field({ id: "name-field" });
    expect(markup).toContain('<label for="name-field"');
    expect(markup).toContain('id="name-field"');
    expect(markup).toContain(">Nombre");
  });

  it("generates an id when none is given, the same one on the label and the control", () => {
    const markup = field();
    const forId = /for="([^"]+)"/.exec(markup)?.[1];
    const inputId = /<input[^>]* id="([^"]+)"/.exec(markup)?.[1];
    expect(forId).toBeTruthy();
    expect(forId).toBe(inputId);
  });

  it("no hint and no error: no aria-describedby, no aria-invalid, no alert", () => {
    const markup = field({ id: "f" });
    expect(markup).not.toMatch(/\saria-describedby=/);
    expect(markup).not.toMatch(/\saria-invalid=/);
    expect(markup).not.toMatch(/\srole=/);
  });

  it("hint: described by the hint, not invalid", () => {
    const markup = field({ id: "f", hint: "Como en tu DNI" });
    expect(markup).toContain('aria-describedby="f-hint"');
    expect(markup).toContain('<p id="f-hint"');
    expect(markup).not.toMatch(/\saria-invalid=/);
  });

  it("error: described by the error, invalid, announced as an alert", () => {
    const markup = field({ id: "f", error: "Falta el nombre" });
    expect(markup).toContain('aria-describedby="f-error"');
    expect(markup).toContain('aria-invalid="true"');
    expect(markup).toContain('id="f-error" role="alert"');
  });

  it("hint and error together: both ids, hint first", () => {
    const markup = field({ id: "f", hint: "h", error: "e" });
    expect(markup).toContain('aria-describedby="f-hint f-error"');
  });

  it("required reaches the control, and the label suffix is shown beside the label", () => {
    expect(field({ id: "f", required: true })).toMatch(/\srequired(?:=|\s|>)/);
    expect(field({ id: "f" })).not.toMatch(/\srequired(?:=|\s|>)/);
    expect(field({ id: "f", labelSuffix: "Opcional" })).toContain("Opcional");
  });

  it("works with a textarea and a select, which keep the same ids", () => {
    const area = html(
      h(Field, { label: "Descripción", id: "d", error: "x" }, (control: FieldControlProps) =>
        h(Textarea, { name: "d", ...control }),
      ),
    );
    expect(area).toContain("<textarea");
    expect(area).toContain('aria-describedby="d-error"');
    const select = html(
      h(Field, { label: "Moneda", id: "m", hint: "x" }, (control: FieldControlProps) =>
        h(Select, { name: "m", ...control }, h("option", { value: "PYG" }, "Guaraní")),
      ),
    );
    expect(select).toContain("<select");
    expect(select).toContain('aria-describedby="m-hint"');
    expect(select).toContain("Guaraní");
  });

  it("a placeholder never stands in for the label: the label prop is required by the type", () => {
    // Type-level rule; at run time the label element is there whatever the control shows.
    const markup = field({ id: "f" }, { placeholder: "Juan" });
    expect(markup).toContain("<label");
    expect(markup).toContain('placeholder="Juan"');
  });
});

describe("Surface, Badge, Skeleton", () => {
  it("Surface: one component, three levels, a radius and an element", () => {
    expect(html(h(Surface, { level: 1 }))).toContain("bg-surface-1");
    expect(html(h(Surface, { level: 2 }))).toContain("bg-surface-2");
    expect(html(h(Surface, { level: 3 }))).toContain("bg-surface-3");
    expect(html(h(Surface, { radius: "lg" }))).toContain("rounded-ui-lg");
    expect(html(h(Surface, { as: "section" }))).toMatch(/^<section/);
    expect(html(h(Surface, { padded: false }))).not.toContain("p-4");
    expect(html(h(Surface))).toContain("elevation-card");
  });

  it("Badge: eight tones, none of them a scanner color", () => {
    const tones = (["neutral", "accent", "soft", "success", "warning", "danger", "info", "cyan"] as const).map(
      (tone) => html(h(Badge, { tone }, "x")),
    );
    expect(new Set(tones).size).toBe(8);
    for (const markup of tones) {
      expect(markup).not.toContain("scan-");
    }
  });

  it("Badge: outlined draws a line in the badge's own color, and a badge never carries two border colors", () => {
    const borderColors = (markup: string) => classesOf(markup).filter((name) => name.startsWith("border-"));
    for (const tone of ["success", "warning", "danger", "info"] as const) {
      expect(borderColors(html(h(Badge, { tone }, "x")))).toEqual(["border-transparent"]);
      expect(borderColors(html(h(Badge, { tone, outlined: true }, "x")))).toEqual([`border-${tone}`]);
    }
    for (const tone of ["neutral", "accent", "soft", "cyan"] as const) {
      expect(borderColors(html(h(Badge, { tone }, "x")))).toHaveLength(1);
      expect(borderColors(html(h(Badge, { tone, outlined: true }, "x")))).toHaveLength(1);
    }
  });

  it("Skeleton: hidden from assistive tech, opacity pulse only under motion-safe, size from the caller", () => {
    const markup = html(h(Skeleton, { className: "h-4 w-40" }));
    expect(markup).toContain('aria-hidden="true"');
    expect(markup).toContain("motion-safe:animate-pulse");
    expect(markup).toContain("h-4 w-40");
    expect(markup).not.toContain("transform");
  });
});

describe("rules of step 1.13 Part 2, read from the source", () => {
  const files = sources();

  it("there are components to check", () => {
    expect(files.map((file) => file.name)).toEqual(
      expect.arrayContaining(["badge.tsx", "button.tsx", "cx.ts", "field.tsx", "icon.tsx", "skeleton.tsx", "surface.tsx"]),
    );
  });

  it("every client component says why it is one (motion.test.ts holds the list of them)", () => {
    for (const { name, text } of files) {
      if (/^\s*["']use client["']/m.test(text)) {
        expect(text, name).toMatch(/\/\/[^\n]*client component because/);
      }
    }
  });

  it("no color value is written inside a component (only the tokens)", () => {
    for (const { name, text } of files) {
      const code = withoutComments(text);
      expect(code, name).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(code, name).not.toMatch(/\b(?:rgb|rgba|hsl|hsla|oklch|oklab|lab|lch)\(/);
    }
  });

  it("no plain Tailwind palette class (text-white is the one allowed non-token color)", () => {
    const palette =
      /\b(?:bg|text|border|outline|fill|stroke|from|to|via|decoration|divide|caret)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|black)(?:-\d+)?\b/;
    for (const { name, text } of files) {
      expect(withoutComments(text), name).not.toMatch(palette);
    }
  });

  it("focus rings are outlines: no ring-* and no shadow-* utility (the glow is a box-shadow)", () => {
    for (const { name, text } of files) {
      expect(withoutComments(text), name).not.toMatch(/(?:^|[\s"'`:])(?:ring|shadow)(?:-|\s|["'`])/);
    }
  });

  it("no component imports the scanner, a page or next/font", () => {
    for (const { name, text } of files) {
      expect(text, name).not.toMatch(/from\s+["'](?:@\/app|next\/font)/);
    }
  });

  it("the classes that are rendered obey the motion rules", () => {
    const rendered = new Set(
      classesOf(
        [
          html(h(Button, { loading: true }, "x")),
          html(h(Button, { variant: "danger" }, "x")),
          html(h(Skeleton)),
          html(h(Input)),
          html(h(Select)),
        ].join(""),
      ),
    );
    for (const name of rendered) {
      if (name.startsWith("transition")) {
        expect(name).toBe("transition-transform");
      }
      if (name.startsWith("duration-")) {
        expect(name).toMatch(/^duration-\(--motion-(?:press|ui)\)$/);
      }
      if (name.includes("animate-")) {
        expect(name).toMatch(/^motion-safe:animate-(?:pulse|spin)$/);
      }
      expect(name).not.toMatch(/blur|backdrop|filter|drop-shadow/);
    }
  });

  it("every control has a 44 px target and a visible focus ring", () => {
    const controls = [
      html(h(Button, null, "x")),
      html(h(Input)),
      html(h(Textarea)),
      html(h(Select)),
    ];
    for (const markup of controls) {
      expect(markup).toContain("min-h-11");
      expect(markup).toContain("focus-visible:outline-2");
      expect(markup).toContain("focus-visible:outline-accent-text");
    }
    expect(html(h(Button, null, "x"))).toContain("min-w-11");
  });
});

describe("contrast of what the components put together (NFR-11)", () => {
  const scopes = [
    { name: "light", tokens: readBlockHexTokens(CSS, ".theme-app") },
    { name: "dark", tokens: readBlockHexTokens(CSS, '[data-theme="dark"] .theme-app') },
    { name: "legacy", tokens: HEX },
  ];
  const surfaces = ["--color-page", "--color-surface-1", "--color-surface-2", "--color-surface-3"];
  const accent = tokenColor(HEX, "--accent");

  // A "/90" fill is a straight mix here; the browser mixes in oklab, which is close for these
  // values. The margins are wide enough to absorb the difference.
  for (const { name, tokens } of scopes) {
    const c = (token: string) => tokenColor(tokens, token);

    it(`${name}: neutral badge and secondary or ghost hover (text on surface-2)`, () => {
      expect(contrastRatio(c("--color-fg"), c("--color-surface-2"))).toBeGreaterThanOrEqual(AA_TEXT);
    });

    it(`${name}: status and soft badges read on their own tinted fill`, () => {
      for (const status of ["success", "warning", "danger", "info"]) {
        expect(
          contrastRatio(c(`--color-${status}`), c(`--color-${status}-soft`)),
          status,
        ).toBeGreaterThanOrEqual(AA_TEXT);
      }
      expect(contrastRatio(c("--color-accent-text"), c("--color-accent-soft"))).toBeGreaterThanOrEqual(AA_TEXT);
    });

    it(`${name}: primary button and accent badge, at rest and on hover (accent/90)`, () => {
      expect(contrastRatio(WHITE, accent)).toBeGreaterThanOrEqual(AA_TEXT);
      for (const surface of surfaces) {
        expect(contrastRatio(WHITE, mixRgb(accent, c(surface), 0.1)), surface).toBeGreaterThanOrEqual(AA_TEXT);
      }
    });

    it(`${name}: danger button, at rest and on hover (danger/90)`, () => {
      expect(contrastRatio(c("--color-surface-1"), c("--color-danger"))).toBeGreaterThanOrEqual(AA_TEXT);
      for (const surface of surfaces) {
        expect(
          contrastRatio(c("--color-surface-1"), mixRgb(c("--color-danger"), c(surface), 0.1)),
          surface,
        ).toBeGreaterThanOrEqual(AA_TEXT);
      }
    });

    it(`${name}: hint text and placeholders (muted) on the field fill and the inset fill`, () => {
      for (const surface of ["--color-surface-2", "--color-surface-3"]) {
        expect(contrastRatio(c("--color-fg-muted"), c(surface))).toBeGreaterThanOrEqual(AA_TEXT);
      }
    });
  }

  it("the cyan badge is for unmigrated pages only: it reads on the legacy surface", () => {
    expect(html(h(Badge, { tone: "cyan" }, "x"))).toContain("bg-surface-1");
    expect(
      contrastRatio(tokenColor(HEX, "--color-neon-cyan"), tokenColor(HEX, "--color-surface-1")),
    ).toBeGreaterThanOrEqual(AA_TEXT);
  });
});

describe("Tailwind compiles every class the components render", () => {
  it("each rendered class produces a rule from globals.css", async () => {
    const markup = [
      ...(["primary", "secondary", "ghost", "danger"] as const).flatMap((variant) => [
        html(h(Button, { variant }, "x")),
        html(h(Button, { variant, loading: true }, "x")),
      ]),
      ...([1, 2, 3] as const).flatMap((level) =>
        (["sm", "md", "lg"] as const).map((radius) => html(h(Surface, { level, radius }))),
      ),
      ...(["neutral", "accent", "soft", "success", "warning", "danger", "info", "cyan"] as const).flatMap((tone) => [
        html(h(Badge, { tone }, "x")),
        html(h(Badge, { tone, outlined: true }, "x")),
      ]),
      html(h(Skeleton)),
      html(
        h(Field, { label: "a", hint: "b", error: "c", labelSuffix: "d" }, (control: FieldControlProps) =>
          h(Input, control),
        ),
      ),
      html(h(Field, { label: "a" }, (control: FieldControlProps) => h(Textarea, control))),
      html(h(Field, { label: "a" }, (control: FieldControlProps) => h(Select, control))),
    ].join("");
    const candidates = [...new Set(classesOf(markup))];
    expect(candidates.length).toBeGreaterThan(40);

    const require = createRequire(join(ROOT, "package.json"));
    const compiler = await compile(CSS, {
      base: dirname(CSS_PATH),
      loadStylesheet: async (id: string, base: string) => {
        const path = id === "tailwindcss" ? require.resolve("tailwindcss/index.css") : join(base, id);
        return { path, base: dirname(path), content: readFileSync(path, "utf8") };
      },
    });
    const css = compiler.build(candidates);
    const escape = (name: string) => name.replace(/[^A-Za-z0-9_-]/g, (char) => `\\${char}`);
    const missing = candidates.filter((name) => !css.includes(`.${escape(name)}`));
    expect(missing).toEqual([]);
  });
});
