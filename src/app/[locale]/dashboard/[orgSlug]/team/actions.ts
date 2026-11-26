"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { getLocale } from "next-intl/server";
import { getPathname, redirect } from "@/i18n/navigation";
import {
  INVITE_EXPIRY_DAYS,
  isInvitableRole,
  joinUrl,
  mapCancelError,
  mapCreateError,
  normalizeInviteEmail,
} from "@/lib/invitations";
import { isAssignableRole, mapMemberError, memberChangeError } from "@/lib/members";
import { can, type OrgRole } from "@/lib/permissions";
import { siteOrigin } from "@/lib/site-origin";
import { createClient } from "@/lib/supabase/server";
import { parseCommissionRuleForm } from "./commission-rule";
import type { CancelState, CommissionRuleState, InviteState, MemberState } from "./types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function text(value: FormDataEntryValue | null): string {
  return typeof value === "string" ? value.trim() : "";
}

// Where invite links point: `siteOrigin()` of 1.15 (NEXT_PUBLIC_SITE_URL, else the address this
// request came in on, so local development works without any setup). It used to be a private copy
// of that rule here; the Open Graph tags of the public page needed the same answer.

// create_invitation() checks the caller's role itself (owner or manager; only an owner can invite
// an owner) and writes the audit log. We still check first so the form fails fast with a clear
// message, and so a role the caller may not assign is never even sent.
export async function createInvitation(
  _previous: InviteState,
  formData: FormData,
): Promise<InviteState> {
  const orgId = text(formData.get("orgId"));
  const roleValue = text(formData.get("role"));
  const email = normalizeInviteEmail(text(formData.get("email")));
  if (!UUID.test(orgId)) return { status: "error", error: "generic" };
  if (!email.ok) return { status: "error", error: "email_invalid" };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "error", error: "not_allowed" };

  const { data: membership } = await supabase
    .from("memberships")
    .select("role")
    .eq("org_id", orgId)
    .eq("user_id", user.id)
    .eq("active", true)
    .maybeSingle();
  const actorRole = (membership?.role ?? null) as OrgRole | null;
  if (!can({ role: actorRole }, "manage_team")) return { status: "error", error: "not_allowed" };
  if (!isInvitableRole(actorRole, roleValue)) return { status: "error", error: "role_invalid" };

  const { data, error } = await supabase.rpc("create_invitation", {
    p_org: orgId,
    p_role: roleValue,
    p_email: email.email,
    p_expires_in_days: INVITE_EXPIRY_DAYS,
  });
  if (error) return { status: "error", error: mapCreateError(error) };

  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row.invite_token !== "string") return { status: "error", error: "generic" };

  const locale = await getLocale();
  const path = getPathname({ href: `/invite/${row.invite_token}`, locale });
  revalidatePath("/[locale]/dashboard/[orgSlug]/team", "page");

  return {
    status: "created",
    link: joinUrl(await siteOrigin(), path),
    role: roleValue,
    email: email.email,
    expiresAt: String(row.invite_expires_at),
  };
}

// cancel_invitation() closes a pending invitation; its link stops working at once.
export async function cancelInvitation(
  _previous: CancelState,
  formData: FormData,
): Promise<CancelState> {
  const invitationId = text(formData.get("invitationId"));
  if (!UUID.test(invitationId)) return { status: "error", error: "generic" };

  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_invitation", { p_invitation: invitationId });
  if (error) {
    const mapped = mapCancelError(error);
    // Already cancelled or accepted somewhere else: the list is stale, so just refresh it.
    if (mapped !== "not_found") return { status: "error", error: mapped };
  }

  revalidatePath("/[locale]/dashboard/[orgSlug]/team", "page");
  return { status: "idle" };
}

// ---------------------------------------------------------------------------
// Members (step 1.6): change role, remove
// ---------------------------------------------------------------------------

type Target = { id: string; user_id: string; role: OrgRole; active: boolean };

// Who is acting (their role in this organization) and who they are acting on. Row-level security
// lets owners and managers read every membership of their organization, removed ones included, and
// filtering on org_id as well means a member id from another organization reads as "not found".
async function loadActorAndTarget(
  supabase: SupabaseClient,
  userId: string,
  orgId: string,
  memberId: string,
): Promise<{ actorRole: OrgRole | null; target: Target | null }> {
  const [actor, target] = await Promise.all([
    supabase
      .from("memberships")
      .select("role")
      .eq("org_id", orgId)
      .eq("user_id", userId)
      .eq("active", true)
      .maybeSingle(),
    supabase
      .from("memberships")
      .select("id, user_id, role, active")
      .eq("id", memberId)
      .eq("org_id", orgId)
      .maybeSingle(),
  ]);
  return {
    actorRole: (actor.data?.role ?? null) as OrgRole | null,
    target: (target.data ?? null) as Target | null,
  };
}

