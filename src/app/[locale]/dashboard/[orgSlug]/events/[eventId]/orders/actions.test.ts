import { beforeEach, describe, expect, it, vi } from "vitest";
import { reassignOrderRrpp, resendTicketsEmail } from "./actions";

const mocks = vi.hoisted(() => ({ createClient: vi.fn(), send: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/mail/tickets-email", () => ({ sendTicketsEmail: mocks.send, sendRejectionEmail: vi.fn() }));
vi.mock("@/lib/ticket-signer-server", () => ({ ticketSigner: vi.fn() }));
vi.mock("./revalidate", () => ({ revalidateOrganizerPages: mocks.refresh }));

const ORG = "00000000-0000-0000-0000-000000000001";
const EVENT = "00000000-0000-0000-0000-000000000002";
const ORDER = "00000000-0000-0000-0000-000000000003";
const USER = "00000000-0000-0000-0000-000000000004";
const FOREIGN = "00000000-0000-0000-0000-000000000005";

function form(org = ORG, event = EVENT, order = ORDER) {
  const data = new FormData();
  data.set("orgId", org);
  data.set("eventId", event);
  data.set("orderId", order);
  return data;
}

function setup(options: { role?: string | null; signedOut?: boolean; suspended?: boolean; failedRead?: string } = {}) {
  const role = options.role === undefined ? "owner" : options.role;
  const from = vi.fn((table: string) => {
    const filters = new Map<string, unknown>();
    const query = {
      select: vi.fn(() => query),
      eq: vi.fn((key: string, value: unknown) => { filters.set(key, value); return query; }),
      is: vi.fn((key: string, value: unknown) => { filters.set(key, value); return query; }),
      maybeSingle: vi.fn(async () => {
        if (options.failedRead === table) return { data: null, error: { message: "read failed" } };
        let data = null;
        if (table === "memberships" && filters.get("org_id") === ORG && filters.get("user_id") === USER && filters.get("active") === true && role) data = { role };
        if (table === "events" && filters.get("id") === EVENT && filters.get("org_id") === ORG && filters.has("organizations.suspended_at") && filters.get("organizations.suspended_at") === null && !options.suspended) data = { id: EVENT };
        if (table === "orders" && filters.get("id") === ORDER && filters.get("event_id") === EVENT) data = { id: ORDER };
        return { data, error: null };
      }),
    };
    return query;
  });
  const rpc = vi.fn().mockResolvedValue({ error: null });
  mocks.createClient.mockResolvedValue({ auth: { getUser: vi.fn(async () => ({ data: { user: options.signedOut ? null : { id: USER } } })) }, from, rpc });
  return rpc;
}

describe("organizer ticket resend authorization", () => {
  beforeEach(() => { vi.resetAllMocks(); mocks.send.mockResolvedValue("sent"); });
  it.each(["owner", "manager", "payment_reviewer"])("allows %s for the authorized order", async role => {
    setup({ role });
    expect(await resendTicketsEmail({ status: "idle" }, form())).toEqual({ status: "idle", email: "sent" });
    expect(mocks.send).toHaveBeenCalledExactlyOnceWith(ORDER, "resend");
  });
  it.each(["door_staff", "rrpp", null])("denies unauthorized role %s", async role => {
    setup({ role });
    expect(await resendTicketsEmail({ status: "idle" }, form())).toEqual({ status: "error", error: "not_allowed" });
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it.each(["organization", "event", "order"])("denies foreign %s", async target => {
    setup();
    const data = form(target === "organization" ? FOREIGN : ORG, target === "event" ? FOREIGN : EVENT, target === "order" ? FOREIGN : ORDER);
    expect(await resendTicketsEmail({ status: "idle" }, data)).toEqual({ status: "error", error: "not_allowed" });
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it.each(["memberships", "events", "orders"])("fails closed when reading %s fails", async failedRead => {
    setup({ failedRead });
    expect(await resendTicketsEmail({ status: "idle" }, form())).toEqual({ status: "error", error: "not_allowed" });
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it("denies a suspended organization", async () => {
    setup({ suspended: true });
    expect(await resendTicketsEmail({ status: "idle" }, form())).toEqual({ status: "error", error: "not_allowed" });
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it("denies a signed-out caller", async () => {
    setup({ signedOut: true });
    expect(await resendTicketsEmail({ status: "idle" }, form())).toEqual({ status: "error", error: "not_allowed" });
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it("rejects invalid identifiers before creating a client", async () => {
    setup();
    expect(await resendTicketsEmail({ status: "idle" }, form(ORG, EVENT, "invalid"))).toEqual({ status: "error", error: "generic" });
    expect(mocks.createClient).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });
});

describe("organizer RRPP reassignment", () => {
  beforeEach(() => vi.resetAllMocks());

  it.each(["owner", "manager"])("allows a %s to clear an order's attribution", async (role) => {
    const rpc = setup({ role });
    const data = form();
    data.set("rrppMembershipId", "");
    expect(await reassignOrderRrpp({ status: "idle" }, data)).toEqual({ status: "saved" });
    expect(rpc).toHaveBeenCalledExactlyOnceWith("reassign_order_rrpp", {
      p_event: EVENT, p_order: ORDER, p_membership: null,
    });
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it("refuses a payment reviewer before calling the write RPC", async () => {
    const rpc = setup({ role: "payment_reviewer" });
    const data = form();
    data.set("rrppMembershipId", FOREIGN);
    expect(await reassignOrderRrpp({ status: "idle" }, data)).toEqual({ status: "error", error: "notAllowed" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("preserves the page when the selected RRPP is no longer eligible", async () => {
    const rpc = setup({ role: "manager" });
    rpc.mockResolvedValue({ error: { code: "22023", message: "rrpp_not_available" } });
    const data = form();
    data.set("rrppMembershipId", FOREIGN);
    expect(await reassignOrderRrpp({ status: "idle" }, data)).toEqual({ status: "error", error: "unavailable" });
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
});
