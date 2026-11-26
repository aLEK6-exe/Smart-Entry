import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { isUuid } from "@/lib/encoding";
import { can, type OrgRole } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";

type StatementEvent = { id: string; title: string; timezone: string };
type StatementAccess =
  | { status: "signed_out" | "not_found" }
  | { status: "allowed"; supabase: SupabaseClient; event: StatementEvent; ownSales: boolean };

export async function getCommissionAccess(orgSlug: string, eventId: string): Promise<StatementAccess> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { status: "signed_out" };
  if (!isUuid(eventId)) return { status: "not_found" };

  const { data: org } = await supabase.from("organizations")
    .select("id").eq("slug", orgSlug).maybeSingle();
  if (!org) return { status: "not_found" };

  const { data: membership } = await supabase.from("memberships")
    .select("role").eq("org_id", org.id).eq("user_id", user.id).eq("active", true).maybeSingle();
  const role = (membership?.role ?? null) as OrgRole | null;
  const ownSales = can({ role }, "view_own_sales");
  if (!ownSales && !can({ role }, "view_event_dashboard")) return { status: "not_found" };

  const query = supabase.from("events").select("id, title, timezone").eq("org_id", org.id).eq("id", eventId);
  const { data: event } = await (ownSales ? query.neq("status", "draft") : query).maybeSingle();
  if (!event) return { status: "not_found" };
  return { status: "allowed", supabase, event, ownSales };
}
