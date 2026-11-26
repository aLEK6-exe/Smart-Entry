import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { OrgEventCard, type OrgEventCardProps } from "./org-event-card";

vi.mock("@/i18n/navigation", async () => {
  const { createElement: create } = await import("react");
  return {
    Link: ({ href, prefetch, ...rest }: Record<string, unknown>) => {
      void prefetch;
      return create("a", { href: String(href), ...rest });
    },
  };
});

const BASE: OrgEventCardProps = {
  title: "Neon Nights",
  href: "/dashboard/acme/events/1",
  coverUrl: null,
  status: { label: "Published", tone: "success" },
  when: "Sat, Dec 12, 2026, 10:00 PM GMT-3",
  timeZone: "America/Asuncion",
  awaiting: null,
  actions: [],
};

function card(overrides: Partial<OrgEventCardProps> = {}): string {
  return renderToStaticMarkup(createElement(OrgEventCard, { ...BASE, ...overrides }));
}

describe("OrgEventCard", () => {
  it("is a list item with the title, the status, the date and the timezone", () => {
    const markup = card();
    expect(markup).toMatch(/^<li /);
    expect(markup).toContain("Neon Nights");
    expect(markup).toContain("Published");
    expect(markup).toContain("bg-success-soft");
    expect(markup).toContain("Sat, Dec 12, 2026, 10:00 PM GMT-3");
    expect(markup).toContain("America/Asuncion");
  });

  it("the title is a link only for someone who may open the event", () => {
    expect(card()).toContain('<a href="/dashboard/acme/events/1"');
    const plain = card({ href: null });
    expect(plain).not.toContain("<a ");
    expect(plain).toContain("Neon Nights");
  });

  it("shows the cover when there is one and a placeholder when there is not", () => {
    const withCover = card({ coverUrl: "https://files.example.test/cover.jpg" });
    expect(withCover).toContain('<img src="https://files.example.test/cover.jpg"');
    expect(withCover).toContain('alt=""');
    expect(card()).not.toContain("<img");
    expect(card()).toContain("bg-accent-soft");
  });

  it("shows the awaiting count only when there is one", () => {
    expect(card({ awaiting: "3 to review" })).toContain("3 to review");
    expect(card()).not.toContain("bg-warning-soft");
  });

  it("each action is a 44 px link, and the children follow them", () => {
    const markup = card({
      actions: [
        { href: "/dashboard/acme/events/1/orders", label: "Review payments" },
        { href: "/dashboard/acme/events/1/edit", label: "Edit" },
      ],
      children: createElement("p", { id: "rrpp" }, "Your link"),
    });
    expect(markup).toContain('href="/dashboard/acme/events/1/orders"');
    expect(markup).toContain(">Review payments<");
    expect(markup).toContain(">Edit<");
    expect(markup.match(/min-h-11/g)?.length).toBe(2);
    expect(markup).toContain('id="rrpp"');
  });
});
