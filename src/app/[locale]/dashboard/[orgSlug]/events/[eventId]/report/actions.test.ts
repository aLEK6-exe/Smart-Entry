import { beforeEach, describe, expect, it, vi } from "vitest";
import { acknowledgeAlert, resolveAlert } from "./actions";

const mocks = vi.hoisted(() => ({ createClient: vi.fn(), rpc: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.refresh }));

const ORG = "00000000-0000-0000-0000-000000000001";
const EVENT = "00000000-0000-0000-0000-000000000002";
const ALERT = "00000000-0000-0000-0000-000000000003";
const USER = "00000000-0000-0000-0000-000000000004";
const FOREIGN = "00000000-0000-0000-0000-000000000005";

function form(org = ORG, event = EVENT, alert = ALERT) {
  const data = new FormData();
  data.set("orgId", org);
  data.set("eventId", event);
  data.set("alertId", alert);
  data.set("note", "Reviewed by supervisor");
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
        if (table === "over_admission_alerts" && filters.get("id") === ALERT && filters.get("event_id") === EVENT) data = { id: ALERT };
        return { data, error: null };
      }),
    };
    return query;
  });
  mocks.createClient.mockResolvedValue({ auth: { getUser: vi.fn(async () => ({ data: { user: options.signedOut ? null : { id: USER } } })) }, from, rpc: mocks.rpc });
}

for (const [rpcName, action] of [["acknowledge_alert", acknowledgeAlert], ["resolve_alert", resolveAlert]] as const) {
  describe(`${rpcName} authorization`, () => {
    beforeEach(() => { vi.resetAllMocks(); mocks.rpc.mockResolvedValue({ data: null, error: null }); });
    it.each(["owner", "manager"])("allows authorized %s to reach the RPC", async role => {
      setup({ role });
      await action({ status: "idle" }, form());
      expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(rpcName, { p_alert: ALERT, p_note: "Reviewed by supervisor" });
    });
    it.each(["payment_reviewer", "door_staff", "rrpp", null])("denies role %s", async role => {
      setup({ role });
      expect(await action({ status: "idle" }, form())).toEqual({ status: "error", error: "not_allowed" });
      expect(mocks.rpc).not.toHaveBeenCalled();
    });
    it.each(["organization", "event", "alert"])("denies a foreign %s", async target => {
      setup();
      expect(await action({ status: "idle" }, form(target === "organization" ? FOREIGN : ORG, target === "event" ? FOREIGN : EVENT, target === "alert" ? FOREIGN : ALERT))).toEqual({ status: "error", error: "not_allowed" });
      expect(mocks.rpc).not.toHaveBeenCalled();
    });
    it.each(["memberships", "events", "over_admission_alerts"])("fails closed on %s read errors", async failedRead => {
      setup({ failedRead });
      expect(await action({ status: "idle" }, form())).toEqual({ status: "error", error: "not_allowed" });
      expect(mocks.rpc).not.toHaveBeenCalled();
    });
    it("denies suspended organization access", async () => {
      setup({ suspended: true });
      expect(await action({ status: "idle" }, form())).toEqual({ status: "error", error: "not_allowed" });
      expect(mocks.rpc).not.toHaveBeenCalled();
    });
    it("denies signed-out access", async () => {
      setup({ signedOut: true });
      expect(await action({ status: "idle" }, form())).toEqual({ status: "error", error: "not_allowed" });
      expect(mocks.rpc).not.toHaveBeenCalled();
    });
  });
}
