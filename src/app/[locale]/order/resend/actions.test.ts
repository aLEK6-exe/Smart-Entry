import { beforeEach, describe, expect, it, vi } from "vitest";
import { requestOrderLinks } from "./actions";

const mocks = vi.hoisted(() => ({ client: vi.fn(), send: vi.fn(), headers: vi.fn() }));
vi.mock("@/lib/supabase/secret", () => ({ createSecretClient: mocks.client }));
vi.mock("@/lib/mail/tickets-email", () => ({ sendOrderLinksEmail: mocks.send }));
vi.mock("next/headers", () => ({ headers: mocks.headers }));

const ORDER = "00000000-0000-4000-8000-00000000000a";
const OTHER = "00000000-0000-4000-8000-00000000000b";
const EMAIL = "ana@example.test";
const orders = [
  { id: ORDER, reference: "ABC12345", events: { title: "First event" } },
  { id: OTHER, reference: "BCD23456", events: { title: "Second event" } },
];

function request() {
  const form = new FormData();
  form.set("email", `  ${EMAIL.toUpperCase()}  `);
  return requestOrderLinks({ status: "idle" }, form);
}

function setup({
  allowed = { data: true, error: null } as { data: unknown; error: unknown },
  readOrders = { data: orders, error: null } as { data: unknown; error: unknown },
  claimed = { data: [ORDER, OTHER], error: null } as { data: unknown; error: unknown },
  forwardedFor = "203.0.113.5, 10.0.0.1",
} = {}) {
  const orderQuery = {
    select: vi.fn(() => orderQuery), eq: vi.fn(() => orderQuery),
    order: vi.fn(() => orderQuery), limit: vi.fn(async () => readOrders),
  };
  const rpc = vi.fn(async (name: string) => name === "allow_order_link_attempt" ? allowed : claimed);
  const from = vi.fn(() => orderQuery);
  mocks.client.mockReturnValue({ from, rpc });
  mocks.headers.mockResolvedValue({ get: (name: string) => name === "x-forwarded-for" ? forwardedFor : null });
  return { from, orderQuery, rpc };
}

describe("public order link recovery", () => {
  beforeEach(() => vi.resetAllMocks());

  it("answers the same sentence and does not look up orders when the attempt is refused", async () => {
    const { from, rpc } = setup({ allowed: { data: false, error: null } });
    expect(await request()).toEqual({ status: "sent" });
    expect(rpc).toHaveBeenCalledExactlyOnceWith("allow_order_link_attempt", { p_buyer_ip: "203.0.113.5" });
    expect(from).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it.each([
    { data: null, error: { message: "connection failed" } },
    { data: "yes", error: null },
  ])("does not look up orders when the attempt cannot be verified", async (allowed) => {
    const { from } = setup({ allowed });
    expect(await request()).toEqual({ status: "sent" });
    expect(from).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("does not count an address when the proxy header is absent", async () => {
    const { rpc } = setup({ forwardedFor: null as unknown as string });
    expect(await request()).toEqual({ status: "sent" });
    expect(rpc).toHaveBeenCalledWith("allow_order_link_attempt", { p_buyer_ip: null });
  });

  it("skips delivery when the order lookup fails", async () => {
    const { rpc } = setup({ readOrders: { data: orders, error: { message: "read failed" } } });
    expect(await request()).toEqual({ status: "sent" });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it.each([
    { data: null, error: { message: "connection failed" } },
    { data: "nope", error: null },
    { data: ["not-a-uuid"], error: null },
  ])("keeps the generic response and skips email when the claim cannot be verified", async (claimed) => {
    setup({ claimed });
    expect(await request()).toEqual({ status: "sent" });
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("sends only the orders the claim returned, to the looked-up buyer", async () => {
    const { orderQuery, rpc } = setup({ claimed: { data: [OTHER], error: null } });
    expect(await request()).toEqual({ status: "sent" });
    expect(orderQuery.eq).toHaveBeenCalledExactlyOnceWith("buyer_email", EMAIL);
    expect(orderQuery.limit).toHaveBeenCalledExactlyOnceWith(10);
    expect(rpc).toHaveBeenLastCalledWith("claim_order_link_sends", { p_orders: [ORDER, OTHER] });
    expect(mocks.send).toHaveBeenCalledExactlyOnceWith(EMAIL, [
      { orderId: OTHER, reference: "BCD23456", eventTitle: "Second event" },
    ]);
  });
});
