import { ed25519 } from "@noble/curves/ed25519.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { signTicketToken } from "@/lib/ticket-token";
import TicketPage, { generateMetadata } from "./page";

const mocks = vi.hoisted(() => ({ client: vi.fn(), keys: vi.fn(), qr: vi.fn() }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key, setRequestLocale: vi.fn() }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("Not found"); } }));
vi.mock("@/i18n/navigation", () => ({ Link: vi.fn() }));
vi.mock("@/lib/order-link-server", () => ({ orderLinkToken: () => null }));
vi.mock("@/lib/supabase/secret", () => ({ createSecretClient: mocks.client }));
vi.mock("@/lib/ticket-signer-server", () => ({ ticketPublicKeys: mocks.keys, ticketSigner: () => null }));
vi.mock("@/lib/ticket-qr", () => ({ ticketQrSvg: mocks.qr }));

const EVENT = "00000000-0000-4000-8000-00000000000a";
const TICKET = "00000000-0000-4000-8000-00000000000b";
const ORDER = "00000000-0000-4000-8000-00000000000c";
const OTHER = "00000000-0000-4000-8000-00000000000d";
const claims = { eventId: EVENT, ticketId: TICKET, entries: 2 };
const signer = { kid: 1, secretKey: new Uint8Array(32).fill(1) };

function props(token: string) {
  return { params: Promise.resolve({ locale: "en", token }) };
}

function setup() {
  const filters = new Map<string, unknown>();
  const primary = {
    select: vi.fn(() => primary),
    eq: vi.fn((key: string, value: unknown) => {
      filters.set(key, value);
      return primary;
    }),
    maybeSingle: vi.fn(async () => ({
      error: null,
      data: filters.get("id") === TICKET && filters.get("event_id") === EVENT && filters.get("entries") === 2
        ? {
            id: TICKET, order_id: ORDER, holder_name: "Ana", entries: 2, entries_used: 0, status: "issued",
            ticket_types: { name: "General", perk_label: null }, orders: { reference: "ABC12345" },
            events: { id: EVENT, title: "Test Hall", starts_at: "2027-01-01T12:00:00Z",
              ends_at: "2027-01-01T18:00:00Z",
              timezone: "America/Asuncion", venue_name: null, address: null },
          }
        : null,
    })),
  };
  const siblings = {
    select: vi.fn(() => siblings),
    eq: vi.fn(async () => ({ data: [] })),
  };
  const from = vi.fn().mockReturnValueOnce(primary).mockReturnValueOnce(siblings);
  mocks.client.mockReturnValue({ from });
  return { from, siblings };
}

describe("ticket page authorization", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.keys.mockReturnValue(new Map([[1, ed25519.getPublicKey(signer.secretKey)]]));
    mocks.qr.mockResolvedValue("<svg/>");
  });

  it("rejects an invalid signature before privileged reads", async () => {
    const token = signTicketToken(claims, { ...signer, secretKey: new Uint8Array(32).fill(2) });
    await expect(TicketPage(props(token))).rejects.toThrow("Not found");
    expect(mocks.client).not.toHaveBeenCalled();
  });

  it.each([{ eventId: OTHER }, { ticketId: OTHER }, { entries: 1 }])(
    "rejects signed claims that do not match the stored ticket: %j",
    async (overrides) => {
      const { from } = setup();
      const token = signTicketToken({ ...claims, ...overrides }, signer);
      await expect(TicketPage(props(token))).rejects.toThrow("Not found");
      expect(from).toHaveBeenCalledExactlyOnceWith("tickets");
      expect(mocks.qr).not.toHaveBeenCalled();
    },
  );

  it("renders the signed QR and limits the sibling read to the ticket's stored order", async () => {
    const { siblings } = setup();
    const token = signTicketToken(claims, signer);
    await expect(TicketPage(props(token))).resolves.toBeTruthy();
    expect(mocks.qr).toHaveBeenCalledExactlyOnceWith(token);
    expect(siblings.eq).toHaveBeenCalledExactlyOnceWith("order_id", ORDER);
    expect(await generateMetadata(props(token))).toMatchObject({
      referrer: "no-referrer", robots: { index: false },
    });
  });
});
