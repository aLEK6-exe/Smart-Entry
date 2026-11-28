import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { homeOrgSlug, loadMyMemberships, type MyMembership } from "./my-memberships";

type Row = {
  id: string;
  user_id: string;
  role: string;
  active: boolean;
  organizations: { id: string; name: string; slug: string } | null;
};

type Result = { data: Row[] | null };

// The part of the Supabase query builder that loadMyMemberships uses. It really applies the eq()
// filters to the rows, so the test shows what comes back, not just which methods were called.
type Builder = {
  select: (columns: string) => Builder;
  eq: (column: keyof Row, value: unknown) => Builder;
  order: (column: string) => Builder;
  then: (resolve: (result: Result) => unknown) => unknown;
};

function fakeSupabase(rows: Row[] | null) {
  const tables: string[] = [];
  const client = {
    from(table: string): Builder {
      tables.push(table);
      let current = rows;
      const builder: Builder = {
        select: () => builder,
        eq: (column, value) => {
          current = current && current.filter((row) => row[column] === value);
          return builder;
        },
        order: () => builder,
        then: (resolve) => resolve({ data: current }),
      };
      return builder;
    },
  };
  return { supabase: client as unknown as SupabaseClient, tables };
}

const org = { id: "org-1", name: "Namaste Party", slug: "namaste-party" };
const OWNER = "user-owner";
const MANAGER = "user-manager";

// What row-level security returns to an owner: their own row AND the manager they added.
const orgRows: Row[] = [
  { id: "m-owner", user_id: OWNER, role: "owner", active: true, organizations: org },
  { id: "m-manager", user_id: MANAGER, role: "manager", active: true, organizations: org },
];

describe("loadMyMemberships", () => {
  it("does not list teammates that row-level security lets an owner read", async () => {
    const { supabase } = fakeSupabase(orgRows);
    const result = await loadMyMemberships(supabase, OWNER);
    expect(result.map((row) => row.id)).toEqual(["m-owner"]);
  });

  it("does not list the owner on a manager's dashboard", async () => {
    const { supabase } = fakeSupabase(orgRows);
    const result = await loadMyMemberships(supabase, MANAGER);
    expect(result.map((row) => row.id)).toEqual(["m-manager"]);
  });

  it("lists one entry per organization the person belongs to", async () => {
    const other = { id: "org-2", name: "Other Crew", slug: "other-crew" };
    const rows: Row[] = [
      ...orgRows,
      { id: "m-owner-2", user_id: OWNER, role: "door_staff", active: true, organizations: other },
    ];
    const { supabase } = fakeSupabase(rows);
    const result = await loadMyMemberships(supabase, OWNER);
    expect(result.map((row) => row.id)).toEqual(["m-owner", "m-owner-2"]);
  });

  it("leaves out memberships the person was removed from", async () => {
    const rows: Row[] = [
      { id: "m-removed", user_id: MANAGER, role: "manager", active: false, organizations: org },
    ];
    const { supabase } = fakeSupabase(rows);
    expect(await loadMyMemberships(supabase, MANAGER)).toEqual([]);
  });

  it("returns an empty list for someone with no memberships", async () => {
    const { supabase } = fakeSupabase(orgRows);
    expect(await loadMyMemberships(supabase, "user-nobody")).toEqual([]);
  });

  it("returns an empty list when the read gives back no data", async () => {
    const { supabase } = fakeSupabase(null);
    expect(await loadMyMemberships(supabase, OWNER)).toEqual([]);
  });

  it("reads from the memberships table", async () => {
    const { supabase, tables } = fakeSupabase(orgRows);
    await loadMyMemberships(supabase, OWNER);
    expect(tables).toEqual(["memberships"]);
  });
});

describe("homeOrgSlug", () => {
  const membership = (id: string, organizations: MyMembership["organizations"]): MyMembership => ({
    id,
    role: "owner",
    organizations,
  });
  const other = { id: "org-2", name: "Other Crew", slug: "other-crew" };

  it("is the person's organization", () => {
    expect(homeOrgSlug([membership("m-1", org)])).toBe("namaste-party");
  });

  it("is the one they have belonged to the longest when there are several", () => {
    expect(homeOrgSlug([membership("m-1", org), membership("m-2", other)])).toBe("namaste-party");
    expect(homeOrgSlug([membership("m-2", other), membership("m-1", org)])).toBe("other-crew");
  });

  it("skips an organization that did not come back (suspended), and sends to the next one", () => {
    expect(homeOrgSlug([membership("m-1", null), membership("m-2", other)])).toBe("other-crew");
  });

  it("is null when there is nowhere to send: no membership, or none that can be opened", () => {
    expect(homeOrgSlug([])).toBeNull();
    expect(homeOrgSlug([membership("m-1", null)])).toBeNull();
  });
});
