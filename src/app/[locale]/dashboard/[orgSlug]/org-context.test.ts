import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadOrgContext } from "./org-context";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({
  user: null as { id: string; email?: string } | null,
  org: null as { id: string; name: string; slug: string } | null,
  membership: null as { role: unknown; rrpp_code: unknown } | null,
  filters: [] as string[],
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.user } }) },
    from: (table: string) => {
      const builder = {
        select: () => builder,
        eq: (column: string, value: unknown) => {
          state.filters.push(`${table}.${column}=${String(value)}`);
          return builder;
        },
        maybeSingle: async () => ({ data: table === "organizations" ? state.org : state.membership, error: null }),
      };
      return builder;
    },
  }),
}));

const ORG = { id: "org-1", name: "Acme", slug: "acme" };

beforeEach(() => {
  state.user = { id: "user-1", email: "ana@example.test" };
  state.org = ORG;
  state.membership = { role: "manager", rrpp_code: null };
  state.filters = [];
});

describe("loadOrgContext", () => {
  it("says signed_out without a session, before asking for anything else", async () => {
    state.user = null;
    expect(await loadOrgContext("acme")).toEqual({ status: "signed_out" });
    expect(state.filters).toEqual([]);
  });

  it("says no_org when row-level security shows no such organization", async () => {
    state.org = null;
    expect(await loadOrgContext("acme")).toEqual({ status: "no_org" });
  });

  it("returns the user, the organization and the role of an active member", async () => {
    expect(await loadOrgContext("acme")).toEqual({
      status: "ok",
      context: { user: { id: "user-1", email: "ana@example.test" }, org: ORG, role: "manager", rrppCode: null },
    });
    expect(state.filters).toEqual([
      "organizations.slug=acme",
      "memberships.org_id=org-1",
      "memberships.user_id=user-1",
      "memberships.active=true",
    ]);
  });

  it("gives a null role to a person who is not an active member, or whose role it does not know", async () => {
    state.membership = null;
    const none = await loadOrgContext("acme");
    expect(none.status === "ok" && none.context.role).toBeNull();
    state.membership = { role: "emperor", rrpp_code: null };
    const unknown = await loadOrgContext("acme");
    expect(unknown.status === "ok" && unknown.context.role).toBeNull();
  });

  it("reads the promoter code only for a promoter", async () => {
    state.membership = { role: "rrpp", rrpp_code: "ana2026" };
    const promoter = await loadOrgContext("acme");
    expect(promoter.status === "ok" && promoter.context.rrppCode).toBe("ANA2026");
    state.membership = { role: "manager", rrpp_code: "ana2026" };
    const manager = await loadOrgContext("acme");
    expect(manager.status === "ok" && manager.context.rrppCode).toBeNull();
  });
});
