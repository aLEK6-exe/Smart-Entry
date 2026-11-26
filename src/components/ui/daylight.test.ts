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
import { Banner } from "./banner";
import { DataTable } from "./data-table";
import { EmptyState } from "./empty-state";
import { Icon, ICON_NAMES } from "./icon";
import { PageHeader } from "./page-header";
import { ProgressRing } from "./progress-ring";
import { SalesChart } from "./sales-chart";
import { StatCard } from "./stat-card";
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

describe("PageHeader, StatCard, EmptyState", () => {
  it("PageHeader: the page's h1, with the optional subtitle, badge and actions", () => {
    const full = html(
      h(PageHeader, {
        title: "Neon Nights",
        subtitle: "Sat, Dec 12",
        badge: h("span", { id: "badge" }, "Published"),
        actions: h("a", { href: "/x" }, "New"),
      }),
    );
    expect(full).toMatch(/^<header /);
    expect(full).toMatch(/<h1[^>]*>Neon Nights<\/h1>/);
    expect(full).toContain("Sat, Dec 12");
    expect(full).toContain('id="badge"');
    expect(full).toContain('href="/x"');
    const bare = html(h(PageHeader, { title: "Team" }));
    expect(bare).not.toContain("<p");
    expect(bare.match(/<div/g)?.length).toBe(2);
  });

  it("StatCard: label, value, and the optional hint, icon and action", () => {
    const full = html(
      h(StatCard, {
        label: "Revenue",
        value: "PYG 150.000",
        hint: "3 approved orders",
        icon: "coins",
        tone: "success",
        action: h("a", { href: "/orders" }, "Review"),
      }),
    );
    expect(full).toContain("Revenue");
    expect(full).toContain("PYG 150.000");
    expect(full).toContain("3 approved orders");
    expect(full).toContain("bg-success-soft");
    expect(full).toContain("<svg");
    expect(full).toContain('href="/orders"');
    expect(full).toContain("elevation-card");
    const bare = html(h(StatCard, { label: "Check-ins", value: "0" }));
    expect(bare).not.toContain("<svg");
    expect(bare).toContain("tabular-nums");
  });

  it("EmptyState: a title at the level asked for, an optional sentence and action", () => {
    const markup = html(h(EmptyState, { title: "No events yet", body: "They show up here." }));
    expect(markup).toMatch(/<h2[^>]*>No events yet<\/h2>/);
    expect(markup).toContain("They show up here.");
    expect(html(h(EmptyState, { title: "x", headingLevel: 3 }))).toMatch(/<h3[^>]*>x<\/h3>/);
    expect(html(h(EmptyState, { title: "x", action: h("a", { href: "/new" }, "New") }))).toContain('href="/new"');
  });
});

describe("Banner", () => {
  it("each tone has its own look, and none borrows another's color", () => {
    const tones = (["info", "success", "warning", "danger"] as const).map((tone) =>
      html(h(Banner, { tone }, "x")),
    );
    expect(new Set(tones).size).toBe(4);
    expect(tones[2]).toContain("bg-warning-soft");
    expect(tones[2]).not.toContain("danger");
    expect(tones[3]).toContain("bg-danger-soft");
    expect(tones[3]).toContain("text-danger");
    expect(tones[3]).not.toContain("warning");
  });

  it("carries the role it is given, and none by default", () => {
    expect(html(h(Banner, { role: "alert" }, "x"))).toContain('role="alert"');
    expect(html(h(Banner, null, "x"))).not.toContain("role=");
  });

  it("is a link when it has an href, with a visible focus ring", () => {
    const markup = html(h(Banner, { tone: "danger", role: "alert", href: "/report#alerts" }, "2 alerts"));
    expect(markup).toMatch(/^<a /);
    expect(markup).toContain('href="/report#alerts"');
    expect(markup).toContain("2 alerts");
    expect(markup).toContain("focus-visible:outline-2");
    expect(html(h(Banner, null, "x"))).toMatch(/^<div /);
  });
});

