// The organizations the signed-in person belongs to (the dashboard list).
//
// Why this takes a user id: row-level security on memberships is wider than "my rows". Owners and
// managers can read every membership of their organization, because the team page needs it. A
// query without a user filter therefore returns teammates too, and each one used to show up on
// the dashboard as another copy of the organization. Making userId a required argument means the
// filter cannot be forgotten.

import type { SupabaseClient } from "@supabase/supabase-js";

export type MyMembership = {
  id: string;
  role: string;
  organizations: { id: string; name: string; slug: string } | null;
};

/** Active memberships of this user, oldest first. An empty list when none, or when the read fails. */
export async function loadMyMemberships(
  supabase: SupabaseClient,
  userId: string,
): Promise<MyMembership[]> {
  const { data } = await supabase
    .from("memberships")
    .select("id, role, organizations(id, name, slug)")
    .eq("user_id", userId)
    .eq("active", true)
    .order("created_at");
  return (data ?? []) as unknown as MyMembership[];
}

/**
 * Where "/dashboard" sends this person: the organization they have belonged to the longest and
 * can still open, or null when there is none. A membership whose organization did not come back
 * does not count: row-level security hides a suspended organization from its own members, and a
 * page that cannot be opened is no place to send anyone.
 */
export function homeOrgSlug(memberships: readonly MyMembership[]): string | null {
  for (const membership of memberships) {
    if (membership.organizations !== null) return membership.organizations.slug;
  }
  return null;
}
