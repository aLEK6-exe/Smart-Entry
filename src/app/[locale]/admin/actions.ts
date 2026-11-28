"use server";

import { revalidatePath } from "next/cache";
import { getLocale } from "next-intl/server";
import { getPathname } from "@/i18n/navigation";
import { isUuid } from "@/lib/encoding";
import { joinUrl } from "@/lib/invitations";
import {
  OWNER_INVITE_EXPIRY_DAYS,
  mapNewOrgError,
  mapOwnerInviteError,
  normalizeOwnerEmail,
  readIssuedOwnerInvite,
  type NewOrgError,
  type OwnerInviteError,
} from "@/lib/platform-organizations";
import { siteOrigin } from "@/lib/site-origin";
import { isValidSlug } from "@/lib/slug";
import { createClient } from "@/lib/supabase/server";

export type ModerationState = { status: "idle" | "saved" | "denied" | "missing" | "failed" };

export async function moderate(
  orgId: string,
  eventId: string | null,
  active: boolean,
  _previous: ModerationState,
): Promise<ModerationState> {
  if (!isUuid(orgId) || (eventId !== null && !isUuid(eventId)) || typeof active !== "boolean") {
    return { status: "failed" };
  }
  const supabase = await createClient();
  // The RPC checks platform membership for every mutation and owns the audit transaction.
  const { error } = eventId === null
    ? await supabase.rpc("moderate_organization", { p_org: orgId, p_suspended: active })
    : await supabase.rpc("moderate_event_listing", { p_org: orgId, p_event: eventId, p_unlisted: active });
  if (error) {
    if (error.code === "42501") return { status: "denied" };
    if (error.code === "P0002") return { status: "missing" };
    return { status: "failed" };
  }

  revalidatePath("/[locale]/admin", "page");
  revalidatePath("/[locale]/admin/[orgSlug]", "page");
  revalidatePath("/[locale]/agenda", "page");
  return { status: "saved" };
}

// ---------------------------------------------------------------------------
// Organizations are created here, by a platform admin, who names the owner by email (AUTH-02).
// Both functions below check the caller themselves, in the database, and write the audit log.
// ---------------------------------------------------------------------------

/**
 * The owner link. It exists only in the answer that created it: the database keeps just a hash
 * of the token.
 */
export type OwnerLink = { link: string; email: string; expiresAt: string };

export type NewOrgState =
  | { status: "idle" }
  | { status: "created"; name: string; slug: string; owner: OwnerLink }
  | { status: "error"; error: NewOrgError };

export type OwnerInviteState =
  | { status: "idle" }
  | { status: "created"; owner: OwnerLink }
  | { status: "error"; error: OwnerInviteError };

function text(value: FormDataEntryValue | null): string {
  return typeof value === "string" ? value.trim() : "";
}

/** The address of the invitation page for a token, on this site, in the admin's language. */
async function inviteLink(token: string): Promise<string> {
  const path = getPathname({ href: `/invite/${token}`, locale: await getLocale() });
  return joinUrl(await siteOrigin(), path);
}

export async function createOrganization(_previous: NewOrgState, formData: FormData): Promise<NewOrgState> {
  const name = text(formData.get("name"));
  const slug = text(formData.get("slug")).toLowerCase();
  const email = normalizeOwnerEmail(text(formData.get("ownerEmail")));
  if (name.length < 2 || name.length > 100) return { status: "error", error: "name_invalid" };
  if (!isValidSlug(slug)) return { status: "error", error: "slug_invalid" };
  if (email === null) return { status: "error", error: "email_invalid" };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_create_organization", {
    p_name: name,
    p_slug: slug,
    p_owner_email: email,
    p_expires_in_days: OWNER_INVITE_EXPIRY_DAYS,
  });
  if (error) return { status: "error", error: mapNewOrgError(error) };
  const issued = readIssuedOwnerInvite(data);
  if (issued === null) return { status: "error", error: "generic" };

  revalidatePath("/[locale]/admin", "page");
  return {
    status: "created",
    name,
    slug: issued.slug ?? slug,
    owner: { link: await inviteLink(issued.token), email, expiresAt: issued.expiresAt },
  };
}

export async function inviteOwner(
  orgId: string,
  _previous: OwnerInviteState,
  formData: FormData,
): Promise<OwnerInviteState> {
  if (!isUuid(orgId)) return { status: "error", error: "generic" };
  const email = normalizeOwnerEmail(text(formData.get("ownerEmail")));
  if (email === null) return { status: "error", error: "email_invalid" };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_invite_owner", {
    p_org: orgId,
    p_owner_email: email,
    p_expires_in_days: OWNER_INVITE_EXPIRY_DAYS,
  });
  if (error) return { status: "error", error: mapOwnerInviteError(error) };
  const issued = readIssuedOwnerInvite(data);
  if (issued === null) return { status: "error", error: "generic" };

  revalidatePath("/[locale]/admin/[orgSlug]", "page");
  return {
    status: "created",
    owner: { link: await inviteLink(issued.token), email, expiresAt: issued.expiresAt },
  };
}
