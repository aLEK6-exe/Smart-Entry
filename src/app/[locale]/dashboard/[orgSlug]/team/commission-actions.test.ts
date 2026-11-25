import { createClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { saveCommissionRule } from "./actions";

const mocks = vi.hoisted(() => ({ createClient: vi.fn(), revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/i18n/navigation", () => ({ getPathname: vi.fn(), redirect: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("server-only", () => ({}));

const orgId = "00000000-0000-0000-0000-000000000001";
const userId = "00000000-0000-0000-0000-000000000002";
const memberId = "00000000-0000-0000-0000-000000000003";

function setup({ role = "manager", foreign = false } = {}) {
  const write = vi.fn();
  const supabase = createClient("https://supabase.example.test", "test-key", {
    auth: { autoRefreshToken: false, persistSession: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input);
        if (url.pathname === "/rest/v1/rpc/set_rrpp_commission_rule") {
          write(JSON.parse(String(init?.body)));
          return new Response(null, { status: 204 });
        }
        if (url.pathname !== "/rest/v1/memberships") return new Response(null, { status: 404 });
        if (url.searchParams.get("user_id") === `eq.${userId}` &&
            url.searchParams.get("org_id") === `eq.${orgId}` &&
            url.searchParams.get("active") === "eq.true") {
          return Response.json([{ role }]);
        }
        if (url.searchParams.get("id") === `eq.${memberId}` &&
            !(foreign && url.searchParams.get("org_id") === `eq.${orgId}`)) {
          return Response.json([{ id: memberId, user_id: "promoter", role: "rrpp", active: true }]);
        }
        return Response.json([]);
      },
    },
  });
  vi.spyOn(supabase.auth, "getUser").mockResolvedValue({
    data: { user: { id: userId, aud: "authenticated", created_at: "2026-11-25", app_metadata: {}, user_metadata: {} } },
    error: null,
  });
  mocks.createClient.mockResolvedValue(supabase);
  return write;
}

function form(kind: string) {
  const data = new FormData();
  data.set("orgId", orgId);
  data.set("memberId", memberId);
  data.set("kind", kind);
  return data;
}

it("saves a percentage as exact basis points without a currency", async () => {
  const write = setup();
  const data = form("percentage");
  data.set("amount", "0,29");

  expect(await saveCommissionRule({ status: "idle" }, data)).toEqual({ status: "saved" });
  expect(write).toHaveBeenCalledExactlyOnceWith({
    p_membership: memberId, p_kind: "percentage", p_value: 29, p_currency: null,
  });
});

it("clears a rule through the scoped RPC", async () => {
  const write = setup({ role: "owner" });

  expect(await saveCommissionRule({ status: "idle" }, form("none"))).toEqual({ status: "saved" });
  expect(write).toHaveBeenCalledExactlyOnceWith({
    p_membership: memberId, p_kind: null, p_value: null, p_currency: null,
  });
});

it.each([
  [{ foreign: true }, "unavailable"],
  [{ role: "payment_reviewer" }, "not_allowed"],
])("refuses to write outside the actor's team controls (%j)", async (options, error) => {
  const write = setup(options);

  expect(await saveCommissionRule({ status: "idle" }, form("none"))).toEqual({ status: "error", error });
  expect(write).not.toHaveBeenCalled();
});
