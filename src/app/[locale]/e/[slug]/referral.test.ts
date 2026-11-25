import { NextIntlClientProvider } from "next-intl";
import { createElement, type ReactNode } from "react";
import { prerender } from "react-dom/static";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import messages from "../../../../../messages/en.app.json";
import CheckoutPage from "./checkout/page";
import EventPage, { generateMetadata as eventMetadata } from "./page";
import TypePage, { generateMetadata as typeMetadata } from "./t/[typeId]/page";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({}),
  notFound: () => { throw new Error("Not found"); },
}));
vi.mock("next-intl/server", () => ({
  getTranslations: async () => (key: string) => key,
  setRequestLocale: () => {},
}));
vi.mock("@/i18n/navigation", () => ({
  Link: (props: { href: string; children: ReactNode }) => createElement("a", props),
  getPathname: ({ href }: { href: string }) => `/en${href}`,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc }) }));

const GENERAL = "00000000-0000-4000-8000-00000000000a";
const PROMOTER = "00000000-0000-4000-8000-00000000000b";
const DIRECT = "00000000-0000-4000-8000-00000000000c";
const CODE = "PROMO123";
const BASE_URL = "https://smartentry.test/en/e/rrpp-test";
const event = {
  id: "00000000-0000-4000-8000-000000000001", slug: "rrpp-test", title: "Test Hall",
  description: null, cover_image_path: null, starts_at: "2027-01-02T02:00:00Z",
  ends_at: "2027-01-02T06:00:00Z", timezone: "America/Asuncion", venue_name: "Test Venue",
  address: null, map_url: null, category: null, city: null, status: "published", currency: "PYG",
  max_entries_per_order: 10, allow_separate: true, allow_group: true, recipient_names: "optional",
  organization: { name: "Test Team", slug: "test-team" },
};
const stock = {
  description: null, quantity: 10, committed: 0, sale_starts_at: null, sale_ends_at: null,
  min_per_order: 1, max_per_order: 10, perk_label: null,
};
const general = { ...stock, id: GENERAL, name: "General Entry", price_minor: 10000 };
const promoter = { ...stock, id: PROMOTER, name: "Promoter Entry", price_minor: 5000 };
const direct = { ...stock, id: DIRECT, name: "Link Entry", price_minor: 8000 };
const params = { locale: "en", slug: "rrpp-test" };

function props(query: { r?: string; t?: string } = {}) {
  return { params: Promise.resolve(params), searchParams: Promise.resolve(query) };
}

function typeProps(typeId: string, r?: string) {
  return { params: Promise.resolve({ ...params, typeId }), searchParams: Promise.resolve({ r }) };
}

async function render(page: ReactNode) {
  const providerProps = { locale: "en", messages, children: page };
  const { prelude } = await prerender(createElement(NextIntlClientProvider, providerProps));
  return new Response(prelude).text();
}

describe("RRPP ticket routes", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-01T18:00:00Z"));
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://smartentry.test");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://supabase.test");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "test");
    rpc.mockImplementation(async (name, { p_slug, p_ticket_type, p_rrpp_code }) => {
      if (name !== "get_public_event" || p_slug !== event.slug) return { data: null, error: null };
      const types = p_rrpp_code === CODE ? [general, promoter] : [general];
      const ticketTypes = p_ticket_type === null
        ? types
        : [...types, direct].filter((type) => type.id === p_ticket_type);
      return { data: { event, ticket_types: ticketTypes }, error: null };
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("shows the additional ticket on the event page and in checkout", async () => {
    const pageProps = props({ r: " promo123 " });
    const listing = await render(await EventPage(pageProps));
    expect(listing).toContain("Promoter Entry");
    expect(listing).toContain('href="/e/rrpp-test/checkout?r=PROMO123"');

    const checkout = await render(await CheckoutPage(pageProps));
    expect(checkout).toContain("General Entry");
    expect(checkout).toContain("Promoter Entry");
    expect(checkout).toContain('name="rrppCode" value="PROMO123"');
  });

  it("preserves referral access through a direct type link and its checkout", async () => {
    const type = await render(await TypePage(typeProps(PROMOTER, CODE)));
    expect(type).toContain("Promoter Entry");
    expect(type).toContain(`href="/e/rrpp-test/checkout?t=${PROMOTER}&amp;r=PROMO123"`);
    const checkout = await render(await CheckoutPage(props({ t: PROMOTER, r: CODE })));
    expect(checkout).toContain("Promoter Entry");
    expect(checkout).not.toContain("General Entry");
  });

  it("keeps ordinary checkout available when the code does not grant access", async () => {
    const checkout = await render(await CheckoutPage(props({ r: "UNKNOWN" })));
    expect(checkout).toContain("General Entry");
    expect(checkout).not.toContain("Promoter Entry");
    const type = await render(await TypePage(typeProps(PROMOTER, "UNKNOWN")));
    expect(type).toContain("linkUnavailableTitle");
    expect(type).not.toContain("Promoter Entry");
  });

  it("uses public metadata on a referred event or private ticket link", async () => {
    const listing = await eventMetadata(props({ r: CODE }));
    const type = await typeMetadata(typeProps(PROMOTER, CODE));
    expect(listing.alternates?.canonical).toBe(BASE_URL);
    expect(type).toEqual(listing);
  });

  it("keeps a link-only ticket directly accessible with its own preview", async () => {
    const link = typeProps(DIRECT);
    expect(await render(await TypePage(link))).toContain("Link Entry");
    const metadata = await typeMetadata(link);
    expect(metadata.title).toBe("Link Entry · Test Hall");
    expect(metadata.alternates?.canonical).toBe(`${BASE_URL}/t/${DIRECT}`);
  });
});
