import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

export type PendingInvitation = {
  id: string;
  role: string;
  email: string | null;
  createdAt: string;
  expiresAt: string;
  expired: boolean;
};

// Pending = not accepted and not cancelled. A pending invitation may already be expired; it is
// shown as such so it can still be cancelled (which also frees the email for a new invitation).
// The browser cannot read token_hash (column grant), so the columns are named on purpose.
export async function loadPendingInvitations(
  supabase: SupabaseClient,
  orgId: string,
): Promise<PendingInvitation[]> {
  const { data } = await supabase
    .from("invitations")
    .select("id, role, email, created_at, expires_at")
    .eq("org_id", orgId)
    .is("accepted_at", null)
    .is("cancelled_at", null)
    .order("created_at", { ascending: false });

  const now = Date.now();
  return (data ?? []).map((row) => ({
    id: row.id as string,
    role: row.role as string,
    email: (row.email as string | null) ?? null,
    createdAt: row.created_at as string,
    expiresAt: row.expires_at as string,
    expired: new Date(row.expires_at as string).getTime() <= now,
  }));
}
