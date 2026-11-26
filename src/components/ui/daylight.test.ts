// UI redesign (2026-11-26): tests of the Daylight components in src/components/ui. Same style as
// ui.test.ts: no JSX (Vitest only picks up .test.ts), elements built with createElement and
// rendered to a string with react-dom/server. The last test of each block compiles globals.css
// with Tailwind and checks that every class the components render produces a rule.

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { compile } from "tailwindcss";
import { describe, expect, it } from "vitest";
import { Icon, ICON_NAMES } from "./icon";
import { ThemeToggle } from "./theme-toggle";

type Make = (
  type: React.ElementType,
  props?: Record<string, unknown> | null,
  ...children: unknown[]
) => React.ReactElement;
const h = createElement as unknown as Make;

const ROOT = process.cwd();
const CSS_PATH = join(ROOT, "src/app/globals.css");
const CSS = readFileSync(CSS_PATH, "utf8");

function html(element: React.ReactElement): string {
  return renderToStaticMarkup(element);
}

function classesOf(markup: string): string[] {
  return [...markup.matchAll(/class="([^"]*)"/g)].flatMap((match) =>
    (match[1] ?? "").split(/\s+/).filter(Boolean),
  );
}

/** The classes of the markup that Tailwind does not turn into a rule. Empty means all are known. */
async function missingClasses(markup: string): Promise<string[]> {
  const candidates = [...new Set(classesOf(markup.replaceAll("&amp;", "&")))];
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
  return candidates.filter((name) => !css.includes(`.${escape(name)}`));
}

describe("Icon", () => {
  it("is decorative: hidden from assistive tech, drawn in the current text color", () => {
    const markup = html(h(Icon, { name: "calendar" }));
    expect(markup).toMatch(/^<svg /);
    expect(markup).toContain('aria-hidden="true"');
    expect(markup).toContain('stroke="currentColor"');
    expect(markup).toContain("size-5");
  });

  it("every name draws at least one path, and a className is added", () => {
    expect(ICON_NAMES.length).toBeGreaterThan(15);
    for (const name of ICON_NAMES) {
      expect(html(h(Icon, { name })), name).toContain("<path");
    }
    expect(html(h(Icon, { name: "plus", className: "size-10" }))).toContain("size-10");
  });

  it("Tailwind compiles its classes", async () => {
    expect(await missingClasses(html(h(Icon, { name: "plus", className: "size-10 mt-0.5" })))).toEqual([]);
  });
});

describe("ThemeToggle", () => {
  const names = { system: "Auto", light: "Light", dark: "Dark" };

  it("renders the system choice on the server, as a real button with a 44 px target", () => {
    const markup = html(h(ThemeToggle, { label: "Theme", names }));
    expect(markup).toMatch(/^<button /);
    expect(markup).toContain('type="button"');
    expect(markup).toContain('aria-label="Theme: Auto"');
    expect(markup).toContain(">Auto<");
    expect(markup).toContain("min-h-11");
    expect(markup).toContain("focus-visible:outline-accent-text");
  });

  it("Tailwind compiles its classes", async () => {
    expect(await missingClasses(html(h(ThemeToggle, { label: "Theme", names })))).toEqual([]);
  });
});
