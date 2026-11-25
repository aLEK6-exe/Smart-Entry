import { beforeEach, describe, expect, it, vi } from "vitest";
import { requestOrderLinks } from "./actions";

const mocks = vi.hoisted(() => ({ client: vi.fn(), send: vi.fn() }));
vi.mock("@/lib/supabase/secret", () => ({ createSecretClient: mocks.client }));
vi.mock("@/lib/mail/tickets-email", () => ({ sendOrderLinksEmail: mocks.send }));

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
  readOrders = { data: orders, error: null } as { data: unknown; error: unknown },
  readLog = { data: [], error: null } as { data: unknown; error: unknown },
} = {}) {
  const orderQuery = {
    select: vi.fn(() => orderQuery), eq: vi.fn(() => orderQuery),
    order: vi.fn(() => orderQuery), limit: vi.fn(async () => readOrders),
  };
  const logQuery = {
    select: vi.fn(() => logQuery), eq: vi.fn(() => logQuery),
    gte: vi.fn(() => logQuery), in: vi.fn(async () => readLog),
  };
  const from = vi.fn((table: string) => table === "orders" ? orderQuery : logQuery);
  mocks.client.mockReturnValue({ from });
  return { from, orderQuery, logQuery };
}

describe("public order link recovery", () => {
  beforeEach(() => vi.resetAllMocks());

  it.each([
    { data: null, error: { message: "connection failed" } },
    { data: [], error: { message: "connection failed" } },
    { data: {}, error: null },
    { data: [{}], error: null },
  ])("keeps the generic response and skips email when cooldown cannot be verified", async (readLog) => {
    setup({ readLog });
    expect(await request()).toEqual({ status: "sent" });
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("skips delivery when the order lookup fails", async () => {
    const { from } = setup({ readOrders: { data: orders, error: { message: "read failed" } } });
    expect(await request()).toEqual({ status: "sent" });
    expect(from).toHaveBeenCalledExactlyOnceWith("orders");
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("filters recent successful sends and only delivers links to the looked-up buyer", async () => {
    const { orderQuery, logQuery } = setup({ readLog: { data: [{ order_id: ORDER }], error: null } });
    expect(await request()).toEqual({ status: "sent" });
    expect(orderQuery.eq).toHaveBeenCalledExactlyOnceWith("buyer_email", EMAIL);
    expect(orderQuery.limit).toHaveBeenCalledExactlyOnceWith(10);
    expect(logQuery.eq.mock.calls).toEqual([["type", "order_links"], ["status", "sent"]]);
    expect(logQuery.in).toHaveBeenCalledExactlyOnceWith("order_id", [ORDER, OTHER]);
    expect(mocks.send).toHaveBeenCalledExactlyOnceWith(EMAIL, [
      { orderId: OTHER, reference: "BCD23456", eventTitle: "Second event" },
    ]);
  });
});