// change_member_role() checks the caller's role itself, keeps at least one owner, clears the RRPP
// code when someone stops being RRPP, and writes the audit log. We still check first so a role the
// caller may not give is never sent, and so the person gets the right message.
export async function changeMemberRole(
  _previous: MemberState,
  formData: FormData,
): Promise<MemberState> {
  const orgId = text(formData.get("orgId"));
  const memberId = text(formData.get("memberId"));
  const roleValue = text(formData.get("role"));
  if (!UUID.test(orgId) || !UUID.test(memberId)) return { status: "error", error: "generic" };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "error", error: "not_allowed" };

  const { actorRole, target } = await loadActorAndTarget(supabase, user.id, orgId, memberId);
  const blocked = memberChangeError(actorRole, target);
  if (blocked) return { status: "error", error: blocked };
  if (!target || !isAssignableRole(actorRole, target, roleValue)) {
    return { status: "error", error: "role_invalid" };
  }

  const { error } = await supabase.rpc("change_member_role", { p_member: memberId, p_role: roleValue });
  // On a stale list (already removed, not found) the row stays on screen with its message and a
  // refresh button; refreshing here would make the row vanish before anyone could read why.
  if (error) return { status: "error", error: mapMemberError(error) };

  revalidatePath("/[locale]/dashboard/[orgSlug]/team", "page");

  // Changing your OWN role can take away your access to this page (a manager who makes themselves
  // door staff, say). Send them to the dashboard instead of leaving them on a 404.
  if (target.user_id === user.id && !can({ role: roleValue }, "manage_team")) {
    redirect({ href: "/dashboard", locale: await getLocale() });
  }
  return { status: "idle" };
}

// remove_member() sets active = false (the row stays: orders and scans point at it), keeps at least
// one owner, and writes the audit log. Access ends at once.
export async function removeMember(
  _previous: MemberState,
  formData: FormData,
): Promise<MemberState> {
  const orgId = text(formData.get("orgId"));
  const memberId = text(formData.get("memberId"));
  if (!UUID.test(orgId) || !UUID.test(memberId)) return { status: "error", error: "generic" };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "error", error: "not_allowed" };

  const { actorRole, target } = await loadActorAndTarget(supabase, user.id, orgId, memberId);
  const blocked = memberChangeError(actorRole, target);
  if (blocked) return { status: "error", error: blocked };

  const { error } = await supabase.rpc("remove_member", { p_member: memberId });
  if (error) return { status: "error", error: mapMemberError(error) };

  revalidatePath("/[locale]/dashboard/[orgSlug]/team", "page");

  // Someone who removed themselves no longer has this page.
  if (target?.user_id === user.id) {
    redirect({ href: "/dashboard", locale: await getLocale() });
  }
  return { status: "idle" };
}

export async function saveCommissionRule(
  _previous: CommissionRuleState,
  formData: FormData,
): Promise<CommissionRuleState> {
  const orgId = text(formData.get("orgId"));
  const memberId = text(formData.get("memberId"));
  if (!UUID.test(orgId) || !UUID.test(memberId)) return { status: "error", error: "generic" };
  const parsed = parseCommissionRuleForm(formData);
  if (!parsed.ok) return { status: "error", error: parsed.error };

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { status: "error", error: "not_allowed" };

  const { actorRole, target } = await loadActorAndTarget(supabase, user.id, orgId, memberId);
  if (!can({ role: actorRole }, "manage_team")) return { status: "error", error: "not_allowed" };
  if (!target?.active || target.role !== "rrpp") return { status: "error", error: "unavailable" };

  const { rule } = parsed;
  const { error } = await supabase.rpc("set_rrpp_commission_rule", {
    p_membership: memberId,
    p_kind: rule?.kind ?? null,
    p_value: rule?.value ?? null,
    p_currency: rule?.kind === "fixed" ? rule.currency : null,
  });
  if (error) {
    return { status: "error", error: error.code === "42501" || error.code === "28000" ? "not_allowed" : "generic" };
  }

  revalidatePath("/[locale]/dashboard/[orgSlug]/team", "page");
  return { status: "saved" };
}
