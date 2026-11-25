import { ed25519 } from "@noble/curves/ed25519.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { orderLinkPath, verifyOrderToken } from "@/lib/order-link";
import { publicEventPage } from "@/lib/public-event";
import { placeOrder } from "./actions";

const mocks = vi.hoisted(() => ({
  signer: vi.fn(), keys: vi.fn(), client: vi.fn(), event: vi.fn(), pageUrl: vi.fn(),
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("../load-event", () => ({ loadPublicEvent: mocks.event }));
vi.mock("@/lib/order-link-server", () => ({ orderLinkSigner: mocks.signer, orderLinkKeys: mocks.keys }));
vi.mock("@/lib/supabase/secret", () => ({ createSecretClient: mocks.client }));
vi.mock("@/lib/turnstile-server", () => ({ captchaEnforced: () => false, verifyCaptcha: vi.fn() }));
vi.mock("@/lib/page-url", () => ({ pageUrl: mocks.pageUrl }));

const EVENT = "00000000-0000-4000-8000-00000000000a";
const TYPE = "00000000-0000-4000-8000-00000000000b";
const ORDER = "00000000-0000-4000-8000-00000000000c";
const signer = { kid: 1, secretKey: new Uint8Array(32).fill(1) };
const keys = new Map([[1, ed25519.getPublicKey(signer.secretKey)]]);
const now = new Date("2027-01-01T18:00:00Z");
const page = publicEventPage({
  event: {
    id: EVENT, slug: "test-sale", title: "Test Sale", status: "published", currency: "PYG",
    starts_at: "2027-01-02T02:00:00Z", ends_at: "2027-01-02T06:00:00Z",
    timezone: "America/Asuncion", max_entries_per_order: 10, allow_separate: true,
    allow_group: true, recipient_names: "optional", organization: { name: "Test Team", slug: "test-team" },
  },
  ticket_types: [{
    id: TYPE, name: "General", price_minor: 10000, quantity: 10, committed: 0,
    min_per_order: 1, max_per_order: 10, sale_starts_at: null, sale_ends_at: null,
  }],
}, now);

function form() {
  const data = new FormData();
  data.set("slug", "test-sale");
  data.set("buyerName", "Ana");
  data.set("buyerEmail", "ana@example.test");
  data.set("buyerPhone", "+595 981 123456");
  data.set("locale", "en");
  data.set(`qty-${TYPE}`, "1");
  data.set(`mode-${TYPE}`, "separate");
  return data;
}

describe("checkout signing preflight", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    expect(page?.ticketTypes.types).toHaveLength(1);
    mocks.event.mockResolvedValue({ status: "ok", now, page });
    mocks.signer.mockReturnValue(signer);
    mocks.keys.mockReturnValue(keys);
  });

  it.each(["absent signer", "absent kid", "mismatched public key"])(
    "refuses to reserve stock with %s",
    async (failure) => {
      if (failure === "absent signer") mocks.signer.mockReturnValue(null);
      if (failure === "absent kid") mocks.keys.mockReturnValue(new Map());
      if (failure === "mismatched public key") {
        mocks.keys.mockReturnValue(new Map([[1, ed25519.getPublicKey(new Uint8Array(32).fill(2))]]));
      }
      expect(await placeOrder({ status: "idle" }, form())).toEqual({
        status: "error", error: "generic", field: null, lineTypeId: null,
      });
      expect(mocks.client).not.toHaveBeenCalled();
    },
  );

  it("returns a verifiable credential for the newly reserved order", async () => {
    const rpc = vi.fn(async () => ({
      data: { id: ORDER, event_id: EVENT, reference: "ABC12345", total_minor: 10000,
        currency: "PYG", expires_at: "2027-01-01T18:15:00Z" },
      error: null,
    }));
    const bank = {
      select: vi.fn(() => bank), eq: vi.fn(() => bank),
      maybeSingle: vi.fn(async () => ({ data: null })),
    };
    mocks.client.mockReturnValue({ rpc, from: vi.fn(() => bank) });
    mocks.pageUrl.mockImplementation(async (path: string) => `https://smartentry.test/en${path}`);
    const referred = form();
    referred.set("rrppCode", " promo123 ");
    referred.set("ticketType", TYPE);
    mocks.event.mockImplementation(async (_slug, type, referral) => ({
      status: "ok", now, page: type === TYPE && referral === "PROMO123"
        ? page
        : { ...page, ticketTypes: { types: [], unreadable: 0 } },
    }));
    const result = await placeOrder({ status: "idle" }, referred);

    expect(rpc).toHaveBeenCalledExactlyOnceWith(
      "create_order", expect.objectContaining({ p_event: EVENT, p_rrpp_code: "PROMO123" }),
    );
    expect(result.status).toBe("placed");
    if (result.status !== "placed") throw new Error("Checkout refused a valid signer");
    expect(verifyOrderToken(result.order.orderToken, { keys })).toEqual({ ok: true, kid: 1, orderId: ORDER });
    expect(mocks.pageUrl).toHaveBeenCalledExactlyOnceWith(orderLinkPath(result.order.orderToken), "en");
  });

  it("refuses to reserve a private type missing from the current event projection", async () => {
    const guessed = form();
    guessed.set("ticketType", TYPE);
    guessed.set("rrppCode", "UNKNOWN");
    mocks.event.mockResolvedValue({
      status: "ok", now, page: { ...page, ticketTypes: { types: [], unreadable: 0 } },
    });
    expect(await placeOrder({ status: "idle" }, guessed)).toEqual({
      status: "error", error: "ticket_type_not_available", field: null, lineTypeId: TYPE,
    });
    expect(mocks.client).not.toHaveBeenCalled();
  });
});
