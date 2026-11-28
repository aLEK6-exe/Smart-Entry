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
import { describe, expect, it, vi } from "vitest";
import { AppShell } from "./app-shell";
import { Banner } from "./banner";
import { DataTable } from "./data-table";
import { EmptyState } from "./empty-state";
import { Icon, ICON_NAMES } from "./icon";
import { LocaleSwitch } from "./locale-switch";
import { NavLink } from "./nav-link";
import { PageHeader } from "./page-header";
import { ProgressRing } from "./progress-ring";
import { SalesChart } from "./sales-chart";
import { StatCard } from "./stat-card";
import { Tabs } from "./tabs";
import { textLinkClasses } from "./text-link";
import { ThemeToggle } from "./theme-toggle";

// NavLink and LocaleSwitch read the pathname and the locale from next-intl, which needs a running
// app. Here the pathname comes from this object and the Link is a plain anchor.
const nav = vi.hoisted(() => ({ pathname: "/dashboard/acme" }));

vi.mock("@/i18n/navigation", async () => {
  const { createElement } = await import("react");
  return {
    usePathname: () => nav.pathname,
    Link: ({ href, locale, prefetch, ...rest }: Record<string, unknown>) => {
      void prefetch;
      return createElement("a", { href: `${typeof locale === "string" ? `/${locale}` : ""}${String(href)}`, ...rest });
    },
  };
});

