import { beforeEach, describe, expect, it, vi } from "vitest";
import { requestOrderLinks } from "./actions";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), send: vi.fn() }));
vi.mock("@/lib/supabase/secret", () => ({ createSecretClient: () => ({ rpc: mocks.rpc }) }));
vi.mock("@/lib/mail/tickets-email", () => ({ sendOrderLinksEmail: mocks.send }));

const ORDER = "00000000-0000-4000-8000-00000000000a";
const EMAIL = "ana@example.test";
const claim = { order_id: ORDER, reference: "ABC12345", event_title: "First event" };

function request() {
  const form = new FormData();
  form.set("email", `  ${EMAIL.toUpperCase()}  `);
  return requestOrderLinks({ status: "idle" }, form);
}

describe("public order link recovery", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.rpc.mockResolvedValue({ data: [claim], error: null });
    mocks.send.mockResolvedValue("sent");
  });

  it.each([
    { data: null, error: { message: "connection failed" } },
    { data: [claim], error: { message: "connection failed" } },
    { data: {}, error: null },
    { data: [{}], error: null },
    { data: [], error: null },
  ])("keeps the generic response and skips delivery without a valid claim", async (result) => {
    mocks.rpc.mockResolvedValueOnce(result);
    expect(await request()).toEqual({ status: "sent" });
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("sends only claimed links to the normalized buyer address and keeps the lease", async () => {
    expect(await request()).toEqual({ status: "sent" });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("claim_order_link_delivery", {
      p_email: EMAIL, p_token: expect.any(String),
    });
    expect(mocks.send).toHaveBeenCalledExactlyOnceWith(EMAIL, [
      { orderId: ORDER, reference: "ABC12345", eventTitle: "First event" },
    ]);
  });

  it.each(["failed", "skipped"])("releases only this attempt after a %s outcome", async (outcome) => {
    mocks.send.mockResolvedValueOnce(outcome);
    expect(await request()).toEqual({ status: "sent" });
    const requested = mocks.rpc.mock.calls[0]![1];
    expect(mocks.rpc).toHaveBeenLastCalledWith("release_order_link_delivery", { p_token: requested.p_token });
  });

  it("keeps the claim after an interrupted send", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      mocks.send.mockRejectedValueOnce(new Error("interrupted"));
      expect(await request()).toEqual({ status: "sent" });
      expect(mocks.rpc).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });
});
