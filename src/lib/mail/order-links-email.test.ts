import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendOrderLinksEmail } from "./tickets-email";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), sendMail: vi.fn(), requestOrigin: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));
vi.mock("@/i18n/navigation", () => ({ getPathname: ({ href }: { href: string }) => href }));
vi.mock("@/lib/site-origin", () => ({ siteOrigin: mocks.requestOrigin }));
vi.mock("@/lib/order-link-server", () => ({ orderLinkToken: () => "test-signed-token" }));
vi.mock("@/lib/ticket-signer-server", () => ({ ticketSigner: vi.fn() }));
vi.mock("@/lib/supabase/secret", () => ({ createSecretClient: () => ({ rpc: mocks.rpc }) }));
vi.mock("./send", () => ({ sendMail: mocks.sendMail }));

const EMAIL = "ana@example.test";
const ORDER = { orderId: "00000000-0000-4000-8000-00000000000a", reference: "ABC12345", eventTitle: "Test Event" };

describe("buyer recovery email origin", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.rpc.mockResolvedValue({ error: null });
    mocks.sendMail.mockResolvedValue({ status: "sent", providerId: null });
    mocks.requestOrigin.mockResolvedValue("https://other.example.test");
  });

  afterEach(() => vi.unstubAllEnvs());

  it("sends a link at the configured origin without consulting request headers", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://smartentry.example.test/app/");
    expect(await sendOrderLinksEmail(EMAIL, [ORDER])).toBe("sent");
    expect(mocks.sendMail).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      to: EMAIL,
      text: expect.stringContaining("https://smartentry.example.test/app/order/test-signed-token"),
    }));
    expect(mocks.requestOrigin).not.toHaveBeenCalled();
  });

  it("skips recovery delivery when no trusted origin is configured", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", undefined);
    expect(await sendOrderLinksEmail(EMAIL, [ORDER])).toBe("skipped");
    expect(mocks.requestOrigin).not.toHaveBeenCalled();
    expect(mocks.sendMail).not.toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("log_email", expect.objectContaining({
      p_order: ORDER.orderId, p_type: "order_links", p_status: "skipped", p_error: "no_site_url",
    }));
  });
});