vi.mock("next-intl", () => ({ useLocale: () => "es" }));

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

  it("is 20 px unless the caller names a size, and never carries two sizes", () => {
    expect(classesOf(html(h(Icon, { name: "plus" })))).toContain("size-5");
    const sized = classesOf(html(h(Icon, { name: "plus", className: "mt-0.5 size-10" })));
    expect(sized).toContain("size-10");
    expect(sized).not.toContain("size-5");
    // A class that only contains the word is not a size.
    expect(classesOf(html(h(Icon, { name: "plus", className: "resize-none" })))).toContain("size-5");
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

  it("a total row is set apart from the rows it adds up", () => {
    const totals = html(
      h(DataTable, {
        caption: "Events",
        columns,
        rows: [...rows, { key: "total", cells: { name: "Total", sync: null, pending: "3" }, tone: "total" as const }],
      }),
    );
    expect(totals.match(/<tr class="[^"]*font-semibold/g)?.length).toBe(1);
    expect(markup).not.toMatch(/<tr class="[^"]*font-semibold/);
  });

  it("Tailwind compiles the classes of this task's components", async () => {
    const all = [
      markup,
      html(h(DataTable, { caption: "c", columns, rows: [{ key: "t", cells: { name: "Total" }, tone: "total" }] })),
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

describe("NavLink", () => {
  it("marks the item of the current page, and only that one", () => {
    nav.pathname = "/dashboard/acme/team";
    const team = html(h(NavLink, { href: "/dashboard/acme/team", label: "Team", icon: "users" }));
    const settings = html(h(NavLink, { href: "/dashboard/acme/settings", label: "Settings", icon: "settings" }));
    expect(team).toContain('aria-current="page"');
    expect(team).toContain("bg-accent-soft");
    expect(settings).not.toContain("aria-current");
    expect(settings).not.toContain("bg-accent-soft");
  });

  it("an explicit active wins over the pathname", () => {
    nav.pathname = "/dashboard/acme";
    expect(html(h(NavLink, { href: "/dashboard/acme?when=past", label: "Past", active: true, variant: "tab" }))).toContain(
      'aria-current="page"',
    );
    expect(html(h(NavLink, { href: "/dashboard/acme", label: "Upcoming", active: false, variant: "tab" }))).not.toContain(
      "aria-current",
    );
  });

  it("shows a count above zero and nothing for zero or none", () => {
    const base = { href: "/x", label: "Orders" };
    expect(html(h(NavLink, { ...base, count: 3 }))).toContain(">3<");
    expect(html(h(NavLink, { ...base, count: 0 }))).not.toContain(">0<");
    expect(html(h(NavLink, { ...base, count: null }))).not.toContain("rounded-full");
  });

  it("every variant is a 44 px target with a visible focus ring", () => {
    for (const variant of ["side", "bottom", "tab"] as const) {
      const markup = html(h(NavLink, { href: "/x", label: "X", variant }));
      expect(markup, variant).toMatch(/min-h-1[14]/);
      expect(markup, variant).toContain("focus-visible:outline-accent-text");
    }
  });
});

describe("Tabs", () => {
  it("is a labeled navigation with one link per item", () => {
    nav.pathname = "/dashboard/acme/events/1/orders";
    const markup = html(
      h(Tabs, {
        label: "Event sections",
        items: [
          { href: "/dashboard/acme/events/1", label: "Overview", exact: true },
          { href: "/dashboard/acme/events/1/orders", label: "Orders", count: 2 },
        ],
      }),
    );
    expect(markup).toMatch(/^<nav /);
    expect(markup).toContain('aria-label="Event sections"');
    expect(markup.match(/<a /g)?.length).toBe(2);
    expect(markup.match(/aria-current="page"/g)?.length).toBe(1);
    expect(markup).toContain(">2<");
    expect(markup).toContain("overflow-x-auto");
  });
});

describe("AppShell", () => {
  const items = [
    { href: "/dashboard/acme", label: "Events", icon: "calendar" as const, exact: true },
    { href: "/dashboard/acme/team", label: "Team", icon: "users" as const },
  ];
  const shell = () =>
    html(
      h(
        AppShell,
        {
          navLabel: "Main navigation",
          menuLabel: "Menu",
          moreLabel: "More",
          brand: h("span", { id: "brand" }, "Acme"),
          items,
          footer: h("span", { id: "footer" }, "Sign out"),
        },
        h("p", { id: "content" }, "Page"),
      ),
    );

  // An owner's seven sections: more than the phone tab bar's four places.
  const manyItems = [
    { href: "/dashboard/acme", label: "Overview", icon: "home" as const, exact: true },
    { href: "/dashboard/acme/events", label: "Events", icon: "calendar" as const },
    { href: "/dashboard/acme/orders", label: "Orders", icon: "receipt" as const },
    { href: "/dashboard/acme/tickets", label: "Tickets", icon: "ticket" as const },
    { href: "/dashboard/acme/analytics", label: "Analytics", icon: "chart" as const },
    { href: "/dashboard/acme/team", label: "Team", icon: "users" as const },
    { href: "/dashboard/acme/settings", label: "Settings", icon: "settings" as const },
  ];
  const bigShell = (shown = manyItems) =>
    html(
      h(
        AppShell,
        { navLabel: "Main navigation", menuLabel: "Menu", moreLabel: "More", brand: "Acme", items: shown, footer: "f" },
        "c",
      ),
    );
  /** The phone tab bar: the last navigation in the markup. */
  const bottomBar = (markup: string) => markup.slice(markup.lastIndexOf("<nav"));

  it("renders the sidebar, the phone header and the bottom bar around the content", () => {
    nav.pathname = "/dashboard/acme";
    const markup = shell();
    expect(markup).toContain("<aside");
    expect(markup.match(/aria-label="Main navigation"/g)?.length).toBe(2);
    expect(markup.match(/id="content"/g)?.length).toBe(1);
    // The brand and the footer are in the sidebar and again in the phone header.
    expect(markup.match(/id="brand"/g)?.length).toBe(2);
    expect(markup.match(/id="footer"/g)?.length).toBe(2);
    expect(markup).toContain('aria-label="Menu"');
  });

  it("its chrome opts in to the Daylight scope; the content area does not", () => {
    const markup = shell();
    expect(markup.match(/theme-app/g)?.length).toBe(3);
    expect(/<div class="[^"]*theme-app[^"]*">\s*<p id="content"/.test(markup)).toBe(false);
  });

  it("the phone tab bar fades what scrolls under it, and leaves room for itself and the fade", () => {
    const markup = shell();
    const bar = bottomBar(markup);
    // The fade: just above the bar, in the page's color, decoration only.
    const fade = /<div aria-hidden="true" class="([^"]*)"><\/div>/.exec(bar)?.[1] ?? "";
    expect(fade.split(" ")).toEqual(
      expect.arrayContaining([
        "pointer-events-none",
        "absolute",
        "bottom-full",
        "bg-linear-to-t",
        "from-page",
        "to-transparent",
      ]),
    );
    // The content keeps clear of the bar (56 px), the fade (24 px) and the phone's own inset.
    expect(markup).toContain("pb-[calc(5.5rem+env(safe-area-inset-bottom))]");
    expect(markup).toContain("lg:pb-0");
  });

  it("the caller's content classes land on the element that holds that room, so it wears the page's color", () => {
    const markup = html(
      h(
        AppShell,
        {
          navLabel: "n",
          menuLabel: "m",
          moreLabel: "o",
          brand: "b",
          items,
          footer: "f",
          contentClassName: "theme-app bg-page",
        },
        h("p", { id: "content" }, "Page"),
      ),
    );
    const content = /<div class="([^"]*)"><p id="content"/.exec(markup)?.[1] ?? "";
    expect(content.split(" ")).toEqual(
      expect.arrayContaining(["pb-[calc(5.5rem+env(safe-area-inset-bottom))]", "theme-app", "bg-page"]),
    );
  });

  it("each item is in the sidebar and in the bottom bar", () => {
    const markup = shell();
    expect(markup.match(/>Events</g)?.length).toBe(2);
    expect(markup.match(/>Team</g)?.length).toBe(2);
    expect(markup).not.toContain(">More<");
  });

  it("four sections fit the phone tab bar, so there is no More", () => {
    const markup = bigShell(manyItems.slice(0, 4));
    expect(markup).not.toContain("<details class=\"relative min-w-0 flex-1\"");
    expect(bottomBar(markup).match(/<a /g)?.length).toBe(4);
  });

  it("with more than four, the phone tab bar shows the first three and More, which holds the rest", () => {
    nav.pathname = "/dashboard/acme";
    const bar = bottomBar(bigShell());
    const [direct, more] = bar.split("<details");
    expect(direct?.match(/<a /g)?.length).toBe(3);
    for (const label of ["Overview", "Events", "Orders"]) expect(direct, label).toContain(`>${label}<`);
    expect(more).toContain(">More<");
    expect(more?.match(/<a /g)?.length).toBe(4);
    for (const label of ["Tickets", "Analytics", "Team", "Settings"]) expect(more, label).toContain(`>${label}<`);
    // The sidebar still lists all seven.
    expect(bigShell().match(/>Settings</g)?.length).toBe(2);
  });

  it("More is marked while one of the sections inside it is showing, and only then", () => {
    const summary = (markup: string) => /<summary class="([^"]*)"><svg[^>]*>.*?<\/svg><span[^>]*>More</.exec(bottomBar(markup))?.[1];
    nav.pathname = "/dashboard/acme/analytics";
    expect(summary(bigShell())).toContain("text-accent-text");
    nav.pathname = "/dashboard/acme/orders";
    expect(summary(bigShell())).toContain("text-fg-muted");
    expect(summary(bigShell())).not.toContain("text-accent-text");
  });

  it("More is a 44 px target with a visible focus ring", () => {
    const bar = bottomBar(bigShell());
    expect(bar).toMatch(/<summary class="[^"]*min-h-14/);
    expect(bar).toMatch(/<summary class="[^"]*focus-visible:outline-accent-text/);
  });
});

