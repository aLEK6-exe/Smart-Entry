import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { OrgRole } from "@/lib/permissions";
import { readCommissionRule, type CommissionRule } from "./commission-rule";

export type TeamMember = {
  /** memberships.id: what change_member_role and remove_member take. */
  id: string;
  userId: string;
  email: string | null;
  role: OrgRole;
  joinedAt: string;
};

type MemberRow = {
  member_id: string;
  member_user_id: string;
  member_email: string | null;
  member_role: OrgRole;
  member_joined_at: string;
};

// list_team_members is the only way to get emails: the browser cannot read auth.users. It checks
// that the caller is an owner or manager of the organization (or a platform admin), lists only
// ACTIVE members, and already orders them: owners first, then by role, then by who joined first.
//
// Returns null when the list could not be loaded, so the page can say so. An empty list would
// look like "nobody is on the team" and could be mistaken for the truth.
export async function loadTeamMembers(
  supabase: SupabaseClient,
  orgId: string,
): Promise<TeamMember[] | null> {
  const { data, error } = await supabase.rpc("list_team_members", { p_org: orgId });
  if (error || !Array.isArray(data)) return null;

  return (data as MemberRow[]).map((row) => ({
    id: row.member_id,
    userId: row.member_user_id,
    email: row.member_email ?? null,
    role: row.member_role,
    joinedAt: row.member_joined_at,
  }));
}

export async function loadRrppCommissionRules(
  supabase: SupabaseClient,
  orgId: string,
): Promise<Map<string, CommissionRule | null> | null> {
  const { data, error } = await supabase
    .from("memberships")
    .select("id, commission_rule")
    .eq("org_id", orgId)
    .eq("role", "rrpp")
    .eq("active", true)
    .order("created_at")
    .order("id");
  if (error || !Array.isArray(data)) return null;
  return new Map(data.map((row) => [row.id, readCommissionRule(row.commission_rule)]));
}
