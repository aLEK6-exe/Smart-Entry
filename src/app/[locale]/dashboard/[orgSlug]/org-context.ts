import "server-only";

import { cache } from "react";
import { can, ORG_ROLES, type OrgRole } from "@/lib/permissions";
import { readRrppCode } from "@/lib/rrpp";
import { createClient } from "@/lib/supabase/server";

// Who is asking, about which organization, as what (UI redesign). The dashboard's layouts and
// its migrated pages all need the same three reads, so they share this one. It is wrapped in
// React's cache: within one request the layout and the page pay for it once.
//
// It decides nothing. Row-level security hides organizations the user does not belong to, and
// the membership read is filtered to the signed-in user's own ACTIVE row. A page still makes
// its own decision from the result: redirect when signed out, 404 when there is no organization
// or the role does not allow the page.

export type OrgContext = {
  user: { id: string; email: string };
  org: { id: string; name: string; slug: string };
  /** null when the signed-in person is not an active member (a platform admin, for example). */
  role: OrgRole | null;
  /** The promoter's own code, read only for the role that sells with one. */
  rrppCode: string | null;
};

export type OrgContextResult =
  | { status: "signed_out" }
  | { status: "no_org" }
  | { status: "ok"; context: OrgContext };

function readRole(value: unknown): OrgRole | null {
  return typeof value === "string" && (ORG_ROLES as readonly string[]).includes(value)
    ? (value as OrgRole)
    : null;
}

export const loadOrgContext = cache(async (orgSlug: string): Promise<OrgContextResult> => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "signed_out" };

  const { data: org } = await supabase
    .from("organizations")
    .select("id, name, slug")
    .eq("slug", orgSlug)
    .maybeSingle();
  if (!org) return { status: "no_org" };

  const { data: membership } = await supabase
    .from("memberships")
    .select("role, rrpp_code")
    .eq("org_id", org.id)
    .eq("user_id", user.id)
    .eq("active", true)
    .maybeSingle();
  const role = readRole(membership?.role);

  return {
    status: "ok",
    context: {
      user: { id: user.id, email: user.email ?? "" },
      org: { id: org.id, name: org.name, slug: org.slug },
      role,
      rrppCode: can({ role }, "view_own_sales") ? readRrppCode(membership?.rrpp_code) : null,
    },
  };
});