describe("DataTable", () => {
  const columns = [
    { key: "name", header: "Name" },
    { key: "sync", header: "Last sync" },
    { key: "pending", header: "Pending", align: "end" as const },
  ];
  const rows = [
    { key: "a", cells: { name: "Phone A", sync: "5:59 PM", pending: "0" } },
    { key: "b", cells: { name: "Phone B", sync: null, pending: "3" }, tone: "warning" as const },
  ];
  const markup = html(h(DataTable, { caption: "Devices", columns, rows }));

  it("is a real table with a caption and column headers", () => {
    expect(markup).toMatch(/^<table /);
    expect(markup).toContain("<caption");
    expect(markup).toContain(">Devices</caption>");
    expect(markup.match(/<th /g)?.length).toBe(3);
    expect(markup).toContain('scope="col"');
  });

  it("labels every cell for the stacked phone layout", () => {
    expect(markup.match(/data-label="Name"/g)?.length).toBe(2);
    expect(markup.match(/data-label="Pending"/g)?.length).toBe(2);
    expect(markup).toContain("before:content-[attr(data-label)]");
    expect(markup).toContain("md:table-cell");
  });

  it("an empty cell draws no line on phone", () => {
    expect(markup).toMatch(/data-label="Last sync" class="hidden md:table-cell/);
    expect(markup.match(/class="hidden md:table-cell/g)?.length).toBe(1);
  });

  it("a warning row wears the warning fill, the others do not", () => {
    expect(markup.match(/bg-warning-soft/g)?.length).toBe(1);
  });

  it("Tailwind compiles the classes of this task's components", async () => {
    const all = [
      markup,
      html(h(PageHeader, { title: "a", subtitle: "b", badge: "c", actions: "d" })),
      html(h(StatCard, { label: "a", value: "b", hint: "c", icon: "coins", tone: "warning", action: "d" })),
      html(h(StatCard, { label: "a", value: "b", icon: "chart", tone: "info" })),
      html(h(StatCard, { label: "a", value: "b", icon: "chart" })),
      html(h(EmptyState, { title: "a", body: "b", action: "c" })),
      ...(["info", "success", "warning", "danger"] as const).map((tone) =>
        html(h(Banner, { tone, href: "/x" }, "x")),
      ),
    ].join("");
    expect(await missingClasses(all)).toEqual([]);
  });
});

describe("SalesChart", () => {
  const points = [
    { label: "Dec 12", value: 4 },
    { label: "Dec 13", value: 9 },
    { label: "Dec 14", value: 2 },
  ];
  const markup = html(h(SalesChart, { summary: "15 entries sold across 3 days", points, emptyText: "No sales yet." }));

  it("is an image with a text description, in the accent color", () => {
    expect(markup).toMatch(/^<figure /);
    expect(markup).toContain('role="img"');
    expect(markup).toContain('aria-label="15 entries sold across 3 days"');
    expect(markup).toContain("text-accent");
    expect(markup).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });

  it("draws the area, the line and one dot per day, and names the first and last day", () => {
    expect(markup.match(/<path /g)?.length).toBe(2);
    expect(markup.match(/<circle /g)?.length).toBe(3);
    expect(markup).toContain("Dec 12");
    expect(markup).toContain("Dec 14");
    expect(markup).not.toContain("Dec 13");
  });

  it("drops the dots when there are many days", () => {
    const many = Array.from({ length: 20 }, (_, index) => ({ label: `d${index}`, value: index }));
    const long = html(h(SalesChart, { summary: "s", points: many, emptyText: "e" }));
    expect(long).not.toContain("<circle");
  });

  it("says so in words when there is nothing to draw", () => {
    const empty = html(h(SalesChart, { summary: "s", points: [], emptyText: "No sales yet." }));
    expect(empty).toMatch(/^<p /);
    expect(empty).toContain("No sales yet.");
    expect(empty).not.toContain("<svg");
  });
});

describe("ProgressRing", () => {
  it("is an image with a text description and shows the formatted value", () => {
    const markup = html(h(ProgressRing, { fraction: 0.68, valueText: "68%", label: "852 of 1,248 entries admitted" }));
    expect(markup).toContain('role="img"');
    expect(markup).toContain('aria-label="852 of 1,248 entries admitted"');
    expect(markup).toContain(">68%<");
    expect(markup.match(/<circle /g)?.length).toBe(2);
    expect(markup).toContain("stroke-dasharray");
  });

  it("draws only the track at zero, so no dot shows", () => {
    const markup = html(h(ProgressRing, { fraction: 0, valueText: "0%", label: "x" }));
    expect(markup.match(/<circle /g)?.length).toBe(1);
  });

  it("Tailwind compiles the classes of both charts", async () => {
    const all = [
      html(h(SalesChart, { summary: "s", points: [{ label: "a", value: 1 }, { label: "b", value: 2 }], emptyText: "e" })),
      html(h(SalesChart, { summary: "s", points: [], emptyText: "e" })),
      html(h(ProgressRing, { fraction: 0.5, valueText: "50%", label: "x" })),
    ].join("");
    expect(await missingClasses(all)).toEqual([]);
  });
});