describe("LocaleSwitch", () => {
  it("links to the same page in the other language", () => {
    nav.pathname = "/dashboard/acme/team";
    const markup = html(h(LocaleSwitch, { label: "Change language" }));
    expect(markup).toContain('href="/en/dashboard/acme/team"');
    expect(markup).toContain(">English<");
    expect(markup).toContain('aria-label="Change language: English"');
    expect(markup).toContain("min-h-11");
  });

  it("Tailwind compiles the classes of the navigation components", async () => {
    nav.pathname = "/x";
    const all = [
      ...(["side", "bottom", "tab"] as const).flatMap((variant) => [
        html(h(NavLink, { href: "/x", label: "X", icon: "home", count: 2, variant })),
        html(h(NavLink, { href: "/y", label: "Y", variant })),
      ]),
      html(h(Tabs, { label: "t", items: [{ href: "/x", label: "X" }] })),
      html(h(AppShell, { navLabel: "n", menuLabel: "m", moreLabel: "o", brand: "b", items: [], footer: "f" }, "c")),
      html(
        h(
          AppShell,
          {
            navLabel: "n",
            menuLabel: "m",
            moreLabel: "o",
            brand: "b",
            footer: "f",
            items: ["a", "b", "c", "d", "e"].map((name) => ({ href: `/${name}`, label: name, icon: "home" as const })),
          },
          "c",
        ),
      ),
      html(h(LocaleSwitch, { label: "l" })),
    ].join("");
    expect(await missingClasses(all)).toEqual([]);
  });
});

describe("textLinkClasses", () => {
  it("a standalone link is a 44 px target; a link inside a sentence is always underlined", () => {
    const standalone = textLinkClasses().split(" ");
    expect(standalone).toContain("min-h-11");
    expect(standalone).toContain("hover:underline");
    expect(standalone).not.toContain("underline");

    const inline = textLinkClasses("inline").split(" ");
    expect(inline).toContain("underline");
    expect(inline).not.toContain("min-h-11");
  });

  it("both kinds wear the accent text color and the focus ring, and className goes last", () => {
    for (const kind of ["standalone", "inline"] as const) {
      const classes = textLinkClasses(kind, "ml-auto");
      expect(classes).toContain("text-accent-text");
      expect(classes).toContain("focus-visible:outline-2");
      expect(classes).toContain("focus-visible:outline-accent-text");
      expect(classes.endsWith(" ml-auto")).toBe(true);
    }
  });

  it("Tailwind compiles its classes", async () => {
    const markup = html(
      h("p", null, h("a", { className: textLinkClasses() }, "x"), h("a", { className: textLinkClasses("inline") }, "y")),
    );
    expect(await missingClasses(markup)).toEqual([]);
  });
});
